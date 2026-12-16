import "server-only";
import { z } from "zod";
import { env } from "@/lib/env";
import { POSES, STAGES, STYLES, type Pose, type Stage, type Style } from "@/lib/catalog";
import type { Order } from "@/lib/db/orders";
import { keys, storage } from "@/lib/storage";
import { signPipelineBody } from "@/lib/signature";
import { buildMockGlb, renderPosePng } from "@/lib/mock-assets";

/** Implementação do lado da aplicação de docs/contrato-pipeline.md. */

export type PipelineJob = {
  order_id: string;
  attempt: number;
  input_image_url: string;
  styles: Style[];
  poses: Pose[];
  callback_url: string;
  uploads: Partial<Record<Style, { glb: string; poses: Partial<Record<Pose, string>> }>>;
};

const URL_TTL = 2 * 60 * 60; // 2h, conforme o contrato

export async function buildJob(order: Order): Promise<PipelineJob> {
  if (!order.input_key) throw new Error("pedido sem foto de entrada");
  const st = await storage();
  const uploads: PipelineJob["uploads"] = {};
  for (const style of order.styles) {
    const poses: Partial<Record<Pose, string>> = {};
    for (const pose of order.poses) {
      poses[pose] = await st.presignPut(keys.pose(order.id, order.attempt, style, pose), "image/png", URL_TTL);
    }
    uploads[style] = { glb: await st.presignPut(keys.glb(order.id, order.attempt, style), "model/gltf-binary", URL_TTL), poses };
  }
  return {
    order_id: order.id,
    attempt: order.attempt,
    input_image_url: await st.presignGet(order.input_key, URL_TTL),
    styles: order.styles,
    poses: order.poses,
    callback_url: `${env().APP_URL}/api/webhooks/pipeline`,
    uploads,
  };
}

/** Envia o job ao Modal (ou ao simulador). Retorna o call_id. */
export async function submitJob(job: PipelineJob): Promise<string> {
  const e = env();
  if (e.PIPELINE_DRIVER === "mock") {
    void runMockPipeline(job).catch((err) => console.error("[pipeline:mock] erro", err));
    return `mock-${job.order_id}-a${job.attempt}`;
  }
  const res = await fetch(e.MODAL_SUBMIT_URL!, {
    method: "POST",
    headers: { Authorization: `Bearer ${e.PIPELINE_SHARED_SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify(job),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Modal submit ${res.status}: ${text.slice(0, 500)}`);
  const { call_id } = JSON.parse(text) as { call_id: string };
  return call_id;
}

// ---------------- callbacks ----------------

const base = { order_id: z.string().uuid(), attempt: z.number().int().positive() };
export const callbackSchema = z.discriminatedUnion("event", [
  z.object({
    ...base,
    event: z.literal("progress"),
    stage: z.enum(STAGES),
    style: z.enum(STYLES).nullish(),
    progress: z.number().min(0).max(1),
    message: z.string().max(300).nullish(),
  }),
  z.object({
    ...base,
    event: z.literal("completed"),
    outputs: z.partialRecord(z.enum(STYLES), z.object({ glb: z.boolean(), poses: z.array(z.enum(POSES)) })),
    timings: z.record(z.string(), z.number()).optional(),
  }),
  z.object({
    ...base,
    event: z.literal("failed"),
    reason: z.enum(["moderation", "invalid_input", "internal"]),
    error: z.string().max(4000).default(""),
  }),
]);
export type PipelineCallback = z.infer<typeof callbackSchema>;

// ---------------- simulador (PIPELINE_DRIVER=mock) ----------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Faz exatamente o que o Modal faz pelo contrato: lê a entrada, envia PUTs e callbacks assinados. */
async function runMockPipeline(job: PipelineJob) {
  const secret = env().PIPELINE_SHARED_SECRET;
  const step = Number(process.env.MOCK_PIPELINE_STEP_MS ?? 1200);
  const callback = async (payload: Record<string, unknown>) => {
    const body = JSON.stringify({ order_id: job.order_id, attempt: job.attempt, ...payload });
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(job.callback_url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Signature": signPipelineBody(secret, body) },
          body,
        });
        if (r.ok || (r.status >= 400 && r.status < 500)) return;
      } catch {
        /* tenta de novo */
      }
      await sleep(500 * 2 ** i);
    }
  };
  const put = async (url: string, body: Buffer, ct: string) => {
    const r = await fetch(url, { method: "PUT", headers: { "Content-Type": ct }, body: new Uint8Array(body) });
    if (!r.ok) throw new Error(`PUT ${r.status}`);
  };

  try {
    const input = await fetch(job.input_image_url);
    if (!input.ok) {
      await callback({ event: "failed", reason: "invalid_input", error: `entrada inacessível (${input.status})` });
      return;
    }
    const plan: [Stage, number, string][] = [
      ["moderation", 0.05, "Verificando a foto"],
      ["standardize", 0.2, "Padronizando em A-Pose"],
      ["mesh", 0.4, "Gerando a malha 3D"],
      ["rig", 0.5, "Colocando o esqueleto"],
    ];
    for (const [stage, progress, message] of plan) {
      await callback({ event: "progress", stage, progress, message });
      await sleep(step);
    }
    const per = 0.45 / job.styles.length;
    for (const [i, style] of job.styles.entries()) {
      const label = style === "xbox360" ? "Xbox 360" : style.toUpperCase();
      await callback({ event: "progress", stage: "stylize", style, progress: 0.5 + per * i, message: `Aplicando estilo ${label}` });
      await sleep(step);
      await callback({ event: "progress", stage: "render", style, progress: 0.5 + per * (i + 0.5), message: `Fotografando as poses ${label}` });
      const up = job.uploads[style]!;
      await put(up.glb, buildMockGlb(style), "model/gltf-binary");
      for (const pose of job.poses) await put(up.poses[pose]!, renderPosePng(style, pose), "image/png");
      await sleep(step);
    }
    await callback({ event: "progress", stage: "upload", progress: 0.98, message: "Salvando os arquivos" });
    await callback({
      event: "completed",
      outputs: Object.fromEntries(job.styles.map((s) => [s, { glb: true, poses: job.poses }])),
      timings: { mock: (plan.length + job.styles.length * 2) * step / 1000 },
    });
  } catch (err) {
    await callback({ event: "failed", reason: "internal", error: String(err) });
  }
}

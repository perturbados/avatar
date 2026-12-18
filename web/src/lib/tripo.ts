import "server-only";
import { env } from "@/lib/env";

/**
 * Cliente da API do Tripo (https://developers.tripo3d.ai): modelo 3D low poly a partir da ficha, esqueleto
 * ActorCore e animações prontas. Cobrança por tarefa, sem assinatura (US$ 0,40 o modelo, US$ 0,25 o esqueleto,
 * US$ 0,10 cada animação). Os arquivos do Tripo expiram em 7 dias: quem chama guarda tudo no nosso storage.
 *
 * Configuração aprovada (não mudar sem testar): versão 3.1, low poly de 3.000 triângulos, textura padrão (2K).
 */
const BASE = "https://openapi.tripo3d.ai/v3";
const UA = "retro-avatar/1.0";

export const MODEL_PARAMS = {
  model: "v3.1-20260211",
  texture: true,
  pbr: true,
  texture_quality: "standard", // 2K
  smart_low_poly: true,
  face_limit: 3000,
} as const;
export const RIG_PARAMS = { model: "v3.0-20260909", rig_type: "biped", spec: "actorcore", out_format: "glb" } as const;

export class TripoError extends Error {}

type Task = {
  task_id: string;
  status: string;
  progress?: number;
  error_code?: number;
  error_message?: string;
  files_expired?: boolean;
  output?: { model_url?: string };
};

function key() {
  const k = env().TRIPO_API_KEY;
  if (!k) throw new TripoError("TRIPO_API_KEY não configurada");
  return k;
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown | FormData): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${key()}`, "User-Agent": UA };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers, body: payload, signal: AbortSignal.timeout(120_000) });
  } catch (err) {
    throw new TripoError(`rede em ${path}: ${String(err)}`);
  }
  const j = (await res.json().catch(() => ({}))) as { code?: number; data?: T; message?: string; suggestion?: string };
  if (!res.ok || j.code !== 0 || !j.data) {
    throw new TripoError(`${path}: HTTP ${res.status} código ${j.code ?? "?"} ${j.message ?? ""} ${j.suggestion ?? ""}`.trim());
  }
  return j.data;
}

async function upload(file: Buffer, name: string, mime: string) {
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array(file)], { type: mime }), name);
  return (await call<{ file_token: string }>("POST", "/files", fd)).file_token;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Espera a tarefa terminar (consulta a cada 4 s, no máximo `limitMs`). */
async function wait(taskId: string, limitMs = 8 * 60_000): Promise<Task> {
  const t0 = Date.now();
  while (Date.now() - t0 < limitMs) {
    const t = await call<Task>("GET", `/tasks/${taskId}`);
    if (t.status === "success") return t;
    if (["failed", "cancelled", "banned", "expired"].includes(t.status)) {
      throw new TripoError(`tarefa ${taskId} ${t.status}: ${t.error_code ?? ""} ${t.error_message ?? ""}`.trim());
    }
    await sleep(4000);
  }
  throw new TripoError(`tarefa ${taskId}: sem resposta em ${Math.round(limitMs / 60_000)} min`);
}

async function download(t: Task) {
  const url = t.output?.model_url;
  if (!url) throw new TripoError(`tarefa ${t.task_id} sem arquivo de saída`);
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new TripoError(`download da tarefa ${t.task_id}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function rig(input: string) {
  const { task_id } = await call<{ task_id: string }>("POST", "/animations/rig", { input, ...RIG_PARAMS });
  const t = await wait(task_id);
  return { task: task_id, glb: await download(t) };
}

/**
 * Ficha (PNG do personagem em T-pose) -> modelo 3D com esqueleto. Devolve o GLB com esqueleto, o GLB sem
 * esqueleto (para refazer o esqueleto se a tarefa expirar) e a tarefa do esqueleto (base das animações).
 */
export async function riggedModel(png: Buffer) {
  const token = await upload(png, "personagem.png", "image/png");
  const { task_id } = await call<{ task_id: string }>("POST", "/generation/image-to-model", { input: token, ...MODEL_PARAMS });
  const base = await download(await wait(task_id));
  const rigged = await rig(task_id);
  return { glb: rigged.glb, base, rigTask: rigged.task };
}

/** A tarefa do esqueleto ainda tem os arquivos no Tripo? (expiram em 7 dias) */
export async function taskExpired(taskId: string) {
  const t = await call<Task>("GET", `/tasks/${taskId}`);
  return !!t.files_expired || t.status !== "success";
}

/** Refaz o esqueleto a partir do modelo sem esqueleto guardado no nosso storage (US$ 0,25). */
export async function rerig(base: Buffer) {
  const token = await upload(base, "modelo.glb", "model/gltf-binary");
  return (await rig(token)).task;
}

/**
 * Uma animação da biblioteca (`preset:biped:<nome>`) aplicada ao modelo com esqueleto, com o boneco no lugar:
 * GLB com o modelo, a textura e a animação.
 */
export async function animation(rigTask: string, name: string) {
  const { task_id } = await call<{ task_id: string }>("POST", "/animations/retarget", {
    input: rigTask,
    animation: `preset:biped:${name}`,
    out_format: "glb",
    animate_in_place: true,
  });
  return download(await wait(task_id, 5 * 60_000));
}

import "server-only";
import { SELECTED_ANIMATIONS } from "@/lib/catalog";
import { tidyCutout } from "@/lib/compose";
import { env } from "@/lib/env";
import * as repo from "@/lib/db/orders";
import { applyClips, type AnimLibrary } from "@/lib/anim-library";
import { generateSheetCutout, generateTposeFromImage, paintModelView } from "@/lib/generator";
import { alertOps } from "@/lib/notify";
import { VIEWS, bakeViews, baseColorOf, decodeImage, encodeJpeg, readPaintMesh, renderClay, replaceBaseColor } from "@/lib/paint3d";
import { renderMockPng } from "@/lib/mock-assets";
import { renderMockGlb } from "@/lib/mock-glb";
import { keys, storage } from "@/lib/storage";
import * as tripo from "@/lib/tripo";
import library from "@/assets/animacoes.json";

/**
 * Personagem 3D (pedido kind 'model') e animações extras (kind 'animations'), gerados em segundo plano no
 * próprio servidor depois do pagamento.
 *
 * Personagem 3D: o cliente escolhe uma imagem do personagem (ou a ficha). 1) A OpenAI faz a T-pose do personagem
 * com a roupa daquela imagem (a ficha já é uma T-pose). 2) O Tripo faz o modelo low poly com esqueleto ActorCore
 * (~80 s, US$ 0,65). 3) A OpenAI pinta o modelo de frente, de costas e dos lados, e a pintura vira a textura
 * (paint3d.ts; 4 imagens, ~2 min): o rosto e a roupa ficam fiéis à imagem, a forma continua a do Tripo.
 * 4) As animações grátis (biblioteca reaproveitada) entram no GLB, sem custo.
 * Animações extras: geradas no Tripo sob medida a partir da tarefa do esqueleto (US$ 0,10 cada), com a textura
 * pintada trocada no GLB (o Tripo usa o mesmo mapeamento em todos os arquivos do personagem).
 */

const lib = library as AnimLibrary;
/** O Tripo apaga os arquivos das tarefas em 7 dias: depois de 6, refaz o esqueleto antes de animar. */
const RIG_MAX_AGE_MS = 6 * 86_400_000;

const mock = () => env().PIPELINE_DRIVER === "mock";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mockDelay = () => sleep(Number(process.env.MOCK_PIPELINE_STEP_MS ?? 1200));

/** O 3D está disponível? (no modo real precisa da chave do Tripo) */
export function model3dEnabled() {
  return mock() || !!env().TRIPO_API_KEY;
}

/** Animações grátis que a biblioteca tem (gerada uma vez por scripts/gerar-animacoes.mts). */
export function freeAnimations(): string[] {
  if (mock()) return [...SELECTED_ANIMATIONS];
  return SELECTED_ANIMATIONS.filter((a) => lib.clips[a]);
}

/** De onde sai o personagem 3D: a ficha (versão N) ou uma imagem criada. */
export type ModelSource = { type: "sheet"; attempt: number } | { type: "pose"; id: string };

export function parseSource(raw: string | null | undefined): ModelSource | null {
  const [type, value] = (raw ?? "").split(":");
  if (type === "sheet" && /^\d+$/.test(value ?? "")) return { type, attempt: Number(value) };
  if (type === "pose" && /^[0-9a-f-]{36}$/i.test(value ?? "")) return { type, id: value };
  return null;
}

// fila própria: o Tripo aceita até 10 tarefas ao mesmo tempo por conta
const g = globalThis as unknown as { __retroTripo?: { active: number; waiting: (() => void)[] } };
const q = (g.__retroTripo ??= { active: 0, waiting: [] });
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (q.active >= 4) await new Promise<void>((r) => q.waiting.push(r));
  q.active++;
  try {
    return await fn();
  } finally {
    q.active--;
    q.waiting.shift()?.();
  }
}

export type JobHooks = {
  stage(message: string): Promise<void>;
  completed(rigTask?: string): Promise<void>;
  failed(error: string): Promise<void>;
};

/** Gera o personagem 3D de um pedido kind 'model' (já reservado como 'processing'). */
export function startModelJob(order: repo.Order, hooks: JobHooks) {
  void (async () => {
    const parent = order.parent_id ? await repo.getOrder(order.parent_id) : null;
    const source = parseSource(order.model_source);
    if (!parent || !source) throw new Error("personagem ou imagem de origem não encontrados");
    const st = await storage();
    const t0 = Date.now();

    // 1) a T-pose com a roupa da imagem escolhida (se já foi feita numa tentativa anterior, reaproveita)
    let tpose = await st.get(keys.tpose(order.id));
    if (!tpose) {
      await hooks.stage("Montando o personagem em T-pose com a roupa desta imagem…");
      if (mock()) {
        await mockDelay();
        tpose = renderMockPng("sheet", { background: false });
      } else if (source.type === "sheet") {
        tpose =
          (await st.get(keys.sheetCutout(parent.id, source.attempt))) ??
          tidyCutout(await generateSheetCutout(await need(st.get(keys.sheet(parent.id, source.attempt)), "ficha")));
      } else {
        // quem é o personagem: a ficha atual (de preferência a versão sem cenário)
        const attempt = parent.result_attempt ?? 1;
        const sheet =
          (await st.get(keys.sheetCutout(parent.id, attempt))) ?? (await need(st.get(keys.sheet(parent.id, attempt)), "ficha"));
        const image =
          (await st.get(keys.customCutout(parent.id, source.id))) ?? (await need(st.get(keys.custom(parent.id, source.id)), "imagem"));
        tpose = tidyCutout(await generateTposeFromImage(sheet, image));
      }
      await st.put(keys.tpose(order.id), tpose, "image/png");
    }

    // 2) o modelo 3D com esqueleto (guardado logo: se a pintura falhar, a nova tentativa não paga o Tripo de novo)
    let rigged: Buffer;
    let base: Buffer;
    let rigTask: string;
    const saved = order.model_task ? await st.get(keys.modelTripo(order.id)) : null;
    const savedBase = saved ? await st.get(keys.modelBase(order.id)) : null;
    if (saved && savedBase && order.model_task) {
      rigged = saved;
      base = savedBase;
      rigTask = order.model_task;
    } else if (mock()) {
      await hooks.stage("Modelando em 3D e montando o esqueleto… (cerca de 2 minutos)");
      await mockDelay();
      rigged = base = renderMockGlb();
      rigTask = "mock";
    } else {
      await hooks.stage("Modelando em 3D e montando o esqueleto… (cerca de 2 minutos)");
      const r = await limited(() => tripo.riggedModel(tpose));
      rigged = r.glb;
      base = r.base;
      rigTask = r.rigTask;
      await st.put(keys.modelTripo(order.id), rigged, "model/gltf-binary");
      await st.put(keys.modelBase(order.id), base, "model/gltf-binary");
      await repo.setModelTask(order.id, rigTask);
    }

    // 3) a pintura de todos os lados (no mock, o bloco de teste não tem textura)
    if (!mock()) {
      await hooks.stage("Pintando o personagem em 3D com o rosto e a roupa da imagem… (cerca de 2 minutos)");
      // na última tentativa, se a pintura falhar, entrega com a textura do Tripo em vez de estornar
      const texture = await paint(order.id, rigged, tpose, st).catch(async (err) => {
        if (order.attempt < 2) throw err;
        await alertOps(`Personagem 3D ${order.id}: a pintura falhou, entregue com a textura do Tripo. Erro: ${String(err).slice(0, 300)}`);
        return null;
      });
      if (texture) {
        await st.put(keys.modelTexture(order.id), texture, "image/jpeg");
        rigged = replaceBaseColor(rigged, texture);
        base = replaceBaseColor(base, texture);
      }
    }

    // 4) as animações grátis
    const ids = freeAnimations();
    const animated = mock()
      ? renderMockGlb({ animations: ids })
      : ids.length
        ? applyClips(rigged, lib, ids)
        : rigged;
    await st.put(keys.model(order.id), rigged, "model/gltf-binary");
    await st.put(keys.modelBase(order.id), base, "model/gltf-binary");
    await st.put(keys.modelAnimated(order.id), animated, "model/gltf-binary");
    console.info(`[3d] personagem 3D ${order.id} pronto em ${Math.round((Date.now() - t0) / 1000)} s`);
    await hooks.completed(rigTask);
  })().catch(async (err) => {
    const msg = String(err instanceof Error ? err.message : err);
    console.error(`[3d] personagem 3D ${order.id} falhou: ${msg}`);
    await hooks.failed(msg);
  });
}

/**
 * Pinta o modelo: desenha o boneco cinza de cada lado, a OpenAI pinta (primeiro a frente; depois costas e lados
 * juntos, com a frente pintada de referência) e as vistas viram a nova textura (JPEG). Vistas já pintadas numa
 * tentativa anterior são reaproveitadas.
 */
async function paint(modelId: string, rigged: Buffer, tpose: Buffer, st: Awaited<ReturnType<typeof storage>>) {
  const t0 = Date.now();
  const mesh = readPaintMesh(rigged);
  const view = async (name: string, deg: number, front?: Buffer) => {
    const key = keys.modelView(modelId, name);
    const done = await st.get(key);
    if (done) return done;
    const painted = await paintModelView(renderClay(mesh, deg), tpose, name, front);
    await st.put(key, painted, "image/png");
    return painted;
  };
  const [front, ...rest] = VIEWS;
  const frontPng = await view(front.name, front.deg);
  const others = await Promise.all(rest.map((v) => view(v.name, v.deg, frontPng)));
  const images = [frontPng, ...others];
  const texture = bakeViews(
    mesh,
    decodeImage(baseColorOf(rigged)),
    VIEWS.map((v, i) => ({ deg: v.deg, weight: v.weight, image: decodeImage(images[i]) })),
  );
  console.info(`[3d] pintura do ${modelId} em ${Math.round((Date.now() - t0) / 1000)} s`);
  return encodeJpeg(texture);
}

async function need<T>(p: Promise<T | null>, what: string): Promise<T> {
  const v = await p;
  if (!v) throw new Error(`${what} não encontrada no armazenamento`);
  return v;
}

/** Gera no Tripo as animações extras de uma compra (já reservada como 'processing'). */
export function startAnimationsJob(purchase: repo.Order, hooks: JobHooks) {
  void (async () => {
    const model = purchase.parent_id ? await repo.getOrder(purchase.parent_id) : null;
    if (!model || model.kind !== "model" || model.status !== "completed" || !model.model_task)
      throw new Error("o personagem 3D da compra não está pronto");
    const st = await storage();
    let task = model.model_task;
    let fresh = false;
    // o Tripo devolve cada animação com a textura dele: troca pela pintada (personagens de antes da pintura não têm)
    const texture = mock() ? null : await st.get(keys.modelTexture(model.id));
    for (const id of purchase.animations ?? []) {
      let glb: Buffer;
      if (mock()) {
        await mockDelay();
        glb = renderMockGlb({ animations: [id], color: [0.96, 0.62, 0.2] });
      } else {
        // a tarefa do esqueleto expira em 7 dias: refaz o esqueleto a partir do modelo guardado
        const old = Date.now() - new Date(model.model_ready_at ?? 0).getTime() > RIG_MAX_AGE_MS;
        if (!fresh && old && (await tripo.taskExpired(task).catch(() => true))) {
          const base = await need(st.get(keys.modelBase(model.id)), "modelo sem esqueleto");
          task = await limited(() => tripo.rerig(base));
          await repo.setModelTask(model.id, task);
        }
        fresh = true;
        glb = await limited(() => tripo.animation(task, id));
        if (texture) glb = replaceBaseColor(glb, texture);
      }
      await st.put(keys.animation(model.id, purchase.id, id), glb, "model/gltf-binary");
    }
    await hooks.completed();
  })().catch(async (err) => {
    const msg = String(err instanceof Error ? err.message : err);
    console.error(`[3d] animações da compra ${purchase.id} falharam: ${msg}`);
    await hooks.failed(msg);
  });
}

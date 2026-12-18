import "server-only";
import { SELECTED_ANIMATIONS } from "@/lib/catalog";
import { env } from "@/lib/env";
import * as repo from "@/lib/db/orders";
import { applyClips, type AnimLibrary } from "@/lib/anim-library";
import { renderMockGlb } from "@/lib/mock-glb";
import { WORKER_ID } from "@/lib/pipeline";
import { keys, storage } from "@/lib/storage";
import * as tripo from "@/lib/tripo";
import library from "@/assets/animacoes.json";

/**
 * Modelo 3D do personagem (Tripo) e animações compradas, em segundo plano no próprio servidor.
 *
 * - Modelo: quando a ficha fica pronta, o PNG do personagem em T-pose vai para o Tripo (modelo low poly + esqueleto
 *   ActorCore, ~80 s, US$ 0,65). Guardamos o GLB com esqueleto, o GLB sem esqueleto (para refazer o esqueleto se
 *   a tarefa do Tripo expirar) e o GLB com as animações grátis aplicadas (biblioteca reaproveitada).
 * - Animações compradas: geradas no Tripo sob medida a partir da tarefa do esqueleto (US$ 0,10 cada).
 *
 * O estado fica no banco (model_status, model_worker): a varredura retoma o que um reinício do servidor deixou
 * pela metade.
 */

const lib = library as AnimLibrary;
/** Tentativas automáticas do modelo por versão da ficha (depois disso, só pelo botão do dono). */
export const MODEL_AUTO_TRIES = 2;
/** O Tripo apaga os arquivos das tarefas em 7 dias: depois de 6, refaz o esqueleto antes de animar. */
const RIG_MAX_AGE_MS = 6 * 86_400_000;

const mock = () => env().PIPELINE_DRIVER === "mock";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mockDelay = () => sleep(Number(process.env.MOCK_PIPELINE_STEP_MS ?? 1200));

/** O 3D está disponível? (no modo real precisa da chave do Tripo) */
export function model3dEnabled() {
  return mock() || !!env().TRIPO_API_KEY;
}

/** Animações grátis que a biblioteca tem (a biblioteca é gerada uma vez por scripts/gerar-animacoes.mts). */
export function freeAnimations(): string[] {
  if (mock()) return [...SELECTED_ANIMATIONS];
  return SELECTED_ANIMATIONS.filter((a) => lib.clips[a]);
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

export type ModelHooks = {
  /** Falhou de vez (depois das tentativas automáticas): avisar a equipe. */
  failed(orderId: string, error: string): Promise<void>;
};

/**
 * Gera o modelo 3D da versão `attempt` da ficha (precisa do PNG do personagem em T-pose já guardado).
 * Não faz nada se este processo já está gerando essa versão.
 */
export async function startModelJob(orderId: string, attempt: number, hooks: ModelHooks) {
  if (!model3dEnabled()) return false;
  if (!(await repo.beginModel(orderId, attempt, WORKER_ID))) return false;
  void runModel(orderId, attempt).catch(async (err) => {
    const msg = String(err instanceof Error ? err.message : err);
    console.error(`[3d] modelo do pedido ${orderId} (a${attempt}) falhou: ${msg}`);
    if (!(await repo.failModel(orderId, attempt, msg))) return;
    const o = await repo.getOrder(orderId);
    if (o && o.result_attempt === attempt && o.model_tries < MODEL_AUTO_TRIES) {
      await sleep(mock() ? 0 : 30_000);
      await startModelJob(orderId, attempt, hooks);
    } else {
      await hooks.failed(orderId, msg);
    }
  });
  return true;
}

async function runModel(orderId: string, attempt: number) {
  const st = await storage();
  const png = await st.get(keys.sheetCutout(orderId, attempt));
  if (!png) throw new Error("PNG do personagem (T-pose) não encontrado");
  let rigged: Buffer;
  let base: Buffer;
  let animated: Buffer;
  let rigTask: string;
  const t0 = Date.now();
  if (mock()) {
    await mockDelay();
    rigged = base = renderMockGlb();
    animated = renderMockGlb({ animations: freeAnimations() });
    rigTask = "mock";
  } else {
    const r = await limited(() => tripo.riggedModel(png));
    rigged = r.glb;
    base = r.base;
    rigTask = r.rigTask;
    const ids = freeAnimations();
    animated = ids.length ? applyClips(rigged, lib, ids) : rigged;
  }
  await st.put(keys.model(orderId, attempt), rigged, "model/gltf-binary");
  await st.put(keys.modelBase(orderId, attempt), base, "model/gltf-binary");
  await st.put(keys.modelAnimated(orderId, attempt), animated, "model/gltf-binary");
  await repo.finishModel(orderId, attempt, rigTask);
  console.info(`[3d] modelo do pedido ${orderId} (a${attempt}) pronto em ${Math.round((Date.now() - t0) / 1000)} s`);
}

// ---------------- animações compradas ----------------

export type AnimationHooks = {
  completed(): Promise<void>;
  failed(error: string): Promise<void>;
};

/** Gera no Tripo as animações de uma compra (a compra já está reservada como 'processing'). */
export function startAnimationsJob(purchase: repo.Order, hooks: AnimationHooks) {
  void (async () => {
    const parent = purchase.parent_id ? await repo.getOrder(purchase.parent_id) : null;
    if (!parent) throw new Error("personagem da compra não encontrado");
    const attempt = parent.model_attempt;
    if (!attempt || parent.model_status !== "ready" || !parent.model_task)
      throw new Error("o modelo 3D do personagem não está pronto");
    const st = await storage();
    const ids = purchase.animations ?? [];
    let task = parent.model_task;
    for (const id of ids) {
      let glb: Buffer;
      if (mock()) {
        await mockDelay();
        glb = renderMockGlb({ animations: [id], color: [0.96, 0.62, 0.2] });
      } else {
        // a tarefa do esqueleto expira em 7 dias: refaz o esqueleto a partir do modelo guardado
        if (task === parent.model_task && Date.now() - new Date(parent.model_ready_at ?? 0).getTime() > RIG_MAX_AGE_MS) {
          if (await tripo.taskExpired(task).catch(() => true)) {
            const base = await st.get(keys.modelBase(parent.id, attempt));
            if (!base) throw new Error("modelo sem esqueleto não encontrado");
            task = await limited(() => tripo.rerig(base));
            await repo.setModelTask(parent.id, attempt, task);
          }
        }
        glb = await limited(() => tripo.animation(task, id));
      }
      await st.put(keys.animation(parent.id, purchase.id, id), glb, "model/gltf-binary");
    }
    await hooks.completed();
  })().catch(async (err) => {
    const msg = String(err instanceof Error ? err.message : err);
    console.error(`[3d] animações da compra ${purchase.id} falharam: ${msg}`);
    await hooks.failed(msg);
  });
}

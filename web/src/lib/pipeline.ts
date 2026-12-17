import "server-only";
import crypto from "node:crypto";
import { env } from "@/lib/env";
import {
  ASPECT_INFO,
  STAGE_LABEL,
  type Aspect,
  type Look,
  type Outfit,
  type Pose,
  type Stage,
} from "@/lib/catalog";
import {
  composeOnBackground,
  placeOnCanvas,
  pngSize,
  sideBySide,
  tidyCutout,
} from "@/lib/compose";
import type { Order, Outputs } from "@/lib/db/orders";
import {
  GenerationError,
  generateBackground,
  generateCharacterCutout,
  generateSheetCutout,
  SHEET_PLACE_FALLBACK,
  describePlace,
  generateFittedBackground,
  generateFullScene,
  generatePose,
  generateSheet,
} from "@/lib/generator";
import { renderMockPng } from "@/lib/mock-assets";
import { keys, storage } from "@/lib/storage";

/**
 * Execução da geração dentro do próprio servidor (não precisa de GPU: as imagens vêm da API da OpenAI).
 *
 * Cada processo tem um WORKER_ID. Se o servidor reiniciar no meio de uma geração, a varredura
 * (orders-service.sweep) encontra o trabalho com outro WORKER_ID e trata como falha interna:
 * o pedido tenta de novo sozinho e a pose personalizada devolve o crédito.
 */
/**
 * Estado do processo guardado em globalThis: o Next carrega este módulo mais de uma vez (rotas da API e
 * jobs de fundo em bundles diferentes), e cada cópia precisa ver o MESMO id, fila e lista de trabalhos.
 */
const g = globalThis as unknown as {
  __retroWorker?: {
    id: string;
    active: number;
    waiting: (() => void)[];
    running: Set<string>;
  };
};
const proc = (g.__retroWorker ??= {
  id: crypto.randomBytes(6).toString("hex"),
  active: 0,
  waiting: [],
  running: new Set(),
});
export const WORKER_ID = proc.id;

export type JobHooks = {
  /** false quando esta tentativa já foi substituída por outra: o trabalho para antes da próxima imagem. */
  isCurrent(): Promise<boolean>;
  progress(stage: Stage, progress: number, message?: string): Promise<void>;
  completed(outputs: Outputs, timings: Record<string, number>): Promise<void>;
  failed(reason: GenerationError["reason"], error: string): Promise<void>;
};

// ---------------- fila de chamadas à API ----------------

/** Limita quantas imagens são geradas ao mesmo tempo no processo inteiro (todas as pessoas juntas). */
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (proc.active >= env().OPENAI_CONCURRENCY)
    await new Promise<void>((r) => proc.waiting.push(r));
  proc.active++;
  console.info(
    `[pipeline] chamada iniciada (${proc.active} em andamento, ${proc.waiting.length} na fila)`,
  );
  try {
    return await fn();
  } finally {
    proc.active--;
    proc.waiting.shift()?.();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mock = () => env().PIPELINE_DRIVER === "mock";
const mockDelay = () =>
  sleep(Number(process.env.MOCK_PIPELINE_STEP_MS ?? 1200));

const running = proc.running;

// ---------------- personagem (ficha + poses do pacote) ----------------

class Superseded extends Error {}

/** Inicia a geração em segundo plano e devolve o identificador do trabalho. */
export function startCharacterJob(order: Order, hooks: JobHooks): string {
  const callId = `${env().PIPELINE_DRIVER}-${WORKER_ID}-${order.id}-a${order.attempt}`;
  if (running.has(callId)) return callId;
  running.add(callId);
  void runCharacterJob(order, hooks)
    .catch(async (err) => {
      if (err instanceof Superseded) {
        console.info(
          `[pipeline] pedido ${order.id} a${order.attempt} substituído por outra tentativa: interrompido`,
        );
        return;
      }
      const ge =
        err instanceof GenerationError
          ? err
          : new GenerationError("internal", String(err));
      console.error(
        `[pipeline] pedido ${order.id} a${order.attempt} falhou (${ge.reason}): ${ge.message}`,
      );
      await hooks
        .failed(ge.reason, ge.message)
        .catch((e) => console.error("[pipeline] erro ao registrar falha", e));
    })
    .finally(() => running.delete(callId));
  return callId;
}

async function runCharacterJob(order: Order, hooks: JobHooks) {
  const t0 = Date.now();
  const st = await storage();
  if (!order.input_key)
    throw new GenerationError("invalid_input", "pedido sem foto de entrada");
  const photo = await st.get(order.input_key);
  if (!photo)
    throw new GenerationError(
      "invalid_input",
      "foto de entrada não encontrada no storage",
    );
  const ext = order.input_key.split(".").pop() ?? "jpg";

  const abortIfReplaced = async () => {
    if (!(await hooks.isCurrent())) throw new Superseded();
  };
  // Ficha igual às imagens: 1) o personagem em T-pose sem fundo; 2) o cenário criado em volta dele (inspirado
  // no lugar da foto); 3) o PNG original colado por cima. O PNG sem fundo fica guardado para baixar.
  await hooks.progress("sheet", 0.05, STAGE_LABEL.sheet);
  const [W, H] = (
    mock() ? [384, 576] : ASPECT_INFO.portrait.size.split("x").map(Number)
  ) as [number, number];
  let cutout: Buffer;
  if (mock()) {
    await mockDelay();
    cutout = renderMockPng("sheet", { background: false });
  } else {
    // só na nova geração pedida pelo cliente: o que ele quer de diferente
    const note = order.regen_used > 0 ? order.regen_note : null;
    cutout = await limited(() =>
      generateSheet(photo, ext, (order.outfit ?? "auto") as Outfit, note),
    );
  }
  await abortIfReplaced();
  await hooks.progress(
    "sheet",
    0.2,
    "Montando o cenário em volta do personagem",
  );
  let background: Buffer;
  try {
    const canvas = placeOnCanvas(cutout, W, H);
    if (mock()) {
      await mockDelay();
      background = renderMockPng("custom", { figure: false, size: [W, H] });
    } else {
      // igual às outras imagens: o lugar vai só em texto (a foto não entra, senão a pessoa sai duplicada no fundo)
      const place = await describePlace(photo, ext);
      background = await limited(() =>
        generateFittedBackground(canvas, place, "portrait"),
      );
    }
    const got = pngSize(background);
    if (got.width !== W || got.height !== H)
      throw new Error(
        `fundo veio ${got.width}x${got.height}, esperado ${W}x${H}`,
      );
  } catch (err) {
    if (err instanceof GenerationError && err.reason === "moderation")
      throw err;
    // reserva: cenário gerado à parte (o encaixe fica pior, mas a ficha sai)
    console.warn(
      `[pipeline] ficha ${order.id}: cenário encaixado falhou, usando cenário à parte`,
      err,
    );
    background = mock()
      ? renderMockPng("custom", { figure: false, size: [W, H] })
      : await limited(() =>
          generateBackground(SHEET_PLACE_FALLBACK, "portrait"),
        );
  }
  await abortIfReplaced();
  let sheet: Buffer;
  let sheetPng: Buffer;
  try {
    sheet = composeOnBackground(background, cutout);
    sheetPng = tidyCutout(cutout);
  } catch (err) {
    throw new GenerationError("internal", `montagem da ficha: ${String(err)}`);
  }
  await st.put(
    keys.sheetCutout(order.id, order.attempt),
    sheetPng,
    "image/png",
  );
  await st.put(keys.sheet(order.id, order.attempt), sheet, "image/png");
  const tSheet = Date.now() - t0;

  // pacote atual: só a ficha (as imagens são pedidas uma a uma). Pedidos antigos ainda têm poses prontas.
  const total = order.poses.length;
  let done = 0;
  if (total)
    await hooks.progress("poses", 0.35, `${STAGE_LABEL.poses} (0 de ${total})`);
  await Promise.all(
    order.poses.map(async (pose) => {
      await abortIfReplaced();
      let png: Buffer;
      if (mock()) {
        await mockDelay();
        png = renderMockPng(pose);
      } else {
        png = await limited(() => generatePose(sheet, pose));
      }
      await st.put(keys.pose(order.id, order.attempt, pose), png, "image/png");
      done++;
      await hooks.progress(
        "poses",
        0.35 + (0.6 * done) / total,
        `${STAGE_LABEL.poses} (${done} de ${total})`,
      );
    }),
  );

  await hooks.progress("upload", 0.98, STAGE_LABEL.upload);
  await hooks.completed(
    { sheet: true, sheetCutout: true, poses: [...order.poses] as Pose[] },
    { sheet_s: tSheet / 1000, total_s: (Date.now() - t0) / 1000 },
  );
}

// ---------------- pose personalizada ----------------

export type PoseHooks = {
  completed(): Promise<void>;
  failed(reason: GenerationError["reason"], error: string): Promise<void>;
};

export type ImageRequest = {
  orderId: string;
  requestId: string;
  sheetAttempt: number;
  /** Pose descrita pelo cliente. */
  prompt: string;
  /** Fundo descrito pelo cliente (vazio: um lugar tranquilo que combine com a pose). */
  background: string;
  look: Look;
  outfitText: string | null;
  aspect: Aspect;
  /** Outro personagem do cliente que aparece junto. */
  partner?: { orderId: string; sheetAttempt: number } | null;
  /** Nomes dos personagens (do pedido), para a pose em dupla poder chamar cada um pelo nome. */
  names?: { first: string | null; second: string | null };
  /** false: personagem e cenário numa geração só (o cenário pode ficar na frente dele; sem PNG). */
  separate?: boolean;
};

const ASPECT_MOCK: Record<Aspect, [number, number]> = {
  portrait: [384, 576],
  square: [480, 480],
  landscape: [576, 384],
};

/**
 * Uma imagem do pacote: o personagem (fundo transparente, a partir da ficha) e o fundo são gerados em
 * paralelo e depois montados. Guarda a imagem final e o personagem recortado, que o cliente baixa à parte.
 */
export function startCustomPose(input: ImageRequest, hooks: PoseHooks) {
  if (running.has(input.requestId)) return;
  running.add(input.requestId);
  void (async () => {
    const st = await storage();
    const sheet = await st.get(keys.sheet(input.orderId, input.sheetAttempt));
    if (!sheet)
      throw new GenerationError(
        "internal",
        "ficha do personagem não encontrada",
      );
    let partnerSheet: Buffer | undefined;
    if (input.partner) {
      partnerSheet =
        (await st.get(
          keys.sheet(input.partner.orderId, input.partner.sheetAttempt),
        )) ?? undefined;
      if (!partnerSheet)
        throw new GenerationError(
          "internal",
          "ficha do segundo personagem não encontrada",
        );
    }
    const place =
      input.background.trim() ||
      `a calm everyday place that fits this pose: ${input.prompt}`;
    if (input.separate === false) {
      // tudo numa geração só: o cenário pode ficar na frente do personagem (sem PNG dele à parte)
      let full: Buffer;
      if (mock()) {
        await mockDelay();
        const [mw, mh] = ASPECT_MOCK[input.aspect];
        full = composeOnBackground(
          renderMockPng("custom", { figure: false, size: [mw, mh] }),
          renderMockPng("custom", { background: false }),
        );
      } else {
        full = await limited(() =>
          generateFullScene(
            sheet,
            input.prompt,
            input.look,
            input.outfitText,
            place,
            input.aspect,
            partnerSheet,
            input.names,
          ),
        );
      }
      await st.put(
        keys.custom(input.orderId, input.requestId),
        full,
        "image/png",
      );
      await hooks.completed();
      return;
    }
    // 1) o personagem na pose, com fundo transparente; 2) o fundo criado EM VOLTA dele, já posicionado
    //    na tela final; 3) o PNG original é colado por cima, então o personagem não muda nada.
    const [W, H] = (
      mock()
        ? ASPECT_MOCK[input.aspect]
        : ASPECT_INFO[input.aspect].size.split("x").map(Number)
    ) as [number, number];
    let cutout: Buffer;
    if (mock()) {
      await mockDelay();
      cutout = renderMockPng("custom", { background: false });
      if (partnerSheet)
        cutout = sideBySide(
          cutout,
          renderMockPng("sheet", { background: false }),
        );
    } else {
      cutout = await limited(() =>
        generateCharacterCutout(
          sheet,
          input.prompt,
          input.look,
          input.outfitText,
          partnerSheet,
          input.names,
        ),
      );
    }
    let background: Buffer;
    try {
      const canvas = placeOnCanvas(cutout, W, H);
      if (mock()) {
        await mockDelay();
        background = renderMockPng("custom", { figure: false, size: [W, H] });
      } else {
        background = await limited(() =>
          generateFittedBackground(canvas, place, input.aspect),
        );
      }
      const got = pngSize(background);
      if (got.width !== W || got.height !== H)
        throw new Error(
          `fundo veio ${got.width}x${got.height}, esperado ${W}x${H}`,
        );
    } catch (err) {
      if (err instanceof GenerationError && err.reason === "moderation")
        throw err;
      // reserva: fundo gerado à parte (o encaixe fica pior, mas a imagem sai)
      console.warn(
        `[pipeline] imagem ${input.requestId}: fundo encaixado falhou, usando fundo à parte`,
        err,
      );
      background = mock()
        ? renderMockPng("custom", { figure: false, size: [W, H] })
        : await limited(() => generateBackground(place, input.aspect));
    }
    let final: Buffer;
    let tidy: Buffer;
    try {
      final = composeOnBackground(background, cutout);
      tidy = tidyCutout(cutout);
    } catch (err) {
      throw new GenerationError(
        "internal",
        `montagem da imagem: ${String(err)}`,
      );
    }
    await st.put(
      keys.customCutout(input.orderId, input.requestId),
      tidy,
      "image/png",
    );
    await st.put(
      keys.custom(input.orderId, input.requestId),
      final,
      "image/png",
    );
    await hooks.completed();
  })()
    .catch(async (err) => {
      const ge =
        err instanceof GenerationError
          ? err
          : new GenerationError("internal", String(err));
      console.error(
        `[pipeline] imagem ${input.requestId} falhou (${ge.reason}): ${ge.message}`,
      );
      await hooks
        .failed(ge.reason, ge.message)
        .catch((e) => console.error("[pipeline] erro ao registrar falha", e));
    })
    .finally(() => running.delete(input.requestId));
}

// ---------------- personagem da ficha em PNG (sob demanda) ----------------

/** Recortes da ficha em andamento ou que falharam neste processo (chave: pedido + versão da ficha). */
const sheetCutoutJobs = new Map<
  string,
  { state: "processing" } | { state: "failed"; error: string }
>();

export function sheetCutoutState(orderId: string, attempt: number) {
  return sheetCutoutJobs.get(`${orderId}:${attempt}`)?.state ?? null;
}

/**
 * Gera (uma vez por versão da ficha) o personagem da ficha sem o cenário, em PNG transparente.
 * `done` grava no pedido que o arquivo existe. Repetir enquanto roda não gera de novo.
 */
export function startSheetCutout(
  orderId: string,
  attempt: number,
  done: () => Promise<void>,
) {
  const id = `${orderId}:${attempt}`;
  if (sheetCutoutJobs.get(id)?.state === "processing") return;
  sheetCutoutJobs.set(id, { state: "processing" });
  void (async () => {
    const st = await storage();
    const sheet = await st.get(keys.sheet(orderId, attempt));
    if (!sheet)
      throw new GenerationError(
        "internal",
        "ficha do personagem não encontrada",
      );
    let cutout: Buffer;
    if (mock()) {
      await mockDelay();
      cutout = renderMockPng("sheet", { background: false });
    } else {
      cutout = await limited(() => generateSheetCutout(sheet));
    }
    await st.put(
      keys.sheetCutout(orderId, attempt),
      tidyCutout(cutout),
      "image/png",
    );
    await done();
    sheetCutoutJobs.delete(id);
  })().catch((err) => {
    const msg = err instanceof GenerationError ? err.message : String(err);
    console.error(`[pipeline] PNG da ficha ${id} falhou: ${msg}`);
    sheetCutoutJobs.set(id, { state: "failed", error: msg });
  });
}

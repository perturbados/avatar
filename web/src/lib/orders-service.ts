import "server-only";
import crypto from "node:crypto";
import { env } from "@/lib/env";
import {
  BACKGROUND_MAX_CHARS,
  CUSTOM_POSE_MAX_CHARS,
  OUTFIT_TEXT_MAX_CHARS,
  PACKAGE_INFO,
  type Aspect,
  type Look,
  type OrderKind,
  type OrderStatus,
  type Outfit,
  type PackageId,
  type Pose,
  type Stage,
} from "@/lib/catalog";
import * as repo from "@/lib/db/orders";
import type { Order } from "@/lib/db/orders";
import { PaymentInputError, payments } from "@/lib/payments";
import { WORKER_ID, startCharacterJob, startCustomPose, type JobHooks } from "@/lib/pipeline";
import { isOutfitText, isTextFlagged } from "@/lib/generator";
import { keys, storage } from "@/lib/storage";
import { alertOps, emailOrderCompleted, emailOrderFailed } from "@/lib/notify";
import { adminPrices, confirmAdminRealtime, isOwner, type SessionUser } from "@/lib/auth";

/** Uma nova geração grátis por pedido concluído (reduz pedidos de reembolso). */
export const FREE_REGENERATIONS = 1;
/** Tentativas automáticas extras após falha interna. */
const AUTO_RETRIES = 1;
/** Geração sem notícias por este tempo é considerada travada (uma geração normal leva ~2 min). */
const STUCK_AFTER_MS = 10 * 60_000;
/** Poses personalizadas sendo geradas ao mesmo tempo por personagem. */
const MAX_PARALLEL_CUSTOM = 3;

export const ACCEPTED_IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Confere a assinatura real do arquivo (não confia só no Content-Type enviado pelo navegador). */
export function sniffImage(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

export class ForbiddenError extends Error {}
/** Erro que o cliente pode ler (vira 409/422 na API). */
export class UserError extends Error {}

async function checkPendingLimit(user: SessionUser) {
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  if ((await repo.countPendingSince(user.id, hourAgo)) >= env().MAX_PENDING_ORDERS_PER_HOUR) {
    throw new ForbiddenError("Muitos pedidos aguardando pagamento. Pague ou aguarde um pouco antes de criar outro.");
  }
}

/** Preço de admin (mínimo R$ 2, papel confirmado em tempo real) ou null para cliente comum. */
async function adminPrice(user: SessionUser, item: "basic" | "pose_pack") {
  if (!user.is_admin || !(await confirmAdminRealtime(user.id))) return null;
  return adminPrices()[item];
}

/**
 * Cria o pedido do personagem. Cliente comum: gera a cobrança e aguarda o pagamento.
 * Admin paga o preço de admin (mínimo R$ 2). Só o dono (ADMIN_OWNER) pode pedir `free`: a autorização é
 * refeita aqui no servidor (JWT + introspect em tempo real + teto diário) e o pedido vai direto para a
 * geração, sem cobrança.
 */
export async function createOrder(input: {
  user: SessionUser;
  package: PackageId;
  outfit: Outfit;
  free: boolean;
  image: Buffer;
  imageExt: string;
}) {
  const { user } = input;
  if (input.free) {
    if (!isOwner(user) || !(await confirmAdminRealtime(user.id))) {
      throw new ForbiddenError("Apenas o dono do projeto pode gerar sem pagamento.");
    }
    const since = new Date(Date.now() - 86_400_000).toISOString();
    if ((await repo.countGrantsSince(user.id, since)) >= env().ADMIN_FREE_DAILY_LIMIT) {
      throw new ForbiddenError(`Limite de ${env().ADMIN_FREE_DAILY_LIMIT} gerações grátis em 24h atingido.`);
    }
  } else {
    await checkPendingLimit(user);
  }
  const testPrice = input.free ? null : await adminPrice(user, "basic");
  const amount = input.free ? 0 : (testPrice ?? env().PRICE_BASIC_CENTS);

  const info = PACKAGE_INFO[input.package];
  const id = crypto.randomUUID();
  const inputKey = keys.input(id, input.imageExt);
  const st = await storage();
  await st.put(inputKey, input.image, `image/${input.imageExt === "jpg" ? "jpeg" : input.imageExt}`);
  await repo.createOrder({
    id,
    kind: "character",
    user_id: user.id,
    email: user.email,
    granted_by: input.free ? user.id : null,
    package: input.package,
    outfit: input.outfit,
    poses: [...info.poses],
    pose_credits: info.credits,
    amount_cents: amount,
    payment_provider: input.free ? "admin_grant" : payments().name,
    input_key: inputKey,
  });

  if (input.free) {
    await repo.markPaid(id, `grant_${id}`);
    await alertOps(`Admin ${user.email} (${user.id}) gerou o pedido ${id} sem pagamento (${input.package}).`);
    await dispatch(id, ["paid"]);
    return id;
  }
  if (testPrice) await alertOps(`Admin ${user.email} (${user.id}) criou o pedido ${id} com preço de admin (${amount} centavos).`);
  return id;
}

/** Compra de um pacote de poses extras para um personagem pronto. Gera um pedido próprio, pago à parte. */
export async function createCreditsOrder(user: SessionUser, parent: Order) {
  if (parent.kind !== "character" || parent.user_id !== user.id) throw new ForbiddenError("Só o dono do personagem pode comprar poses.");
  if (!parent.result_attempt) throw new UserError("O personagem ainda não ficou pronto.");
  await checkPendingLimit(user);
  const testPrice = await adminPrice(user, "pose_pack");
  const id = crypto.randomUUID();
  await repo.createOrder({
    id,
    kind: "credits",
    parent_id: parent.id,
    user_id: user.id,
    email: user.email,
    package: "credits",
    poses: [],
    credits_qty: env().POSE_PACK_SIZE,
    amount_cents: testPrice ?? env().PRICE_POSE_PACK_CENTS,
    payment_provider: payments().name,
  });
  return id;
}

/** Dono do pedido ou admin. */
export function canView(order: Order, user: SessionUser | null) {
  return !!user && (order.user_id === user.id || user.is_admin);
}

/**
 * Recebe o formData do Payment Brick e cria o pagamento. Cartão aprovado já libera;
 * Pix fica pendente até o webhook.
 */
export async function payOrder(order: Order, brickPayload: unknown) {
  if (order.status !== "pending") throw new PaymentInputError("Este pedido já foi pago.");
  const r = await payments().pay(order, brickPayload);
  await repo.setPaymentData(order.id, r.data);
  if (r.approved) await onPaymentApproved(order.id, r.paymentId);
  return r;
}

// ---------------- pagamento → geração ----------------

/** Chamado pelo webhook de pagamento. Idempotente: só o primeiro webhook aprovado libera o pedido. */
export async function onPaymentApproved(orderId: string, paymentId: string) {
  const won = await repo.markPaid(orderId, paymentId);
  if (!won) {
    // Segundo pagamento aprovado para o mesmo pedido (ex: dois Pix gerados): estorna o duplicado.
    const o = await repo.getOrder(orderId);
    if (o && o.payment_id && o.payment_id !== paymentId && !paymentId.startsWith("grant_")) {
      try {
        await payments().refund(paymentId, `${orderId}-dup-${paymentId}`);
        await alertOps(`Pagamento duplicado ${paymentId} do pedido ${orderId} estornado automaticamente.`);
      } catch (err) {
        await alertOps(`Pagamento duplicado ${paymentId} do pedido ${orderId}: FALHA no estorno (${String(err).slice(0, 200)})`);
      }
    }
    return { dispatched: false };
  }
  const order = await repo.getOrder(orderId);
  if (order?.kind === "credits") {
    await repo.completeCreditsOrder(orderId);
    return { dispatched: false };
  }
  await dispatch(orderId, ["paid"]);
  return { dispatched: true };
}

function characterHooks(orderId: string, attempt: number): JobHooks {
  return {
    async isCurrent() {
      const o = await repo.getOrder(orderId);
      return !!o && o.attempt === attempt && o.status === "processing";
    },
    progress: (stage: Stage, progress: number, message?: string) =>
      repo.updateProgress(orderId, attempt, { stage, progress, message: message ?? null }),
    async completed(outputs, timings) {
      if (await repo.markCompleted(orderId, attempt, outputs)) {
        console.info(`[pedido ${orderId}] concluído`, timings);
        const order = await repo.getOrder(orderId);
        // nova geração grátis não manda e-mail de novo
        if (order && order.regen_used === 0) await emailOrderCompleted(order);
      }
    },
    async failed(reason, error) {
      if (await repo.markFailed(orderId, attempt, reason, error)) await handleFailure((await repo.getOrder(orderId))!);
    },
  };
}

/** Reserva uma tentativa e inicia a geração. Em erro volta para 'paid' (a varredura tenta de novo). */
export async function dispatch(orderId: string, from: OrderStatus[], opts: { regen?: boolean } = {}) {
  const order = await repo.beginAttempt(orderId, from, opts);
  if (!order) return null;
  try {
    const callId = startCharacterJob(order, characterHooks(order.id, order.attempt));
    await repo.markDispatched(order.id, order.attempt, callId);
  } catch (err) {
    console.error(`[pedido ${orderId}] falha ao iniciar a geração`, err);
    await repo.revertDispatch(order.id, order.attempt, String(err));
    await alertOps(`Falha ao iniciar a geração do pedido ${orderId}: ${String(err).slice(0, 300)}`);
  }
  return order;
}

/** Falha interna: tenta mais uma vez sozinho. Falha definitiva: estorna, avisa o cliente e alerta você. */
async function handleFailure(order: Order) {
  const autoRetriesUsed = order.attempt - 1 - order.regen_used;
  if (order.failure_reason === "internal" && autoRetriesUsed < AUTO_RETRIES) {
    await alertOps(`Pedido ${order.id} falhou (tentativa ${order.attempt}); tentando de novo. Erro: ${order.error_log?.slice(0, 300)}`);
    await dispatch(order.id, ["failed"]);
    return;
  }
  // Nova geração que falhou: o cliente já tem o resultado anterior, que volta a valer (sem estorno).
  if (order.result_attempt) {
    await repo.restoreCompleted(order.id);
    await alertOps(`Nova geração do pedido ${order.id} falhou; resultado anterior mantido. Erro: ${order.error_log?.slice(0, 300)}`);
    return;
  }
  let refunded = false;
  if (order.payment_id && !order.granted_by) {
    try {
      await payments().refund(order.payment_id, order.id);
      await repo.markRefunded(order.id);
      refunded = true;
    } catch (err) {
      console.error(`[pedido ${order.id}] falha no estorno`, err);
    }
  }
  await alertOps(
    `Pedido ${order.id} FALHOU definitivamente (motivo: ${order.failure_reason}). ` +
      `${refunded ? "Estornado." : "SEM estorno automático: verificar."} Erro: ${order.error_log?.slice(0, 300)}`,
  );
  await emailOrderFailed(order, refunded, order.failure_reason ?? "internal");
}

// ---------------- nova geração grátis ----------------

export async function regenerate(orderId: string) {
  const order = await repo.getOrder(orderId);
  if (!order || order.kind !== "character") throw new UserError("Pedido não encontrado.");
  if (order.status !== "completed") throw new UserError("Só é possível gerar de novo um pedido concluído.");
  if (order.regen_used >= FREE_REGENERATIONS) throw new UserError("A nova geração grátis já foi usada neste pedido.");
  if (!order.input_key || order.input_deleted_at) throw new UserError("A foto original já foi apagada (prazo de privacidade).");
  const started = await dispatch(orderId, ["completed"], { regen: true });
  if (!started) throw new UserError("O pedido já está sendo processado.");
}

// ---------------- poses personalizadas ----------------

/** Serializa o "confere saldo + registra pedido" por personagem (o app roda em uma instância só). */
const locks = ((globalThis as unknown as { __retroLocks?: Map<string, Promise<unknown>> }).__retroLocks ??= new Map());
function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  const cleanup = () => {
    if (locks.get(key) === next) locks.delete(key);
  };
  // trata os dois desfechos aqui; o erro continua chegando a quem chamou por `next`
  next.then(cleanup, cleanup);
  return next;
}

export type ImageInput = {
  prompt: string;
  background?: string;
  look?: Look;
  outfitText?: string;
  aspect?: Aspect;
  /** Outro personagem do mesmo cliente para aparecer junto (gasta o crédito deste pedido). */
  partnerOrderId?: string;
};

/** Personagem do cliente que pode entrar numa imagem de outro: pago, pronto e com a ficha guardada. */
function usableCharacter(o: Order | null | undefined, userId: string): o is Order & { result_attempt: number } {
  return !!o && o.kind === "character" && o.user_id === userId && !!o.result_attempt && !!o.outputs?.sheet;
}

const tidyText = (t: string | undefined) => (t ?? "").replace(/\s+/g, " ").trim();

/**
 * Uma imagem do pacote: pose, fundo e roupa escolhidos pelo cliente. Gasta 1 crédito; se a geração falhar,
 * o crédito volta. Os textos passam pela moderação e a roupa digitada é conferida por um modelo pequeno.
 */
export async function requestCustomPose(order: Order, user: SessionUser, input: ImageInput) {
  if (order.kind !== "character" || order.user_id !== user.id) throw new ForbiddenError("Só o dono do personagem pode gerar imagens.");
  if (!order.result_attempt || !order.outputs?.sheet) throw new UserError("O personagem ainda não ficou pronto.");
  if (order.status === "processing") throw new UserError("Espere a nova geração do personagem terminar.");
  const prompt = tidyText(input.prompt);
  const background = tidyText(input.background);
  const look: Look = input.look ?? "current";
  const aspect: Aspect = input.aspect ?? "portrait";
  const outfitText = look === "custom" ? tidyText(input.outfitText) : null;
  if (prompt.length < 3) throw new UserError("Descreva a pose.");
  if (prompt.length > CUSTOM_POSE_MAX_CHARS) throw new UserError(`Use no máximo ${CUSTOM_POSE_MAX_CHARS} caracteres na pose.`);
  if (background.length > BACKGROUND_MAX_CHARS) throw new UserError(`Use no máximo ${BACKGROUND_MAX_CHARS} caracteres no fundo.`);
  if (outfitText !== null) {
    if (outfitText.length < 3) throw new UserError("Descreva a roupa ou escolha uma das opções.");
    if (outfitText.length > OUTFIT_TEXT_MAX_CHARS) throw new UserError(`Use no máximo ${OUTFIT_TEXT_MAX_CHARS} caracteres na roupa.`);
  }
  let partner: { orderId: string; sheetAttempt: number } | null = null;
  if (input.partnerOrderId) {
    const p = input.partnerOrderId === order.id ? null : await repo.getOrder(input.partnerOrderId);
    if (!usableCharacter(p, user.id)) throw new UserError("Esse personagem não pode entrar na imagem.");
    partner = { orderId: p.id, sheetAttempt: p.result_attempt };
  }
  const all = [prompt, background, outfitText].filter(Boolean).join("\n");
  const [flagged, outfitOk] = await Promise.all([isTextFlagged(all), outfitText ? isOutfitText(outfitText) : true]);
  if (flagged) throw new UserError("Essa descrição não passou no nosso filtro de conteúdo. Tente outra.");
  if (!outfitOk) throw new UserError("O campo de roupa deve descrever só a roupa (ex.: jaqueta jeans e tênis branco).");

  const id = await withLock(order.id, async () => {
    const reqs = await repo.listPoseRequests(order.id);
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
    // pose barrada pela moderação devolve o crédito, mas custa para nós: limita as tentativas
    if (reqs.filter((r) => r.failure_reason === "moderation" && r.created_at >= dayAgo).length >= 5) {
      throw new UserError("Muitas descrições barradas pelo filtro de conteúdo hoje. Tente de novo amanhã.");
    }
    const pending = reqs.filter((r) => r.status === "processing").length;
    if (pending >= MAX_PARALLEL_CUSTOM) throw new UserError(`Espere as imagens em andamento terminarem (máximo de ${MAX_PARALLEL_CUSTOM} por vez).`);
    if ((await repo.creditBalance(order.id)) < 1) throw new UserError("Você não tem mais imagens disponíveis. Compre mais imagens.");
    const reqId = crypto.randomUUID();
    await repo.createPoseRequest({
      id: reqId,
      order_id: order.id,
      user_id: user.id,
      prompt,
      aspect,
      background,
      look,
      outfit_text: outfitText,
      partner_order_id: partner?.orderId ?? null,
      partner_sheet_attempt: partner?.sheetAttempt ?? null,
      sheet_attempt: order.result_attempt!,
      worker_id: WORKER_ID,
    });
    return reqId;
  });

  startCustomPose(
    { orderId: order.id, requestId: id, sheetAttempt: order.result_attempt, prompt, background, look, outfitText, aspect, partner },
    {
      async completed() {
        await repo.completePoseRequest(id);
      },
      async failed(reason, error) {
        if (await repo.failPoseRequest(id, reason, error)) {
          if (reason === "internal") await alertOps(`Pose personalizada ${id} (pedido ${order.id}) falhou: ${error.slice(0, 300)}`);
        }
      },
    },
  );
  return id;
}

// ---------------- visão pública do pedido ----------------

type ImageLink = { url: string; download_url: string };

export type PublicOrder = {
  id: string;
  kind: OrderKind;
  parent_id: string | null;
  status: Order["status"];
  package: Order["package"];
  outfit: Outfit | null;
  poses: Pose[];
  credits_qty: number;
  amount_cents: number;
  email_masked: string;
  payment: Order["payment_data"];
  progress: number;
  stage: Stage | null;
  stage_message: string | null;
  failure_reason: string | null;
  can_regenerate: boolean;
  is_regenerating: boolean;
  results: { sheet: ImageLink; poses: (ImageLink & { pose: Pose })[] } | null;
  custom_poses: {
    id: string;
    prompt: string;
    aspect: Aspect;
    background: string | null;
    look: Look;
    outfit_text: string | null;
    partner_order_id: string | null;
    status: repo.PoseRequest["status"];
    failure_reason: string | null;
    image: ImageLink | null;
    /** Só o personagem, com fundo transparente (imagens feitas antes da montagem não têm). */
    cutout: ImageLink | null;
    created_at: string;
  }[];
  credits_balance: number;
  /** Outros personagens do cliente que podem aparecer junto numa imagem deste (só para o dono). */
  partners: { id: string; sheet_url: string }[];
  pose_pack: { size: number; price_cents: number };
  mock_payment: boolean;
  free_grant: boolean;
  is_owner: boolean;
  created_at: string;
  completed_at: string | null;
};

function maskEmail(e: string) {
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d}`;
}

/** O que o navegador pode ver: sem logs internos e com URLs assinadas de curta duração. */
export async function toPublic(order: Order, viewer?: SessionUser | null, opts: { details?: boolean } = { details: true }): Promise<PublicOrder> {
  const st = await storage();
  const ttl = 6 * 60 * 60;
  const link = async (key: string, downloadName: string): Promise<ImageLink> => ({
    url: await st.presignGet(key, ttl),
    download_url: await st.presignGet(key, ttl, { downloadName }),
  });

  let results: PublicOrder["results"] = null;
  // Durante uma nova geração os arquivos anteriores continuam visíveis.
  const shown = order.result_attempt ?? 0;
  if (order.kind === "character" && order.outputs?.sheet && shown > 0) {
    results = {
      sheet: await link(keys.sheet(order.id, shown), "personagem.png"),
      poses: await Promise.all(
        order.outputs.poses.map(async (pose) => ({ pose, ...(await link(keys.pose(order.id, shown, pose), `pose-${pose}.png`)) })),
      ),
    };
  }

  let custom: PublicOrder["custom_poses"] = [];
  let balance = 0;
  if (order.kind === "character" && opts.details) {
    const reqs = await repo.listPoseRequests(order.id);
    custom = await Promise.all(
      reqs.map(async (r) => ({
        id: r.id,
        prompt: r.prompt,
        aspect: r.aspect ?? "portrait",
        background: r.background,
        look: r.look ?? "current",
        outfit_text: r.outfit_text,
        partner_order_id: r.partner_order_id ?? null,
        status: r.status,
        failure_reason: r.failure_reason,
        image: r.status === "completed" ? await link(keys.custom(order.id, r.id), `imagem-${r.id.slice(0, 8)}.png`) : null,
        cutout:
          r.status === "completed" && r.background !== null
            ? await link(keys.customCutout(order.id, r.id), `personagem-${r.id.slice(0, 8)}.png`)
            : null,
        created_at: r.created_at,
      })),
    );
    balance = await repo.creditBalance(order.id);
  }

  let partners: PublicOrder["partners"] = [];
  if (order.kind === "character" && opts.details && viewer?.id === order.user_id) {
    const mine = (await repo.listByUser(order.user_id)).filter((o) => o.id !== order.id && usableCharacter(o, order.user_id));
    partners = await Promise.all(
      mine.map(async (o) => ({ id: o.id, sheet_url: await st.presignGet(keys.sheet(o.id, o.result_attempt!), ttl) })),
    );
  }

  return {
    id: order.id,
    kind: order.kind,
    parent_id: order.parent_id,
    status: order.status,
    package: order.package,
    outfit: order.outfit,
    poses: order.poses,
    credits_qty: order.credits_qty,
    amount_cents: order.amount_cents,
    email_masked: maskEmail(order.email),
    payment: order.status === "pending" ? order.payment_data : null,
    progress: order.progress,
    stage: order.stage,
    stage_message: order.stage_message,
    failure_reason: order.failure_reason,
    can_regenerate:
      order.kind === "character" &&
      order.status === "completed" &&
      order.regen_used < FREE_REGENERATIONS &&
      !!order.input_key &&
      !order.input_deleted_at,
    is_regenerating: order.status === "processing" && order.regen_used > 0,
    results,
    custom_poses: custom,
    credits_balance: balance,
    partners,
    pose_pack: {
      size: env().POSE_PACK_SIZE,
      // só exibição: o preço cobrado é recalculado em createCreditsOrder
      price_cents: viewer?.is_admin ? adminPrices().pose_pack : env().PRICE_POSE_PACK_CENTS,
    },
    mock_payment: order.payment_provider === "mock",
    free_grant: !!order.granted_by,
    is_owner: viewer?.id === order.user_id,
    created_at: order.created_at,
    completed_at: order.completed_at,
  };
}

// ---------------- jobs de fundo ----------------

/** Reenvia pedidos pagos que não começaram, encerra os travados e devolve créditos de poses travadas. */
export async function sweep() {
  const now = Date.now();
  const retryBefore = new Date(now - 60_000).toISOString();
  for (const o of await repo.listOrders(`status = 'paid' and updated_at < ?`, [retryBefore])) {
    if (o.kind === "credits") {
      await repo.completeCreditsOrder(o.id);
      continue;
    }
    console.info(`[varredura] reiniciando pedido ${o.id}`);
    await dispatch(o.id, ["paid"]);
  }

  // Travado: sem notícias há muito tempo, ou iniciado por um processo que já não existe (servidor reiniciou).
  const stuckBefore = new Date(now - STUCK_AFTER_MS).toISOString();
  for (const o of await repo.listOrders(`status = 'processing'`, [], 200)) {
    const orphan = !!o.pipeline_call_id && !o.pipeline_call_id.includes(`-${WORKER_ID}-`);
    if (!orphan && o.updated_at >= stuckBefore) continue;
    const why = orphan ? "o servidor reiniciou durante a geração" : "sem resposta da geração (timeout)";
    if (await repo.markFailed(o.id, o.attempt, "internal", why)) {
      await handleFailure((await repo.getOrder(o.id))!);
    }
  }

  for (const r of await repo.listStalePoseRequests(stuckBefore, WORKER_ID)) {
    await repo.failPoseRequest(r.id, "internal", "geração interrompida (servidor reiniciou ou timeout)");
  }
}

/** LGPD: apaga as fotos originais após INPUT_RETENTION_DAYS e de pedidos nunca pagos após 24h. */
export async function purgeInputs() {
  const e = env();
  const now = Date.now();
  const oldBefore = new Date(now - e.INPUT_RETENTION_DAYS * 86_400_000).toISOString();
  const unpaidBefore = new Date(now - 86_400_000).toISOString();
  const candidates = await repo.listOrders(
    `kind = 'character' and input_deleted_at is null and status <> 'processing' and (created_at < ? or (status = 'pending' and created_at < ?))`,
    [oldBefore, unpaidBefore],
    500,
  );
  const st = await storage();
  for (const o of candidates) {
    await st.deletePrefix(keys.inputPrefix(o.id));
    await repo.markInputDeleted(o.id);
  }
  if (candidates.length) console.info(`[lgpd] ${candidates.length} foto(s) original(is) apagada(s)`);
  return candidates.length;
}

import "server-only";
import crypto from "node:crypto";
import { env } from "@/lib/env";
import {
  BACKGROUND_MAX_CHARS,
  CUSTOM_POSE_MAX_CHARS,
  ORDER_NAME_MAX_CHARS,
  REGEN_NOTE_MAX_CHARS,
  OUTFIT_TEXT_MAX_CHARS,
  MEMBER_PACKAGE_PRICE_CENTS,
  IMAGES_PER_PACKAGE,
  PACKAGE_INFO,
  PACKAGE_PRICE_CENTS,
  ANIMATIONS_PER_PACK,
  ANIMATION_PACK_PRICE_CENTS,
  EXTRA_ANIMATIONS,
  MODEL_PRICE_CENTS,
  type Animation,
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
import {
  WORKER_ID,
  sheetCutoutState,
  startCharacterJob,
  startCustomPose,
  startSheetCutout,
  type JobHooks,
} from "@/lib/pipeline";
import { isOutfitText, isTextFlagged } from "@/lib/generator";
import {
  freeAnimations,
  model3dEnabled,
  parseSource,
  startAnimationsJob,
  startModelJob,
} from "@/lib/model3d";
import { keys, storage } from "@/lib/storage";
import {
  alertOps,
  emailOrderCompleted,
  emailOrderFailed,
  notifyMoney,
} from "@/lib/notify";
import {
  confirmAdminRealtime,
  isMemberNow,
  isOwner,
  type SessionUser,
} from "@/lib/auth";

/** Uma nova geração grátis por pedido concluído (reduz pedidos de reembolso). */
export const FREE_REGENERATIONS = 1;
/** Tentativas automáticas extras após falha interna. */
const AUTO_RETRIES = 1;
/** Geração sem notícias por este tempo é considerada travada (uma geração normal leva ~2 min). */
const STUCK_AFTER_MS = 10 * 60_000;
/** Poses personalizadas sendo geradas ao mesmo tempo por personagem. */
const MAX_PARALLEL_CUSTOM = 3;

export const ACCEPTED_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Confere a assinatura real do arquivo (não confia só no Content-Type enviado pelo navegador). */
export function sniffImage(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (
    buf
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "png";
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  )
    return "webp";
  return null;
}

export class ForbiddenError extends Error {}
/** Erro que o cliente pode ler (vira 409/422 na API). */
export class UserError extends Error {}

async function checkPendingLimit(user: SessionUser) {
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  if (
    (await repo.countPendingSince(user.id, hourAgo)) >=
    env().MAX_PENDING_ORDERS_PER_HOUR
  ) {
    throw new ForbiddenError(
      "Muitos pedidos aguardando pagamento. Pague ou aguarde um pouco antes de criar outro.",
    );
  }
}

/**
 * Quanto este usuário paga pelo pacote ou por +3 imagens (é o mesmo valor). Membro oficial (Perturbado Oficial
 * ou admin) paga o preço de membro, confirmado em tempo real no SSO.
 */
async function chargeFor(user: SessionUser) {
  if (await isMemberNow(user)) return MEMBER_PACKAGE_PRICE_CENTS;
  return PACKAGE_PRICE_CENTS;
}

/**
 * Cria o pedido do personagem. Cliente comum: gera a cobrança e aguarda o pagamento.
 * Membro oficial (Perturbado Oficial ou admin) paga o preço de membro. Só o dono (ADMIN_OWNER) pode pedir `free`: a autorização é
 * refeita aqui no servidor (JWT + introspect em tempo real + teto diário) e o pedido vai direto para a
 * geração, sem cobrança.
 */
/** Nome do personagem: espaços normalizados, sem caracteres de controle; vazio = sem nome. */
export function cleanOrderName(raw: string | null | undefined) {
  const name = (raw ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (name.length > ORDER_NAME_MAX_CHARS)
    throw new UserError(
      `Use no máximo ${ORDER_NAME_MAX_CHARS} caracteres no nome.`,
    );
  return name || null;
}

/**
 * Apaga um pedido que o cliente abriu e não pagou (some de "Meus pedidos"). Não apaga de verdade: se um Pix
 * gerado antes for pago mesmo assim, o pagamento traz o pedido de volta e a geração começa (ver markPaid).
 */
export async function deletePendingOrder(order: Order, user: SessionUser) {
  if (order.user_id !== user.id)
    throw new ForbiddenError("Só o dono do pedido pode apagá-lo.");
  if (order.status !== "pending")
    throw new UserError("Só dá para apagar pedidos que ainda não foram pagos.");
  if (!(await repo.hidePendingOrder(order.id)))
    throw new UserError("Este pedido já foi pago ou apagado.");
}

/**
 * A versão `attempt` da ficha já tem o personagem em PNG? Fichas novas já nascem com ele (outputs.sheetCutout);
 * nas antigas, ele existe se o cliente pediu (sheet_cutout_attempt).
 */
function hasSheetPng(order: Order, attempt: number) {
  return (
    (order.result_attempt === attempt && !!order.outputs?.sheetCutout) ||
    order.sheet_cutout_attempt === attempt
  );
}

/**
 * O personagem da ficha (T-pose) sem o cenário, em PNG. Gerado na primeira vez que o dono pede (1 geração,
 * sem custo para o cliente) e guardado; uma nova geração do personagem pede um PNG novo.
 */
export async function requestSheetCutout(order: Order, user: SessionUser) {
  if (order.kind !== "character" || order.user_id !== user.id)
    throw new ForbiddenError("Só o dono do personagem pode fazer isso.");
  if (order.status === "refunded")
    throw new UserError("Este pedido foi reembolsado.");
  const attempt = order.result_attempt;
  if (!attempt || !order.outputs?.sheet)
    throw new UserError("O personagem ainda não ficou pronto.");
  if (order.status === "processing")
    throw new UserError("Espere a nova geração do personagem terminar.");
  if (hasSheetPng(order, attempt)) return "ready" as const;
  startSheetCutout(order.id, attempt, () =>
    repo.setSheetCutoutAttempt(order.id, attempt),
  );
  return "processing" as const;
}

/** Dá (ou tira) o nome de um personagem. Só o dono do pedido. */
export async function renameOrder(
  order: Order,
  user: SessionUser,
  raw: string | null,
) {
  if (order.user_id !== user.id)
    throw new ForbiddenError("Só o dono do pedido pode mudar o nome.");
  if (order.kind !== "character")
    throw new UserError("Só o personagem tem nome.");
  await repo.setOrderName(order.id, cleanOrderName(raw));
}

export async function createOrder(input: {
  user: SessionUser;
  name?: string | null;
  package: PackageId;
  outfit: Outfit;
  free: boolean;
  image: Buffer;
  imageExt: string;
}) {
  const { user } = input;
  if (input.free) {
    if (!isOwner(user) || !(await confirmAdminRealtime(user.id))) {
      throw new ForbiddenError(
        "Apenas o dono do projeto pode gerar sem pagamento.",
      );
    }
    const since = new Date(Date.now() - 86_400_000).toISOString();
    if (
      (await repo.countGrantsSince(user.id, since)) >=
      env().ADMIN_FREE_DAILY_LIMIT
    ) {
      throw new ForbiddenError(
        `Limite de ${env().ADMIN_FREE_DAILY_LIMIT} gerações grátis em 24h atingido.`,
      );
    }
  } else {
    await checkPendingLimit(user);
  }
  const amount = input.free ? 0 : await chargeFor(user);

  const info = PACKAGE_INFO[input.package];
  const id = crypto.randomUUID();
  const inputKey = keys.input(id, input.imageExt);
  const st = await storage();
  await st.put(
    inputKey,
    input.image,
    `image/${input.imageExt === "jpg" ? "jpeg" : input.imageExt}`,
  );
  await repo.createOrder({
    id,
    kind: "character",
    user_id: user.id,
    email: user.email,
    name: cleanOrderName(input.name),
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
    await alertOps(
      `Admin ${user.email} (${user.id}) gerou o pedido ${id} sem pagamento (${input.package}).`,
    );
    await dispatch(id, ["paid"]);
    return id;
  }
  if (amount === MEMBER_PACKAGE_PRICE_CENTS)
    await alertOps(
      `${user.is_admin ? "Admin" : "Perturbado Oficial"} ${user.email} (${user.id}) criou o pedido ${id} com preço de membro (${amount} centavos).`,
    );
  return id;
}

/** Compra de um pacote de poses extras para um personagem pronto. Gera um pedido próprio, pago à parte. */
export async function createCreditsOrder(user: SessionUser, parent: Order) {
  if (parent.kind !== "character" || parent.user_id !== user.id)
    throw new ForbiddenError("Só o dono do personagem pode comprar poses.");
  if (parent.status === "refunded")
    throw new UserError("Este pedido foi reembolsado.");
  if (!parent.result_attempt)
    throw new UserError("O personagem ainda não ficou pronto.");
  // o dono do projeto (ADMIN_OWNER) libera mais imagens sem pagar, com as mesmas travas do pedido grátis
  const free = isOwner(user) && (await confirmAdminRealtime(user.id));
  if (free) {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    if (
      (await repo.countGrantsSince(user.id, since)) >=
      env().ADMIN_FREE_DAILY_LIMIT
    ) {
      throw new ForbiddenError(
        `Limite de ${env().ADMIN_FREE_DAILY_LIMIT} gerações grátis em 24h atingido.`,
      );
    }
  } else {
    await checkPendingLimit(user);
  }
  const amount = free ? 0 : await chargeFor(user);
  const id = crypto.randomUUID();
  await repo.createOrder({
    id,
    kind: "credits",
    parent_id: parent.id,
    user_id: user.id,
    email: user.email,
    granted_by: free ? user.id : null,
    package: "credits",
    poses: [],
    credits_qty: IMAGES_PER_PACKAGE,
    amount_cents: amount,
    payment_provider: free ? "admin_grant" : payments().name,
  });
  if (free) {
    await repo.markPaid(id, `grant_${id}`);
    await repo.completeCreditsOrder(id);
    await alertOps(
      `Dono ${user.email} (${user.id}) liberou +${IMAGES_PER_PACKAGE} imagens sem pagamento no pedido ${parent.id}.`,
    );
  }
  return { id, free };
}

// ---------------- personagem 3D e animações extras ----------------

/** Cobrança de uma compra ligada a um pedido (personagem 3D, animações): o dono gera sem pagar, com o limite diário. */
async function chargeChild(user: SessionUser) {
  const free = isOwner(user) && (await confirmAdminRealtime(user.id));
  if (free) {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    if ((await repo.countGrantsSince(user.id, since)) >= env().ADMIN_FREE_DAILY_LIMIT) {
      throw new ForbiddenError(`Limite de ${env().ADMIN_FREE_DAILY_LIMIT} gerações grátis em 24h atingido.`);
    }
  } else {
    await checkPendingLimit(user);
  }
  return free;
}

/**
 * Imagens que não viram 3D: a dois (dois personagens) ou com o personagem feito junto do cenário (sem o
 * personagem separado, a roupa pode estar escondida pelo cenário).
 */
export function can3d(pose: Pick<repo.PoseRequest, "partner_order_id" | "separate">) {
  return !pose.partner_order_id && pose.separate !== 0;
}
const NO_3D_REASON = "Só imagens com o personagem sozinho e separado do cenário podem virar 3D.";

/**
 * "Transformar em 3D": compra o personagem 3D feito a partir de uma imagem do personagem (`source` = "sheet" para
 * a ficha atual, ou o id de uma imagem criada). Se essa imagem já tem um personagem 3D (ou uma compra em aberto),
 * devolve o mesmo pedido em vez de cobrar de novo.
 */
export async function createModelOrder(user: SessionUser, parent: Order, rawSource: unknown) {
  if (parent.kind !== "character" || parent.user_id !== user.id)
    throw new ForbiddenError("Só o dono do personagem pode fazer isso.");
  if (parent.status === "refunded") throw new UserError("Este pedido foi reembolsado.");
  if (!model3dEnabled()) throw new UserError("O personagem 3D está indisponível no momento.");
  if (!parent.result_attempt || !parent.outputs?.sheet) throw new UserError("O personagem ainda não ficou pronto.");
  let source: string;
  if (rawSource === "sheet") source = `sheet:${parent.result_attempt}`;
  else {
    const pose = typeof rawSource === "string" ? await repo.getPoseRequest(rawSource).catch(() => null) : null;
    if (!pose || pose.order_id !== parent.id || pose.status !== "completed")
      throw new UserError("Escolha uma imagem pronta deste personagem.");
    if (!can3d(pose)) throw new UserError(NO_3D_REASON);
    source = `pose:${pose.id}`;
  }
  const existing = (await repo.listChildren(parent.id, "model")).find(
    (m) => m.model_source === source && m.status !== "refunded" && m.status !== "failed",
  );
  if (existing) return { id: existing.id, free: false, existing: true };

  const free = await chargeChild(user);
  const id = crypto.randomUUID();
  await repo.createOrder({
    id,
    kind: "model",
    parent_id: parent.id,
    user_id: user.id,
    email: user.email,
    name: parent.name ?? null,
    granted_by: free ? user.id : null,
    package: "model",
    poses: [],
    model_source: source,
    amount_cents: free ? 0 : MODEL_PRICE_CENTS,
    payment_provider: free ? "admin_grant" : payments().name,
  });
  if (free) {
    await repo.markPaid(id, `grant_${id}`);
    await alertOps(`Dono ${user.email} (${user.id}) gerou um personagem 3D sem pagamento (pedido ${parent.id}).`);
    await dispatchJob("model", id);
  }
  return { id, free, existing: false };
}

/** Compra de animações extras de um personagem 3D pronto (geradas no Tripo sob medida). */
export async function createAnimationsOrder(user: SessionUser, model: Order, chosen: unknown) {
  if (model.kind !== "model" || model.user_id !== user.id)
    throw new ForbiddenError("Só o dono do personagem pode comprar animações.");
  if (model.status !== "completed") throw new UserError("Espere o personagem 3D ficar pronto.");
  const list = Array.isArray(chosen) ? [...new Set(chosen.map(String))] : [];
  if (list.length !== ANIMATIONS_PER_PACK || !list.every((a) => (EXTRA_ANIMATIONS as string[]).includes(a)))
    throw new UserError(`Escolha ${ANIMATIONS_PER_PACK} animações diferentes da lista.`);
  const free = await chargeChild(user);
  const id = crypto.randomUUID();
  await repo.createOrder({
    id,
    kind: "animations",
    parent_id: model.id,
    user_id: user.id,
    email: user.email,
    granted_by: free ? user.id : null,
    package: "animations",
    poses: [],
    animations: list as Animation[],
    amount_cents: free ? 0 : ANIMATION_PACK_PRICE_CENTS,
    payment_provider: free ? "admin_grant" : payments().name,
  });
  if (free) {
    await repo.markPaid(id, `grant_${id}`);
    await alertOps(`Dono ${user.email} (${user.id}) liberou animações (${list.join(", ")}) sem pagamento (personagem 3D ${model.id}).`);
    await dispatchJob("animations", id);
  }
  return { id, free };
}

/** Tentativas automáticas antes de estornar. */
const JOB_TRIES = 2;
const JOB_NAME = { model: "Personagem 3D", animations: "Animações" } as const;

/** Reserva e inicia a geração de uma compra paga (personagem 3D ou animações). */
async function dispatchJob(kind: "model" | "animations", id: string) {
  if (!(await repo.beginJob(kind, id, `${kind}-${WORKER_ID}-${id}`))) return;
  const order = (await repo.getOrder(id))!;
  const start = kind === "model" ? startModelJob : startAnimationsJob;
  start(order, {
    stage: (message) => repo.setJobStage(id, message),
    async completed(rigTask) {
      if (await repo.completeJob(kind, id, rigTask)) console.info(`[3d] ${JOB_NAME[kind]} ${id} pronto`);
    },
    async failed(error) {
      const reason = error.includes("moderation") || error.includes("safety system") ? "moderation" : "internal";
      if (await repo.failJob(kind, id, reason, error)) await handleJobFailure(kind, (await repo.getOrder(id))!);
    },
  });
}

/** Falhou: tenta mais uma vez (menos se foi barrado pelo filtro); falhou de novo, estorna e avisa. */
async function handleJobFailure(kind: "model" | "animations", order: Order) {
  if (order.failure_reason !== "moderation" && order.attempt < JOB_TRIES && (await repo.retryJob(kind, order.id))) {
    await alertOps(`${JOB_NAME[kind]} ${order.id} falhou; tentando de novo. Erro: ${order.error_log?.slice(0, 300)}`);
    await dispatchJob(kind, order.id);
    return;
  }
  let refunded = false;
  if (order.payment_id && !order.granted_by) {
    try {
      await payments().refund(order.payment_id, order.id);
      await repo.markRefunded(order.id);
      refunded = true;
      void notifyMoney("refund_failure", order);
    } catch (err) {
      console.error(`[${kind} ${order.id}] falha no estorno`, err);
    }
  }
  await alertOps(
    `${JOB_NAME[kind]} ${order.id} FALHOU. ${refunded ? "Estornado." : "SEM estorno automático: verificar."} Erro: ${order.error_log?.slice(0, 300)}`,
  );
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
  if (order.status !== "pending")
    throw new PaymentInputError("Este pedido já foi pago.");
  if (order.deleted_at)
    throw new PaymentInputError("Este pedido foi apagado. Crie um novo.");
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
    if (
      o &&
      o.payment_id &&
      o.payment_id !== paymentId &&
      !paymentId.startsWith("grant_")
    ) {
      try {
        await payments().refund(paymentId, `${orderId}-dup-${paymentId}`);
        void notifyMoney("refund_duplicate", o);
        await alertOps(
          `Pagamento duplicado ${paymentId} do pedido ${orderId} estornado automaticamente.`,
        );
      } catch (err) {
        await alertOps(
          `Pagamento duplicado ${paymentId} do pedido ${orderId}: FALHA no estorno (${String(err).slice(0, 200)})`,
        );
      }
    }
    return { dispatched: false };
  }
  const order = await repo.getOrder(orderId);
  // aviso de venda no Discord, sem atrasar a liberação do pedido
  if (order) void notifyMoney("sale", order);
  if (order?.kind === "credits") {
    await repo.completeCreditsOrder(orderId);
    return { dispatched: false };
  }
  if (order?.kind === "model" || order?.kind === "animations") {
    await dispatchJob(order.kind, orderId);
    return { dispatched: true };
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
      repo.updateProgress(orderId, attempt, {
        stage,
        progress,
        message: message ?? null,
      }),
    async completed(outputs, timings) {
      if (await repo.markCompleted(orderId, attempt, outputs)) {
        console.info(`[pedido ${orderId}] concluído`, timings);
        const order = await repo.getOrder(orderId);
        // nova geração grátis não manda e-mail de novo
        if (order && order.regen_used === 0) await emailOrderCompleted(order);
      }
    },
    async failed(reason, error) {
      if (await repo.markFailed(orderId, attempt, reason, error))
        await handleFailure((await repo.getOrder(orderId))!);
    },
  };
}

/** Reserva uma tentativa e inicia a geração. Em erro volta para 'paid' (a varredura tenta de novo). */
export async function dispatch(
  orderId: string,
  from: OrderStatus[],
  opts: { regen?: boolean } = {},
) {
  const order = await repo.beginAttempt(orderId, from, opts);
  if (!order) return null;
  try {
    const callId = startCharacterJob(
      order,
      characterHooks(order.id, order.attempt),
    );
    await repo.markDispatched(order.id, order.attempt, callId);
  } catch (err) {
    console.error(`[pedido ${orderId}] falha ao iniciar a geração`, err);
    await repo.revertDispatch(order.id, order.attempt, String(err));
    await alertOps(
      `Falha ao iniciar a geração do pedido ${orderId}: ${String(err).slice(0, 300)}`,
    );
  }
  return order;
}

/** Falha interna: tenta mais uma vez sozinho. Falha definitiva: estorna, avisa o cliente e alerta você. */
async function handleFailure(order: Order) {
  const autoRetriesUsed = order.attempt - 1 - order.regen_used;
  if (order.failure_reason === "internal" && autoRetriesUsed < AUTO_RETRIES) {
    await alertOps(
      `Pedido ${order.id} falhou (tentativa ${order.attempt}); tentando de novo. Erro: ${order.error_log?.slice(0, 300)}`,
    );
    await dispatch(order.id, ["failed"]);
    return;
  }
  // Nova geração que falhou: o cliente já tem o resultado anterior, que volta a valer (sem estorno).
  if (order.result_attempt) {
    await repo.restoreCompleted(order.id);
    await alertOps(
      `Nova geração do pedido ${order.id} falhou; resultado anterior mantido. Erro: ${order.error_log?.slice(0, 300)}`,
    );
    return;
  }
  let refunded = false;
  if (order.payment_id && !order.granted_by) {
    try {
      await payments().refund(order.payment_id, order.id);
      await repo.markRefunded(order.id);
      refunded = true;
      void notifyMoney("refund_failure", order);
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

export async function regenerate(orderId: string, rawNote?: string | null) {
  const order = await repo.getOrder(orderId);
  if (!order || order.kind !== "character")
    throw new UserError("Pedido não encontrado.");
  if (order.status !== "completed")
    throw new UserError("Só é possível gerar de novo um pedido concluído.");
  if (order.regen_used >= FREE_REGENERATIONS + (order.regen_bonus ?? 0))
    throw new UserError("A nova geração grátis já foi usada neste pedido.");
  if (!order.input_key || order.input_deleted_at)
    throw new UserError(
      "A foto original já foi apagada (prazo de privacidade).",
    );
  // o que o cliente quer de diferente (opcional): mesmo filtro de conteúdo das poses
  const note = tidyText(rawNote ?? "") || null;
  if (note && note.length > REGEN_NOTE_MAX_CHARS)
    throw new UserError(`Use no máximo ${REGEN_NOTE_MAX_CHARS} caracteres.`);
  if (note && (await isTextFlagged(note)))
    throw new UserError(
      "Esse pedido não passou no nosso filtro de conteúdo. Tente outro.",
    );
  await repo.setRegenNote(orderId, note);
  const started = await dispatch(orderId, ["completed"], { regen: true });
  if (!started) throw new UserError("O pedido já está sendo processado.");
}

// ---------------- poses personalizadas ----------------

/** Serializa o "confere saldo + registra pedido" por personagem (o app roda em uma instância só). */
const locks = ((
  globalThis as unknown as { __retroLocks?: Map<string, Promise<unknown>> }
).__retroLocks ??= new Map());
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
  /** false: personagem e cenário numa geração só (o cenário pode ficar na frente dele; sem PNG). Padrão: true. */
  separate?: boolean;
};

/** Personagem do cliente que pode entrar numa imagem de outro: pago, pronto e com a ficha guardada. */
function usableCharacter(
  o: Order | null | undefined,
  userId: string,
): o is Order & { result_attempt: number } {
  return (
    !!o &&
    o.kind === "character" &&
    o.user_id === userId &&
    !!o.result_attempt &&
    !!o.outputs?.sheet
  );
}

const tidyText = (t: string | undefined) =>
  (t ?? "").replace(/\s+/g, " ").trim();

/**
 * Uma imagem do pacote: pose, fundo e roupa escolhidos pelo cliente. Gasta 1 crédito; se a geração falhar,
 * o crédito volta. Os textos passam pela moderação e a roupa digitada é conferida por um modelo pequeno.
 */
export async function requestCustomPose(
  order: Order,
  user: SessionUser,
  input: ImageInput,
) {
  if (order.kind !== "character" || order.user_id !== user.id)
    throw new ForbiddenError("Só o dono do personagem pode gerar imagens.");
  if (order.status === "refunded")
    throw new UserError("Este pedido foi reembolsado.");
  if (!order.result_attempt || !order.outputs?.sheet)
    throw new UserError("O personagem ainda não ficou pronto.");
  if (order.status === "processing")
    throw new UserError("Espere a nova geração do personagem terminar.");
  const prompt = tidyText(input.prompt);
  const background = tidyText(input.background);
  const look: Look = input.look ?? "current";
  const aspect: Aspect = input.aspect ?? "portrait";
  const outfitText = look === "custom" ? tidyText(input.outfitText) : null;
  const separate = input.separate ?? true;
  if (prompt.length < 3) throw new UserError("Descreva a pose.");
  if (prompt.length > CUSTOM_POSE_MAX_CHARS)
    throw new UserError(
      `Use no máximo ${CUSTOM_POSE_MAX_CHARS} caracteres na pose.`,
    );
  if (background.length > BACKGROUND_MAX_CHARS)
    throw new UserError(
      `Use no máximo ${BACKGROUND_MAX_CHARS} caracteres no fundo.`,
    );
  if (outfitText !== null) {
    if (outfitText.length < 3)
      throw new UserError("Descreva a roupa ou escolha uma das opções.");
    if (outfitText.length > OUTFIT_TEXT_MAX_CHARS)
      throw new UserError(
        `Use no máximo ${OUTFIT_TEXT_MAX_CHARS} caracteres na roupa.`,
      );
  }
  let partner: { orderId: string; sheetAttempt: number } | null = null;
  let partnerName: string | null = null;
  if (input.partnerOrderId) {
    const p =
      input.partnerOrderId === order.id
        ? null
        : await repo.getOrder(input.partnerOrderId);
    if (!usableCharacter(p, user.id))
      throw new UserError("Esse personagem não pode entrar na imagem.");
    partner = { orderId: p.id, sheetAttempt: p.result_attempt };
    partnerName = p.name ?? null;
  }
  // nomes dos pedidos: na dupla, a pose pode chamar cada um pelo nome ("o Rafão à esquerda...")
  const names = partner
    ? { first: order.name ?? null, second: partnerName }
    : undefined;
  const all = [prompt, background, outfitText, names?.first, names?.second]
    .filter(Boolean)
    .join("\n");
  const [flagged, outfitOk] = await Promise.all([
    isTextFlagged(all),
    outfitText ? isOutfitText(outfitText) : true,
  ]);
  if (flagged)
    throw new UserError(
      "Essa descrição não passou no nosso filtro de conteúdo. Tente outra.",
    );
  if (!outfitOk)
    throw new UserError(
      "O campo de roupa deve descrever só a roupa (ex.: jaqueta jeans e tênis branco).",
    );

  const id = await withLock(order.id, async () => {
    // pode ter sido reembolsado enquanto os textos eram conferidos
    if ((await repo.getOrder(order.id))?.status === "refunded")
      throw new UserError("Este pedido foi reembolsado.");
    const reqs = await repo.listPoseRequests(order.id);
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
    // pose barrada pela moderação devolve o crédito, mas custa para nós: limita as tentativas
    if (
      reqs.filter(
        (r) => r.failure_reason === "moderation" && r.created_at >= dayAgo,
      ).length >= 5
    ) {
      throw new UserError(
        "Muitas descrições barradas pelo filtro de conteúdo hoje. Tente de novo amanhã.",
      );
    }
    const pending = reqs.filter((r) => r.status === "processing").length;
    if (pending >= MAX_PARALLEL_CUSTOM)
      throw new UserError(
        `Espere as imagens em andamento terminarem (máximo de ${MAX_PARALLEL_CUSTOM} por vez).`,
      );
    if ((await repo.creditBalance(order.id)) < 1)
      throw new UserError(
        "Você não tem mais imagens disponíveis. Compre mais imagens.",
      );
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
      separate,
      sheet_attempt: order.result_attempt!,
      worker_id: WORKER_ID,
    });
    return reqId;
  });

  startCustomPose(
    {
      orderId: order.id,
      requestId: id,
      sheetAttempt: order.result_attempt,
      prompt,
      background,
      look,
      outfitText,
      aspect,
      partner,
      names,
      separate,
    },
    {
      async completed() {
        await repo.completePoseRequest(id);
      },
      async failed(reason, error) {
        if (await repo.failPoseRequest(id, reason, error)) {
          if (reason === "internal")
            await alertOps(
              `Pose personalizada ${id} (pedido ${order.id}) falhou: ${error.slice(0, 300)}`,
            );
        }
      },
    },
  );
  return id;
}

// ---------------- visão pública do pedido ----------------

type ImageLink = { url: string; download_url: string };

export type PublicOrder = {
  name: string | null;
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
  results: {
    sheet: ImageLink;
    /** A ficha sem o cenário (PNG transparente), quando já foi gerada; e o andamento, quando foi pedida. */
    sheet_cutout: ImageLink | null;
    sheet_cutout_state: "processing" | "failed" | null;
    poses: (ImageLink & { pose: Pose })[];
  } | null;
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
    /** false: personagem e cenário gerados juntos (sem PNG do personagem). */
    separate: boolean;
    cutout: ImageLink | null;
    created_at: string;
  }[];
  credits_balance: number;
  /**
   * Personagem: os personagens 3D já comprados, por imagem de origem ("sheet" = a ficha, ou o id da imagem).
   * `model_price_cents` null = 3D indisponível.
   */
  models3d: { id: string; source: string; status: Order["status"] }[];
  model_price_cents: number | null;
  /**
   * Personagem 3D (pedido kind 'model'): a imagem de origem, a T-pose usada e, pronto, os GLBs
   * (`glb`: com esqueleto, como saiu do Tripo; `animated`: o mesmo com as animações grátis).
   */
  model: {
    source_image: ImageLink | null;
    tpose: ImageLink | null;
    glb: ImageLink | null;
    animated: ImageLink | null;
    free_animations: string[];
  } | null;
  /** Personagem 3D: compras de animações extras (só para o dono). */
  animation_purchases: {
    id: string;
    status: Order["status"];
    animations: { id: string; glb: ImageLink | null }[];
  }[];
  /** Compra de animações: as escolhidas (no pedido da compra). */
  animations: string[];
  animation_pack: { size: number; price_cents: number };
  /** Desistência: se o dono ainda pode pedir reembolso (regra em refundCheck). */
  refund: { eligible: boolean; reason: string | null };
  /** Outros personagens do cliente que podem aparecer junto numa imagem deste (só para o dono). */
  partners: { id: string; name: string | null; sheet_url: string }[];
  pose_pack: { size: number; price_cents: number };
  mock_payment: boolean;
  free_grant: boolean;
  is_owner: boolean;
  created_at: string;
  completed_at: string | null;
};

/** Nome dos arquivos baixados: o nome do personagem (sem acentos nem espaços) ou "personagem". */
function fileBase(order: Order) {
  const n = (order.name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return n || "personagem";
}

function maskEmail(e: string) {
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d}`;
}

/** O que o navegador pode ver: sem logs internos e com URLs assinadas de curta duração. */
export async function toPublic(
  order: Order,
  viewer?: SessionUser | null,
  opts: { details?: boolean } = { details: true },
): Promise<PublicOrder> {
  const st = await storage();
  const ttl = 6 * 60 * 60;
  const link = async (
    key: string,
    downloadName: string,
  ): Promise<ImageLink> => ({
    url: await st.presignGet(key, ttl),
    download_url: await st.presignGet(key, ttl, { downloadName }),
  });

  let results: PublicOrder["results"] = null;
  // Durante uma nova geração os arquivos anteriores continuam visíveis.
  const shown = order.result_attempt ?? 0;
  if (
    order.kind === "character" &&
    order.status !== "refunded" &&
    order.outputs?.sheet &&
    shown > 0
  ) {
    results = {
      sheet: await link(keys.sheet(order.id, shown), "personagem.png"),
      sheet_cutout: hasSheetPng(order, shown)
        ? await link(keys.sheetCutout(order.id, shown), "personagem-tpose.png")
        : null,
      sheet_cutout_state: hasSheetPng(order, shown)
        ? null
        : sheetCutoutState(order.id, shown),
      poses: await Promise.all(
        order.outputs.poses.map(async (pose) => ({
          pose,
          ...(await link(keys.pose(order.id, shown, pose), `pose-${pose}.png`)),
        })),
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
        image:
          r.status === "completed"
            ? await link(
                keys.custom(order.id, r.id),
                `imagem-${r.id.slice(0, 8)}.png`,
              )
            : null,
        separate: r.separate !== 0,
        cutout:
          r.status === "completed" && r.background !== null && r.separate !== 0
            ? await link(
                keys.customCutout(order.id, r.id),
                `personagem-${r.id.slice(0, 8)}.png`,
              )
            : null,
        created_at: r.created_at,
      })),
    );
    balance =
      order.status === "refunded" ? 0 : await repo.creditBalance(order.id);
  }

  // personagem: os personagens 3D comprados (para o botão de cada imagem virar "Ver em 3D")
  let models3d: PublicOrder["models3d"] = [];
  if (order.kind === "character" && opts.details && viewer?.id === order.user_id) {
    models3d = (await repo.listChildren(order.id, "model"))
      .filter((m) => m.status !== "refunded" && m.status !== "failed")
      .map((m) => {
        const src = parseSource(m.model_source);
        return { id: m.id, source: src?.type === "pose" ? src.id : "sheet", status: m.status };
      });
  }

  // personagem 3D: o visualizador lê os GLBs pelo próprio site (WebGL); o download vai direto para o armazenamento
  const glbLink = async (k: string, key: string, downloadName: string): Promise<ImageLink> => ({
    url: `/api/orders/${order.id}/model/file?k=${encodeURIComponent(k)}`,
    download_url: await st.presignGet(key, ttl, { downloadName }),
  });
  let model: PublicOrder["model"] = null;
  let purchases: PublicOrder["animation_purchases"] = [];
  if (order.kind === "model" && order.parent_id && order.status !== "refunded") {
    const src = parseSource(order.model_source);
    const ready = order.status === "completed";
    const base = fileBase(order);
    const tposeKey = keys.tpose(order.id);
    model = {
      source_image: !src
        ? null
        : src.type === "sheet"
          ? await link(keys.sheet(order.parent_id, src.attempt), "personagem.png")
          : await link(keys.custom(order.parent_id, src.id), "imagem.png"),
      tpose: ready || (await st.get(tposeKey)) ? await link(tposeKey, `${base}-tpose.png`) : null,
      glb: ready ? await glbLink("model", keys.model(order.id), `${base}-3d.glb`) : null,
      animated: ready ? await glbLink("animated", keys.modelAnimated(order.id), `${base}-3d-animado.glb`) : null,
      free_animations: freeAnimations(),
    };
    if (ready && opts.details && viewer?.id === order.user_id) {
      purchases = await Promise.all(
        (await repo.listChildren(order.id, "animations"))
          .filter((a) => a.status !== "pending")
          .map(async (a) => ({
            id: a.id,
            status: a.status,
            animations: await Promise.all(
              (a.animations ?? []).map(async (id) => ({
                id,
                glb:
                  a.status === "completed"
                    ? await glbLink(`${a.id}:${id}`, keys.animation(order.id, a.id, id), `${base}-${id}.glb`)
                    : null,
              })),
            ),
          })),
      );
    }
  }

  let refund: PublicOrder["refund"] = { eligible: false, reason: null };
  if (opts.details && viewer?.id === order.user_id) {
    const check = await refundCheck(order);
    refund = check.ok
      ? { eligible: true, reason: null }
      : { eligible: false, reason: check.reason };
  }

  let partners: PublicOrder["partners"] = [];
  if (
    order.kind === "character" &&
    opts.details &&
    viewer?.id === order.user_id
  ) {
    const mine = (await repo.listByUser(order.user_id)).filter(
      (o) => o.id !== order.id && usableCharacter(o, order.user_id),
    );
    partners = await Promise.all(
      mine.map(async (o) => ({
        id: o.id,
        name: o.name ?? null,
        sheet_url: await st.presignGet(
          keys.sheet(o.id, o.result_attempt!),
          ttl,
        ),
      })),
    );
  }

  return {
    id: order.id,
    name: order.name ?? null,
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
      order.regen_used < FREE_REGENERATIONS + (order.regen_bonus ?? 0) &&
      !!order.input_key &&
      !order.input_deleted_at,
    is_regenerating: order.status === "processing" && order.regen_used > 0,
    results,
    custom_poses: custom,
    credits_balance: balance,
    models3d,
    model_price_cents: !model3dEnabled() ? null : isOwner(viewer ?? null) ? 0 : MODEL_PRICE_CENTS,
    model,
    animation_purchases: purchases,
    animations: order.animations ?? [],
    animation_pack: {
      size: ANIMATIONS_PER_PACK,
      price_cents: isOwner(viewer ?? null) ? 0 : ANIMATION_PACK_PRICE_CENTS,
    },
    partners,
    refund,
    pose_pack: {
      size: IMAGES_PER_PACKAGE,
      // só exibição: o preço cobrado é recalculado em createCreditsOrder
      price_cents: isOwner(viewer ?? null)
        ? 0
        : opts.details && (await isMemberNow(viewer ?? null))
          ? MEMBER_PACKAGE_PRICE_CENTS
          : PACKAGE_PRICE_CENTS,
    },
    mock_payment: order.payment_provider === "mock",
    free_grant: !!order.granted_by,
    is_owner: viewer?.id === order.user_id,
    created_at: order.created_at,
    completed_at: order.completed_at,
  };
}

// ---------------- reembolso por desistência ----------------

const REFUND_WINDOW_DAYS = 7;

/**
 * Regra dos Termos de uso: desistência em até 7 dias do pagamento, só se nenhuma imagem DAQUELA compra foi
 * gerada (a criação automática do personagem não conta).
 * - Pacote: nenhuma imagem pedida (as que falharam devolveram o crédito e não contam) e nenhum "+3 imagens"
 *   ativo (esse precisa ser reembolsado antes).
 * - "+3 imagens": o saldo ainda tem as imagens dessa compra inteiras.
 */
export async function refundCheck(
  order: Order,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (
    order.granted_by ||
    order.amount_cents <= 0 ||
    !order.payment_id ||
    !order.paid_at
  ) {
    return { ok: false, reason: "Este pedido não foi pago." };
  }
  if (order.status === "refunded")
    return { ok: false, reason: "Este pedido já foi reembolsado." };
  if (order.status !== "completed")
    return { ok: false, reason: "Espere o pedido ficar pronto." };
  if (
    Date.now() - new Date(order.paid_at).getTime() >
    REFUND_WINDOW_DAYS * 86_400_000
  ) {
    return {
      ok: false,
      reason: `O prazo de ${REFUND_WINDOW_DAYS} dias para desistir já passou.`,
    };
  }
  if (order.kind === "character") {
    const used = (await repo.listPoseRequests(order.id)).filter(
      (r) => r.status !== "failed",
    ).length;
    if (used > 0)
      return { ok: false, reason: "Você já gerou imagens deste pacote." };
    const extras = (await repo.listCreditOrders(order.id)).filter(
      (c) => c.status === "paid" || c.status === "completed",
    );
    if (extras.length > 0)
      return {
        ok: false,
        reason: "Peça antes o reembolso das imagens extras deste personagem.",
      };
    const models = (await repo.listChildren(order.id, "model")).filter((a) =>
      ["paid", "processing", "completed"].includes(a.status),
    );
    if (models.length > 0)
      return { ok: false, reason: "Você já transformou este personagem em 3D." };
    return { ok: true };
  }
  if (order.kind === "model") return { ok: false, reason: "O personagem 3D já foi gerado." };
  if (order.kind === "animations") return { ok: false, reason: "As animações já foram geradas." };
  if (!order.parent_id) return { ok: false, reason: "Pedido inválido." };
  if ((await repo.creditBalance(order.parent_id)) < order.credits_qty) {
    return { ok: false, reason: "Você já gerou imagens desta compra." };
  }
  return { ok: true };
}

/** Desistência pedida pelo cliente no site: devolve pelo Mercado Pago e trava o pedido. */
export async function requestRefund(order: Order, user: SessionUser) {
  if (order.user_id !== user.id)
    throw new ForbiddenError("Só o dono do pedido pode pedir o reembolso.");
  // mesma trava da geração de imagens: não dá para gerar e reembolsar ao mesmo tempo
  const lockKey =
    order.kind === "credits" && order.parent_id ? order.parent_id : order.id;
  await withLock(lockKey, async () => {
    const fresh = await repo.getOrder(order.id);
    if (!fresh) throw new UserError("Pedido não encontrado.");
    const check = await refundCheck(fresh);
    if (!check.ok) throw new UserError(check.reason);
    await payments().refund(fresh.payment_id!, fresh.id);
    await repo.markRefundedPaid(fresh.id);
    void notifyMoney("refund_customer", fresh);
    await alertOps(
      `Reembolso por desistência: pedido ${fresh.id} (${fresh.kind}, ${fresh.amount_cents} centavos) de ${fresh.email}. Devolvido no Mercado Pago.`,
    );
  });
}

/** O Mercado Pago avisou que o pagamento foi devolvido (pelo painel) ou contestado: trava o pedido. */
export async function onPaymentRefunded(orderId: string, paymentId: string) {
  const order = await repo.getOrder(orderId).catch(() => null);
  if (!order || order.payment_id !== paymentId || order.status === "refunded")
    return;
  if (await repo.markRefundedPaid(order.id)) {
    void notifyMoney("refund_mp", order);
    await alertOps(
      `Pagamento ${paymentId} do pedido ${order.id} foi devolvido no Mercado Pago: pedido travado (sem novas imagens).`,
    );
  }
}

// ---------------- jobs de fundo ----------------

/** Reenvia pedidos pagos que não começaram, encerra os travados e devolve créditos de poses travadas. */
export async function sweep() {
  const now = Date.now();
  const retryBefore = new Date(now - 60_000).toISOString();
  for (const o of await repo.listOrders(`status = 'paid' and updated_at < ?`, [
    retryBefore,
  ])) {
    if (o.kind === "credits") {
      await repo.completeCreditsOrder(o.id);
      continue;
    }
    if (o.kind === "model" || o.kind === "animations") {
      await dispatchJob(o.kind, o.id);
      continue;
    }
    console.info(`[varredura] reiniciando pedido ${o.id}`);
    await dispatch(o.id, ["paid"]);
  }

  // Travado: sem notícias há muito tempo, ou iniciado por um processo que já não existe (servidor reiniciou).
  const stuckBefore = new Date(now - STUCK_AFTER_MS).toISOString();
  for (const o of await repo.listOrders(`status = 'processing'`, [], 200)) {
    const orphan =
      !!o.pipeline_call_id && !o.pipeline_call_id.includes(`-${WORKER_ID}-`);
    if (!orphan && o.updated_at >= stuckBefore) continue;
    const why = orphan
      ? "o servidor reiniciou durante a geração"
      : "sem resposta da geração (timeout)";
    if (o.kind === "model" || o.kind === "animations") {
      if (await repo.failJob(o.kind, o.id, "internal", why)) await handleJobFailure(o.kind, (await repo.getOrder(o.id))!);
      continue;
    }
    if (await repo.markFailed(o.id, o.attempt, "internal", why)) {
      await handleFailure((await repo.getOrder(o.id))!);
    }
  }

  for (const r of await repo.listStalePoseRequests(stuckBefore, WORKER_ID)) {
    await repo.failPoseRequest(
      r.id,
      "internal",
      "geração interrompida (servidor reiniciou ou timeout)",
    );
  }
}

/** LGPD: apaga as fotos originais após INPUT_RETENTION_DAYS e de pedidos nunca pagos após 24h. */
export async function purgeInputs() {
  const e = env();
  const now = Date.now();
  const oldBefore = new Date(
    now - e.INPUT_RETENTION_DAYS * 86_400_000,
  ).toISOString();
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
  if (candidates.length)
    console.info(`[lgpd] ${candidates.length} foto(s) original(is) apagada(s)`);
  return candidates.length;
}

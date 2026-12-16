import "server-only";
import crypto from "node:crypto";
import { env } from "@/lib/env";
import { PACKAGE_INFO, STAGE_LABEL, STYLES, type OrderStatus, type PackageId, type Pose, type Stage, type Style } from "@/lib/catalog";
import * as repo from "@/lib/db/orders";
import type { Order } from "@/lib/db/orders";
import { PaymentInputError, payments } from "@/lib/payments";
import { buildJob, submitJob, type PipelineCallback } from "@/lib/pipeline";
import { keys, storage } from "@/lib/storage";
import { alertOps, emailOrderCompleted, emailOrderFailed } from "@/lib/notify";
import { confirmAdminRealtime, type SessionUser } from "@/lib/auth";

/** Uma nova geração grátis por pedido concluído (reduz pedidos de reembolso). */
export const FREE_REGENERATIONS = 1;
/** Tentativas automáticas extras após falha interna (além dos retries do próprio Modal). */
const AUTO_RETRIES = 1;
/** Pedido em processamento sem notícias por este tempo é considerado travado. */
const STUCK_AFTER_MS = 20 * 60_000; // orquestrador do Modal tem timeout de 15 min

export const ACCEPTED_IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Confere a assinatura real do arquivo (não confia só no Content-Type enviado pelo navegador). */
export function sniffImage(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

export function priceFor(pkg: PackageId) {
  return pkg === "complete" ? env().PRICE_COMPLETE_CENTS : env().PRICE_BASIC_CENTS;
}

export class ForbiddenError extends Error {}

/**
 * Cria o pedido. Cliente comum: gera a cobrança e aguarda o webhook.
 * Admin com `free`: a autorização é refeita aqui no servidor (JWT + introspect em tempo real
 * + teto diário) e o pedido vai direto para a GPU, sem cobrança.
 */
export async function createOrder(input: {
  user: SessionUser;
  package: PackageId;
  style?: Style;
  free: boolean;
  image: Buffer;
  imageExt: string;
}) {
  const { user } = input;
  if (input.free) {
    if (!user.is_admin || !(await confirmAdminRealtime(user.id))) {
      throw new ForbiddenError("Apenas admins dos Perturbados podem gerar sem pagamento.");
    }
    const since = new Date(Date.now() - 86_400_000).toISOString();
    if ((await repo.countGrantsSince(user.id, since)) >= env().ADMIN_FREE_DAILY_LIMIT) {
      throw new ForbiddenError(`Limite de ${env().ADMIN_FREE_DAILY_LIMIT} gerações grátis em 24h atingido.`);
    }
  }
  if (!input.free) {
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    if ((await repo.countPendingSince(user.id, hourAgo)) >= env().MAX_PENDING_ORDERS_PER_HOUR) {
      throw new ForbiddenError("Muitos pedidos aguardando pagamento. Pague ou aguarde um pouco antes de criar outro.");
    }
  }
  const info = PACKAGE_INFO[input.package];
  const styles: Style[] = info.allStyles ? [...STYLES] : [input.style ?? "ps1"];
  const id = crypto.randomUUID();
  const inputKey = keys.input(id, input.imageExt);
  const st = await storage();
  await st.put(inputKey, input.image, `image/${input.imageExt === "jpg" ? "jpeg" : input.imageExt}`);
  await repo.createOrder({
    id,
    user_id: user.id,
    email: user.email,
    granted_by: input.free ? user.id : null,
    package: input.package,
    styles,
    poses: [...info.poses],
    amount_cents: input.free ? 0 : priceFor(input.package),
    payment_provider: input.free ? "admin_grant" : payments().name,
    input_key: inputKey,
  });

  if (input.free) {
    await repo.markPaid(id, `grant_${id}`);
    await alertOps(`Admin ${user.email} (${user.id}) gerou o pedido ${id} sem pagamento (${input.package}).`);
    await dispatch(id, ["paid"]);
    return id;
  }

  return id;
}

/** Dono do pedido ou admin. */
export function canView(order: Order, user: SessionUser | null) {
  return !!user && (order.user_id === user.id || user.is_admin);
}

/**
 * Recebe o formData do Payment Brick e cria o pagamento. Cartão aprovado já dispara a GPU;
 * Pix fica pendente até o webhook.
 */
export async function payOrder(order: Order, brickPayload: unknown) {
  if (order.status !== "pending") throw new PaymentInputError("Este pedido já foi pago.");
  const r = await payments().pay(order, brickPayload);
  await repo.setPaymentData(order.id, r.data);
  if (r.approved) await onPaymentApproved(order.id, r.paymentId);
  return r;
}

// ---------------- pagamento → GPU ----------------

/** Chamado pelo webhook de pagamento. Idempotente: só o primeiro webhook aprovado dispara a GPU. */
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
  await dispatch(orderId, ["paid"]);
  return { dispatched: true };
}

/** Reserva uma tentativa e envia ao pipeline. Em erro de rede volta para 'paid' (a varredura tenta de novo). */
export async function dispatch(orderId: string, from: OrderStatus[], opts: { regen?: boolean } = {}) {
  const order = await repo.beginAttempt(orderId, from, opts);
  if (!order) return null;
  try {
    const job = await buildJob(order);
    const callId = await submitJob(job);
    await repo.markDispatched(order.id, order.attempt, callId);
  } catch (err) {
    console.error(`[pedido ${orderId}] falha ao disparar o pipeline`, err);
    await repo.revertDispatch(order.id, order.attempt, String(err));
    await alertOps(`Falha ao disparar o pipeline do pedido ${orderId}: ${String(err).slice(0, 300)}`);
  }
  return order;
}

// ---------------- callbacks do pipeline ----------------

export async function onPipelineCallback(cb: PipelineCallback) {
  const order = await repo.getOrder(cb.order_id);
  if (!order || order.attempt !== cb.attempt) return { ignored: true };

  if (cb.event === "progress") {
    await repo.updateProgress(order.id, cb.attempt, {
      stage: cb.stage,
      style: cb.style ?? null,
      progress: cb.progress,
      message: cb.message ?? STAGE_LABEL[cb.stage],
    });
    return { ok: true };
  }

  if (cb.event === "completed") {
    const outputs: Order["outputs"] = {};
    for (const style of order.styles) {
      const o = cb.outputs[style];
      if (!o?.glb) {
        return onPipelineCallback({ ...cb, event: "failed", reason: "internal", error: `saída ausente para ${style}` });
      }
      outputs[style] = { glb: true, poses: o.poses.filter((p) => order.poses.includes(p)) };
    }
    if (await repo.markCompleted(order.id, cb.attempt, outputs)) {
      if (cb.timings) console.info(`[pedido ${order.id}] concluído`, cb.timings);
      await emailOrderCompleted(order);
    }
    return { ok: true };
  }

  // failed
  if (!(await repo.markFailed(order.id, cb.attempt, cb.reason, cb.error))) return { ok: true };
  await handleFailure((await repo.getOrder(order.id))!);
  return { ok: true };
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
  if (!order) throw new Error("Pedido não encontrado.");
  if (order.status !== "completed") throw new Error("Só é possível gerar de novo um pedido concluído.");
  if (order.regen_used >= FREE_REGENERATIONS) throw new Error("A nova geração grátis já foi usada neste pedido.");
  if (!order.input_key || order.input_deleted_at) throw new Error("A foto original já foi apagada (prazo de privacidade).");
  const started = await dispatch(orderId, ["completed"], { regen: true });
  if (!started) throw new Error("O pedido já está sendo processado.");
}

// ---------------- visão pública do pedido ----------------

export type PublicOrder = {
  id: string;
  status: Order["status"];
  package: PackageId;
  styles: Style[];
  poses: Pose[];
  amount_cents: number;
  email_masked: string;
  payment: Order["payment_data"];
  progress: number;
  stage: Stage | null;
  stage_style: Style | null;
  stage_message: string | null;
  failure_reason: string | null;
  can_regenerate: boolean;
  is_regenerating: boolean;
  results: Partial<Record<Style, { glb_url: string; glb_download_url: string; poses: { pose: Pose; url: string; download_url: string }[] }>> | null;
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
export async function toPublic(order: Order, viewer?: SessionUser | null): Promise<PublicOrder> {
  let results: PublicOrder["results"] = null;
  // Durante uma nova geração os arquivos anteriores continuam visíveis.
  const shownAttempt = order.result_attempt ?? 0;
  if (order.outputs && shownAttempt > 0) {
    const st = await storage();
    const ttl = 6 * 60 * 60;
    results = {};
    for (const [style, out] of Object.entries(order.outputs) as [Style, NonNullable<Order["outputs"]>[Style]][]) {
      if (!out) continue;
      const glbKey = keys.glb(order.id, shownAttempt, style);
      results[style] = {
        glb_url: await st.presignGet(glbKey, ttl),
        glb_download_url: await st.presignGet(glbKey, ttl, { downloadName: `personagem-${style}.glb` }),
        poses: await Promise.all(
          out.poses.map(async (pose) => {
            const k = keys.pose(order.id, shownAttempt, style, pose);
            return {
              pose,
              url: await st.presignGet(k, ttl),
              download_url: await st.presignGet(k, ttl, { downloadName: `${style}-${pose}.png` }),
            };
          }),
        ),
      };
    }
  }
  return {
    id: order.id,
    status: order.status,
    package: order.package,
    styles: order.styles,
    poses: order.poses,
    amount_cents: order.amount_cents,
    email_masked: maskEmail(order.email),
    payment: order.status === "pending" ? order.payment_data : null,
    progress: order.progress,
    stage: order.stage,
    stage_style: order.stage_style,
    stage_message: order.stage_message,
    failure_reason: order.failure_reason,
    can_regenerate:
      order.status === "completed" && order.regen_used < FREE_REGENERATIONS && !!order.input_key && !order.input_deleted_at,
    is_regenerating: order.status === "processing" && order.regen_used > 0,
    results,
    mock_payment: order.payment_provider === "mock",
    free_grant: !!order.granted_by,
    is_owner: viewer?.id === order.user_id,
    created_at: order.created_at,
    completed_at: order.completed_at,
  };
}

// ---------------- jobs de fundo ----------------

/** Reenvia pedidos pagos que não chegaram ao pipeline e encerra os travados. */
export async function sweep() {
  const now = Date.now();
  const retryBefore = new Date(now - 60_000).toISOString();
  for (const o of await repo.listOrders(`status = 'paid' and updated_at < ?`, [retryBefore])) {
    console.info(`[varredura] redisparando pedido ${o.id}`);
    await dispatch(o.id, ["paid"]);
  }
  const stuckBefore = new Date(now - STUCK_AFTER_MS).toISOString();
  for (const o of await repo.listOrders(`status = 'processing' and updated_at < ?`, [stuckBefore])) {
    if (await repo.markFailed(o.id, o.attempt, "internal", "sem resposta do pipeline (timeout da aplicação)")) {
      await handleFailure((await repo.getOrder(o.id))!);
    }
  }
}

/** LGPD: apaga as fotos originais após INPUT_RETENTION_DAYS e de pedidos nunca pagos após 24h. */
export async function purgeInputs() {
  const e = env();
  const now = Date.now();
  const oldBefore = new Date(now - e.INPUT_RETENTION_DAYS * 86_400_000).toISOString();
  const unpaidBefore = new Date(now - 86_400_000).toISOString();
  const candidates = await repo.listOrders(
    `input_deleted_at is null and status <> 'processing' and (created_at < ? or (status = 'pending' and created_at < ?))`,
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

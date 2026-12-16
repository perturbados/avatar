import "server-only";
import { db } from "./client";
import type { OrderStatus, PackageId, Pose, Stage, Style } from "@/lib/catalog";

export type StyleOutput = { glb: boolean; poses: Pose[] };
export type PaymentData = {
  method?: "pix" | "card";
  mp_payment_id?: string;
  status?: string;
  status_detail?: string;
  pix_qr_code?: string;
  pix_qr_code_base64?: string;
  ticket_url?: string;
  expires_at?: string;
};

export interface Order {
  id: string;
  /** ID do usuário no SSO (claims.sub). */
  user_id: string;
  email: string;
  /** Admin que liberou o pedido sem pagamento (null = pedido pago). */
  granted_by: string | null;
  status: OrderStatus;
  package: PackageId;
  styles: Style[];
  poses: Pose[];
  amount_cents: number;
  payment_provider: string;
  payment_id: string | null;
  payment_data: PaymentData | null;
  input_key: string | null;
  attempt: number;
  regen_used: number;
  pipeline_call_id: string | null;
  stage: Stage | null;
  stage_style: Style | null;
  progress: number;
  stage_message: string | null;
  outputs: Partial<Record<Style, StyleOutput>> | null;
  /** Tentativa cujos arquivos são os resultados atuais (os arquivos ficam em outputs/<id>/a<n>/). */
  result_attempt: number | null;
  failure_reason: string | null;
  error_log: string | null;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  input_deleted_at: string | null;
}

const JSON_COLS = ["styles", "poses", "payment_data", "outputs"] as const;
const DATE_COLS = ["created_at", "updated_at", "paid_at", "dispatched_at", "completed_at", "input_deleted_at"] as const;

function hydrate(row: Record<string, unknown>): Order {
  const o = { ...row } as Record<string, unknown>;
  for (const c of JSON_COLS) if (typeof o[c] === "string") o[c] = JSON.parse(o[c] as string);
  for (const c of DATE_COLS) if (o[c] instanceof Date) o[c] = (o[c] as Date).toISOString();
  o.id = String(o.id);
  o.progress = Number(o.progress ?? 0);
  return o as unknown as Order;
}

const now = () => new Date().toISOString();

export async function createOrder(input: {
  id: string;
  user_id: string;
  email: string;
  granted_by?: string | null;
  package: PackageId;
  styles: Style[];
  poses: Pose[];
  amount_cents: number;
  payment_provider: string;
  input_key: string;
}) {
  const d = await db();
  const t = now();
  await d.run(
    `insert into orders (id, user_id, email, granted_by, status, package, styles, poses, amount_cents, payment_provider, input_key, created_at, updated_at)
     values (?, ?, ?, ?, 'pending', ?, ?j, ?j, ?, ?, ?, ?, ?)`,
    [input.id, input.user_id, input.email, input.granted_by ?? null, input.package, JSON.stringify(input.styles), JSON.stringify(input.poses),
      input.amount_cents, input.payment_provider, input.input_key, t, t],
  );
  return (await getOrder(input.id))!;
}

export async function getOrder(id: string) {
  const d = await db();
  const rows = await d.all(`select * from orders where id = ?`, [id]);
  return rows[0] ? hydrate(rows[0]) : null;
}

export async function setPaymentData(id: string, data: PaymentData) {
  const d = await db();
  await d.run(`update orders set payment_data = ?j, updated_at = ? where id = ?`, [JSON.stringify(data), now(), id]);
}

/**
 * Marca como pago de forma atômica. Só o primeiro webhook vence (status precisa ser 'pending'),
 * e o payment_id é único: o mesmo pagamento nunca dispara duas GPUs.
 */
export async function markPaid(id: string, paymentId: string) {
  const d = await db();
  const t = now();
  try {
    const n = await d.run(
      `update orders set status = 'paid', payment_id = ?, paid_at = ?, updated_at = ? where id = ? and status = 'pending'`,
      [paymentId, t, t, id],
    );
    return n === 1;
  } catch (err) {
    if (String(err).toLowerCase().includes("unique")) return false;
    throw err;
  }
}

/**
 * Reserva uma nova tentativa (attempt + 1) e coloca o pedido em processamento.
 * `from` restringe os status de origem para evitar disparos concorrentes.
 */
export async function beginAttempt(id: string, from: OrderStatus[], opts: { regen?: boolean } = {}) {
  const d = await db();
  const t = now();
  const placeholders = from.map(() => "?").join(",");
  const n = await d.run(
    `update orders set status = 'processing', attempt = attempt + 1, regen_used = regen_used + ?,
       stage = null, stage_style = null, progress = 0, stage_message = 'Na fila da GPU', failure_reason = null,
       pipeline_call_id = null, dispatched_at = null, updated_at = ?
     where id = ? and status in (${placeholders})`,
    [opts.regen ? 1 : 0, t, id, ...from],
  );
  return n === 1 ? getOrder(id) : null;
}

export async function markDispatched(id: string, attempt: number, callId: string) {
  const d = await db();
  const t = now();
  await d.run(
    `update orders set pipeline_call_id = ?, dispatched_at = ?, updated_at = ? where id = ? and attempt = ?`,
    [callId, t, t, id, attempt],
  );
}

/** Volta para 'paid' quando o disparo falhou (a varredura tenta de novo). Desfaz o attempt reservado. */
export async function revertDispatch(id: string, attempt: number, error: string) {
  const d = await db();
  await d.run(
    `update orders set status = 'paid', attempt = attempt - 1, error_log = ?, stage_message = 'Aguardando GPU', updated_at = ?
     where id = ? and attempt = ? and status = 'processing' and dispatched_at is null`,
    [error.slice(0, 2000), now(), id, attempt],
  );
}

export async function updateProgress(id: string, attempt: number, p: { stage: Stage; style?: Style | null; progress: number; message?: string | null }) {
  const d = await db();
  // progress só avança (callbacks podem chegar fora de ordem)
  await d.run(
    `update orders set stage = ?, stage_style = ?, progress = ?, stage_message = ?, updated_at = ?
     where id = ? and attempt = ? and status = 'processing' and progress <= ?`,
    [p.stage, p.style ?? null, p.progress, p.message ?? null, now(), id, attempt, p.progress],
  );
}

export async function markCompleted(id: string, attempt: number, outputs: Order["outputs"]) {
  const d = await db();
  const t = now();
  const n = await d.run(
    `update orders set status = 'completed', outputs = ?j, result_attempt = attempt, progress = 1, stage = null, stage_message = null,
       completed_at = ?, updated_at = ? where id = ? and attempt = ? and status = 'processing'`,
    [JSON.stringify(outputs), t, t, id, attempt],
  );
  return n === 1;
}

export async function markFailed(id: string, attempt: number, reason: string, error: string) {
  const d = await db();
  const n = await d.run(
    `update orders set status = 'failed', failure_reason = ?, error_log = ?, updated_at = ?
     where id = ? and attempt = ? and status = 'processing'`,
    [reason, error.slice(0, 4000), now(), id, attempt],
  );
  return n === 1;
}

/** Nova geração que falhou de vez: volta a mostrar o resultado anterior. */
export async function restoreCompleted(id: string) {
  const d = await db();
  await d.run(
    `update orders set status = 'completed', stage = null, stage_message = null, progress = 1, updated_at = ?
     where id = ? and status = 'failed' and result_attempt is not null`,
    [now(), id],
  );
}

/** Pedido com falha definitiva que teve o pagamento estornado. */
export async function markRefunded(id: string) {
  const d = await db();
  await d.run(`update orders set status = 'refunded', updated_at = ? where id = ? and status = 'failed'`, [now(), id]);
}

export async function listOrders(where: string, params: unknown[], limit = 50) {
  const d = await db();
  const rows = await d.all(`select * from orders where ${where} order by created_at limit ${Number(limit)}`, params);
  return rows.map(hydrate);
}

export async function markInputDeleted(id: string) {
  const d = await db();
  await d.run(`update orders set input_deleted_at = ? where id = ?`, [now(), id]);
}

export async function listByUser(userId: string, limit = 50) {
  const d = await db();
  const rows = await d.all(`select * from orders where user_id = ? order by created_at desc limit ${Number(limit)}`, [userId]);
  return rows.map(hydrate);
}

/** Quantos pedidos grátis este admin liberou desde `sinceIso`. */
export async function countGrantsSince(adminId: string, sinceIso: string) {
  const d = await db();
  const rows = await d.all<{ n: number | string }>(
    `select count(*) as n from orders where granted_by = ? and created_at >= ?`,
    [adminId, sinceIso],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Pedidos criados por este usuário desde `sinceIso` que ainda aguardam pagamento. */
export async function countPendingSince(userId: string, sinceIso: string) {
  const d = await db();
  const rows = await d.all<{ n: number | string }>(
    `select count(*) as n from orders where user_id = ? and status = 'pending' and created_at >= ?`,
    [userId, sinceIso],
  );
  return Number(rows[0]?.n ?? 0);
}

import "server-only";
import { db } from "./client";
import type { Animation, Aspect, Look, OrderKind, OrderStatus, Outfit, PackageId, Pose, Stage } from "@/lib/catalog";

/** Arquivos gerados por uma tentativa: a ficha do personagem e as poses do pacote. */
/** `sheetCutout`: a ficha foi gerada já com o personagem em PNG à parte (fichas novas). */
export type Outputs = { sheet: boolean; sheetCutout?: boolean; poses: Pose[] };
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
  kind: OrderKind;
  /** Compra de créditos: o personagem que recebe as poses. */
  parent_id: string | null;
  /** ID do usuário no SSO (claims.sub). */
  user_id: string;
  email: string;
  /** Nome dado pelo cliente ao personagem (null = sem nome). */
  name: string | null;
  /** Cliente apagou o pedido antes de pagar (some da lista). */
  deleted_at: string | null;
  /** Versão da ficha (result_attempt) que já tem o personagem recortado em PNG. */
  sheet_cutout_attempt: number | null;
  /** "Gerar de novo": o que o cliente pediu de diferente no personagem. */
  regen_note: string | null;
  /** Modelo 3D: versão da ficha (result_attempt) que ele usa. */
  model_attempt: number | null;
  model_status: "processing" | "ready" | "failed" | null;
  /** Tarefa do Tripo com o esqueleto: é dela que saem as animações. */
  model_task: string | null;
  /** Tentativas de gerar o modelo desta versão da ficha. */
  model_tries: number;
  /** Processo que está gerando o modelo (detecta reinício do servidor no meio). */
  model_worker: string | null;
  model_error: string | null;
  /** Quando o esqueleto atual (model_task) ficou pronto: o Tripo apaga as tarefas em 7 dias. */
  model_ready_at: string | null;
  /** Compra de animações: as animações escolhidas. */
  animations: Animation[] | null;
  /** Admin que liberou o pedido sem pagamento (null = pedido pago). */
  granted_by: string | null;
  status: OrderStatus;
  package: PackageId | "credits" | "animations";
  outfit: Outfit | null;
  poses: Pose[];
  /** Poses personalizadas incluídas no pacote. */
  pose_credits: number;
  /** Compra de créditos: quantas poses foram compradas. */
  credits_qty: number;
  amount_cents: number;
  payment_provider: string;
  payment_id: string | null;
  payment_data: PaymentData | null;
  input_key: string | null;
  attempt: number;
  regen_used: number;
  /** Novas gerações grátis extras liberadas (além de FREE_REGENERATIONS). */
  regen_bonus: number;
  pipeline_call_id: string | null;
  stage: Stage | null;
  progress: number;
  stage_message: string | null;
  outputs: Outputs | null;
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

export interface PoseRequest {
  id: string;
  order_id: string;
  user_id: string;
  prompt: string;
  aspect: Aspect;
  background: string | null;
  look: Look;
  outfit_text: string | null;
  /** Outro personagem do mesmo cliente que aparece junto na imagem. */
  partner_order_id: string | null;
  partner_sheet_attempt: number | null;
  /** 1: personagem gerado à parte e colado no cenário (tem PNG); 0: personagem e cenário numa geração só. */
  separate: number;
  status: "processing" | "completed" | "failed";
  /** Tentativa cuja ficha foi usada como referência. */
  sheet_attempt: number;
  /** Processo que está gerando (detecta reinício do servidor no meio da geração). */
  worker_id: string | null;
  failure_reason: string | null;
  error_log: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

const JSON_COLS = ["poses", "payment_data", "outputs", "animations"] as const;
const DATE_COLS = ["created_at", "updated_at", "paid_at", "dispatched_at", "completed_at", "input_deleted_at", "model_ready_at"] as const;

function hydrate(row: Record<string, unknown>): Order {
  const o = { ...row } as Record<string, unknown>;
  for (const c of JSON_COLS) if (typeof o[c] === "string") o[c] = JSON.parse(o[c] as string);
  for (const c of DATE_COLS) if (o[c] instanceof Date) o[c] = (o[c] as Date).toISOString();
  o.id = String(o.id);
  if (o.parent_id != null) o.parent_id = String(o.parent_id);
  o.progress = Number(o.progress ?? 0);
  o.model_tries = Number(o.model_tries ?? 0);
  return o as unknown as Order;
}

function hydratePose(row: Record<string, unknown>): PoseRequest {
  const o = { ...row } as Record<string, unknown>;
  for (const c of ["created_at", "updated_at", "completed_at"]) if (o[c] instanceof Date) o[c] = (o[c] as Date).toISOString();
  o.id = String(o.id);
  o.order_id = String(o.order_id);
  return o as unknown as PoseRequest;
}

const now = () => new Date().toISOString();

export async function createOrder(input: {
  id: string;
  kind: OrderKind;
  parent_id?: string | null;
  user_id: string;
  email: string;
  name?: string | null;
  granted_by?: string | null;
  package: Order["package"];
  outfit?: Outfit | null;
  poses: Pose[];
  pose_credits?: number;
  credits_qty?: number;
  amount_cents: number;
  payment_provider: string;
  input_key?: string | null;
  animations?: Animation[] | null;
}) {
  const d = await db();
  const t = now();
  await d.run(
    `insert into orders (id, kind, parent_id, user_id, email, name, granted_by, status, package, outfit, poses, pose_credits, credits_qty,
       amount_cents, payment_provider, input_key, animations, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?j, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [input.id, input.kind, input.parent_id ?? null, input.user_id, input.email, input.name ?? null, input.granted_by ?? null, input.package,
      input.outfit ?? null, JSON.stringify(input.poses), input.pose_credits ?? 0, input.credits_qty ?? 0,
      input.amount_cents, input.payment_provider, input.input_key ?? null,
      input.animations ? JSON.stringify(input.animations) : null, t, t],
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
 * e o payment_id é único: o mesmo pagamento nunca dispara duas gerações.
 */
export async function markPaid(id: string, paymentId: string) {
  const d = await db();
  const t = now();
  try {
    const n = await d.run(
      // deleted_at = null: Pix pago depois de o cliente apagar o pedido traz o pedido de volta
      `update orders set status = 'paid', payment_id = ?, paid_at = ?, deleted_at = null, updated_at = ? where id = ? and status = 'pending'`,
      [paymentId, t, t, id],
    );
    return n === 1;
  } catch (err) {
    if (String(err).toLowerCase().includes("unique")) return false;
    throw err;
  }
}

/** Compra de créditos paga: os créditos passam a valer pelo status (ver creditBalance). */
export async function completeCreditsOrder(id: string) {
  const d = await db();
  const t = now();
  const n = await d.run(
    `update orders set status = 'completed', completed_at = ?, updated_at = ? where id = ? and kind = 'credits' and status = 'paid'`,
    [t, t, id],
  );
  return n === 1;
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
       stage = null, progress = 0, stage_message = 'Na fila', failure_reason = null,
       pipeline_call_id = null, dispatched_at = null, updated_at = ?
     where id = ? and kind = 'character' and status in (${placeholders})`,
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
    `update orders set status = 'paid', attempt = attempt - 1, error_log = ?, stage_message = 'Na fila', updated_at = ?
     where id = ? and attempt = ? and status = 'processing' and dispatched_at is null`,
    [error.slice(0, 2000), now(), id, attempt],
  );
}

export async function updateProgress(id: string, attempt: number, p: { stage: Stage; progress: number; message?: string | null }) {
  const d = await db();
  // progresso só avança (atualizações paralelas podem chegar fora de ordem)
  await d.run(
    `update orders set stage = ?, progress = ?, stage_message = ?, updated_at = ?
     where id = ? and attempt = ? and status = 'processing' and progress <= ?`,
    [p.stage, p.progress, p.message ?? null, now(), id, attempt, p.progress],
  );
}

export async function markCompleted(id: string, attempt: number, outputs: Outputs) {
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
/** Pedido pago que foi devolvido (desistência ou estorno feito no Mercado Pago). Devolve se mudou algo. */
/** Apaga (esconde) um pedido que ainda não foi pago. Devolve false se ele já não estiver pendente. */
export async function hidePendingOrder(id: string) {
  const d = await db();
  const t = now();
  const n = await d.run(`update orders set deleted_at = ?, updated_at = ? where id = ? and status = 'pending' and deleted_at is null`, [t, t, id]);
  return n === 1;
}

export async function setRegenNote(id: string, note: string | null) {
  const d = await db();
  await d.run(`update orders set regen_note = ?, updated_at = ? where id = ?`, [note, now(), id]);
}

export async function setSheetCutoutAttempt(id: string, attempt: number) {
  const d = await db();
  await d.run(`update orders set sheet_cutout_attempt = ?, updated_at = ? where id = ?`, [attempt, now(), id]);
}

export async function setOrderName(id: string, name: string | null) {
  const d = await db();
  await d.run(`update orders set name = ?, updated_at = ? where id = ?`, [name, now(), id]);
}

export async function markRefundedPaid(id: string) {
  const d = await db();
  const n = await d.run(
    `update orders set status = 'refunded', updated_at = ? where id = ? and status in ('paid','processing','completed')`,
    [now(), id],
  );
  return n === 1;
}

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

/** Personagens do usuário (as compras de créditos aparecem dentro de cada personagem). */
export async function listByUser(userId: string, limit = 50) {
  const d = await db();
  const rows = await d.all(
    `select * from orders where user_id = ? and kind = 'character' and deleted_at is null order by created_at desc limit ${Number(limit)}`,
    [userId],
  );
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

// ---------------- créditos e poses personalizadas ----------------

/** Poses personalizadas que ainda podem ser geradas para este personagem. */
export async function creditBalance(orderId: string) {
  const d = await db();
  const rows = await d.all<{ included: number | string; bought: number | string | null; used: number | string }>(
    `select
       (select pose_credits from orders where id = ?) as included,
       (select coalesce(sum(credits_qty), 0) from orders where parent_id = ? and kind = 'credits' and status in ('paid','completed')) as bought,
       (select count(*) from pose_requests where order_id = ? and status <> 'failed') as used`,
    [orderId, orderId, orderId],
  );
  const r = rows[0];
  if (!r) return 0;
  return Math.max(0, Number(r.included ?? 0) + Number(r.bought ?? 0) - Number(r.used ?? 0));
}

export async function createPoseRequest(input: {
  id: string;
  order_id: string;
  user_id: string;
  prompt: string;
  aspect: Aspect;
  background: string;
  look: Look;
  outfit_text: string | null;
  partner_order_id: string | null;
  partner_sheet_attempt: number | null;
  separate: boolean;
  sheet_attempt: number;
  worker_id: string;
}) {
  const d = await db();
  const t = now();
  await d.run(
    `insert into pose_requests (id, order_id, user_id, prompt, aspect, background, look, outfit_text, partner_order_id, partner_sheet_attempt, separate, status, sheet_attempt, worker_id, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?, ?, ?)`,
    [
      input.id,
      input.order_id,
      input.user_id,
      input.prompt,
      input.aspect,
      input.background,
      input.look,
      input.outfit_text,
      input.partner_order_id,
      input.partner_sheet_attempt,
      input.separate ? 1 : 0,
      input.sheet_attempt,
      input.worker_id,
      t,
      t,
    ],
  );
}

export async function getPoseRequest(id: string) {
  const d = await db();
  const rows = await d.all(`select * from pose_requests where id = ?`, [id]);
  return rows[0] ? hydratePose(rows[0]) : null;
}

export async function listPoseRequests(orderId: string) {
  const d = await db();
  const rows = await d.all(`select * from pose_requests where order_id = ? order by created_at desc limit 200`, [orderId]);
  return rows.map(hydratePose);
}

export async function listStalePoseRequests(updatedBefore: string, workerId: string) {
  const d = await db();
  const rows = await d.all(
    `select * from pose_requests where status = 'processing' and (updated_at < ? or worker_id is null or worker_id <> ?)`,
    [updatedBefore, workerId],
  );
  return rows.map(hydratePose);
}

export async function completePoseRequest(id: string) {
  const d = await db();
  const t = now();
  const n = await d.run(
    `update pose_requests set status = 'completed', completed_at = ?, updated_at = ? where id = ? and status = 'processing'`,
    [t, t, id],
  );
  return n === 1;
}

/** Falha devolve o crédito automaticamente (pedidos com falha não contam no saldo). */
export async function failPoseRequest(id: string, reason: string, error: string) {
  const d = await db();
  const n = await d.run(
    `update pose_requests set status = 'failed', failure_reason = ?, error_log = ?, updated_at = ? where id = ? and status = 'processing'`,
    [reason, error.slice(0, 4000), now(), id],
  );
  return n === 1;
}

/** Compras de créditos de um personagem (para mostrar o histórico e pagamentos pendentes). */
export async function listCreditOrders(parentId: string) {
  const d = await db();
  const rows = await d.all(`select * from orders where parent_id = ? and kind = 'credits' order by created_at desc limit 50`, [parentId]);
  return rows.map(hydrate);
}

// ---------------- modelo 3D do personagem ----------------

/**
 * Começa (ou recomeça) o modelo 3D da versão `attempt` da ficha. Conta as tentativas dessa versão; uma versão
 * nova da ficha zera a contagem. Devolve false se outro processo já está gerando essa mesma versão.
 */
export async function beginModel(id: string, attempt: number, worker: string) {
  const d = await db();
  const n = await d.run(
    `update orders set model_attempt = ?, model_status = 'processing', model_worker = ?, model_error = null, model_task = null,
       model_tries = case when model_attempt = ? then model_tries + 1 else 1 end
     where id = ? and kind = 'character'
       and not (coalesce(model_status, '') = 'processing' and coalesce(model_attempt, -1) = ? and coalesce(model_worker, '') = ?)`,
    [attempt, worker, attempt, id, attempt, worker],
  );
  return n === 1;
}

export async function finishModel(id: string, attempt: number, task: string) {
  const d = await db();
  const n = await d.run(
    `update orders set model_status = 'ready', model_task = ?, model_error = null, model_ready_at = ?
     where id = ? and model_attempt = ? and model_status = 'processing'`,
    [task, now(), id, attempt],
  );
  return n === 1;
}

export async function failModel(id: string, attempt: number, error: string) {
  const d = await db();
  const n = await d.run(
    `update orders set model_status = 'failed', model_error = ? where id = ? and model_attempt = ? and model_status = 'processing'`,
    [error.slice(0, 2000), id, attempt],
  );
  return n === 1;
}

/** O esqueleto foi refeito (a tarefa antiga do Tripo expirou): as próximas animações saem da nova. */
export async function setModelTask(id: string, attempt: number, task: string) {
  const d = await db();
  await d.run(`update orders set model_task = ?, model_ready_at = ? where id = ? and model_attempt = ?`, [task, now(), id, attempt]);
}

/** Modelos 3D em andamento (a varredura retoma os que ficaram órfãos com um reinício do servidor). */
export async function listModelJobs() {
  const d = await db();
  const rows = await d.all(`select * from orders where kind = 'character' and model_status = 'processing' limit 200`);
  return rows.map(hydrate);
}

// ---------------- compras de animações ----------------

/** Compra de animações paga: reserva a geração (só um processo ganha). */
export async function beginAnimations(id: string, callId: string) {
  const d = await db();
  const t = now();
  const n = await d.run(
    `update orders set status = 'processing', attempt = attempt + 1, pipeline_call_id = ?, dispatched_at = ?, stage_message = null, updated_at = ?
     where id = ? and kind = 'animations' and status = 'paid'`,
    [callId, t, t, id],
  );
  return n === 1;
}

export async function completeAnimations(id: string) {
  const d = await db();
  const t = now();
  const n = await d.run(
    `update orders set status = 'completed', completed_at = ?, updated_at = ? where id = ? and kind = 'animations' and status = 'processing'`,
    [t, t, id],
  );
  return n === 1;
}

export async function failAnimations(id: string, error: string) {
  const d = await db();
  const n = await d.run(
    `update orders set status = 'failed', failure_reason = 'internal', error_log = ?, updated_at = ?
     where id = ? and kind = 'animations' and status = 'processing'`,
    [error.slice(0, 4000), now(), id],
  );
  return n === 1;
}

/** Compra de animações que falhou: volta para 'paid' para tentar de novo. */
export async function retryAnimations(id: string) {
  const d = await db();
  const n = await d.run(`update orders set status = 'paid', updated_at = ? where id = ? and kind = 'animations' and status = 'failed'`, [now(), id]);
  return n === 1;
}

/** Compras de animações de um personagem (mais novas primeiro). */
export async function listAnimationOrders(parentId: string) {
  const d = await db();
  const rows = await d.all(
    `select * from orders where parent_id = ? and kind = 'animations' and deleted_at is null order by created_at desc limit 50`,
    [parentId],
  );
  return rows.map(hydrate);
}

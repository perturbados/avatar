import "server-only";
import { IMAGES_PER_PACKAGE } from "@/lib/catalog";
import crypto from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/env";
import type { Order, PaymentData } from "@/lib/db/orders";
import { hmacHex, safeEqual } from "@/lib/signature";

/**
 * Pagamentos com o Payment Brick do Mercado Pago:
 * 1. o front renderiza o Brick (MP_PUBLIC_KEY) e recebe `formData` (cartão tokenizado ou Pix);
 * 2. o front envia o `formData` para POST /api/orders/<id>/pay;
 * 3. o back-end cria o pagamento em /v1/payments com o VALOR DO BANCO (nunca o do navegador);
 * 4. cartão aprovado libera na hora; Pix fica pendente e é confirmado pelo webhook.
 *
 * PAYMENT_PROVIDER=mock troca tudo por um simulador local (sem Brick).
 */

export type PayResult = { paymentId: string; approved: boolean; data: PaymentData };

export type WebhookResult =
  | { kind: "ignored" }
  | { kind: "payment"; orderId: string; paymentId: string; approved: boolean; amountCents?: number; refunded?: boolean };

export interface PaymentProvider {
  name: "mock" | "mercadopago";
  pay(order: Order, brickPayload: unknown): Promise<PayResult>;
  /** Valida a assinatura e confirma o status na fonte. Lança `InvalidSignature` se não bater. */
  handleWebhook(req: { rawBody: string; headers: Headers; url: URL }): Promise<WebhookResult>;
  refund(paymentId: string, orderId: string): Promise<void>;
}

export class InvalidSignature extends Error {}
export class PaymentInputError extends Error {}

const description = (o: Order) =>
  o.kind === "credits"
    ? `Retro Avatar - +${o.credits_qty} imagens`
    : o.kind === "model"
      ? "Retro Avatar - Personagem 3D"
      : o.kind === "animations"
        ? `Retro Avatar - ${o.animations?.length ?? 2} animações 3D`
      : `Retro Avatar - Personagem PS2 + ${IMAGES_PER_PACKAGE} imagens`;

// ---------------- payload do Brick ----------------

const identification = z.object({ type: z.string().max(20), number: z.string().max(30) }).partial().optional();
const brickSchema = z.object({
  paymentType: z.string(),
  selectedPaymentMethod: z.string().optional(),
  formData: z
    .object({
      token: z.string().max(200).optional(),
      issuer_id: z.union([z.string(), z.number()]).optional(),
      payment_method_id: z.string().max(50),
      installments: z.coerce.number().int().optional(),
      payer: z
        .object({
          email: z.string().email().optional(),
          first_name: z.string().max(100).optional(),
          last_name: z.string().max(100).optional(),
          identification,
        })
        .partial()
        .optional(),
    })
    .passthrough(),
});

const CARD_TYPES = new Set(["credit_card", "debit_card", "prepaid_card", "creditCard", "debitCard", "prepaidCard"]);

// ---------------- mock (desenvolvimento) ----------------

export function mockWebhookSignature(rawBody: string) {
  return `sha256=${hmacHex(env().APP_SECRET, rawBody)}`;
}

const mock: PaymentProvider = {
  name: "mock",
  async pay(order, payload) {
    const method = (payload as { method?: string })?.method === "card" ? "card" : "pix";
    const paymentId = `mock_${crypto.randomUUID()}`;
    if (method === "card") {
      return { paymentId, approved: true, data: { method, mp_payment_id: paymentId, status: "approved" } };
    }
    return {
      paymentId,
      approved: false,
      data: {
        method,
        mp_payment_id: paymentId,
        status: "pending",
        pix_qr_code: `00020126MOCKPIX-${order.id}-${order.amount_cents}5204000053039865802BR6304ABCD`,
        expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      },
    };
  },
  async handleWebhook({ rawBody, headers }) {
    if (!safeEqual(headers.get("x-signature") ?? "", mockWebhookSignature(rawBody))) throw new InvalidSignature();
    const body = JSON.parse(rawBody) as { order_id: string; payment_id: string; status: string };
    return {
      kind: "payment",
      orderId: body.order_id,
      paymentId: body.payment_id,
      approved: body.status === "approved",
      refunded: body.status === "refunded",
    };
  },
  async refund(paymentId) {
    console.info(`[pagamento:mock] estorno simulado de ${paymentId}`);
  },
};

// ---------------- Mercado Pago ----------------

const MP_API = "https://api.mercadopago.com";

type MpPayment = {
  id: number;
  status: string;
  status_detail?: string;
  external_reference?: string;
  transaction_amount?: number;
  payment_method_id?: string;
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string } };
  date_of_expiration?: string;
};

async function mpFetch<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
  const res = await fetch(`${MP_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env().MP_ACCESS_TOKEN}`,
      "Content-Type": "application/json",
      ...(init.idempotencyKey ? { "X-Idempotency-Key": init.idempotencyKey } : {}),
      ...init.headers,
    },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Mercado Pago ${init.method ?? "GET"} ${path} -> ${res.status}: ${text.slice(0, 500)}`);
    if (res.status >= 400 && res.status < 500) {
      console.warn(`[mercadopago] ${err.message}`);
      throw Object.assign(new PaymentInputError(explainMpError(res.status, text)), { cause: err, status: res.status });
    }
    throw err;
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/** Traduz os erros 4xx mais comuns da API em algo que o cliente (e você, testando) entenda. */
function explainMpError(status: number, text: string) {
  const t = text.toLowerCase();
  if (status === 401 || t.includes("unauthorized") || t.includes("invalid access token"))
    return "Mercado Pago recusou as credenciais do servidor (MP_ACCESS_TOKEN inválido).";
  if (t.includes("invalid users involved") || t.includes("collector") || t.includes("payer email forbidden"))
    return "O e-mail do pagador não pode ser o mesmo da conta que recebe o pagamento. Use outro e-mail.";
  if (t.includes("card_token") || t.includes("card token") || t.includes("token"))
    return "Cartão não reconhecido. Se estiver testando: MP_PUBLIC_KEY e MP_ACCESS_TOKEN precisam ser da mesma aplicação e do mesmo ambiente (as duas de teste ou as duas de produção).";
  if (t.includes("test user") || t.includes("live credentials") || t.includes("sandbox"))
    return "Credenciais de teste e de produção misturadas. Use as duas de teste ou as duas de produção.";
  try {
    const j = JSON.parse(text) as { message?: string; cause?: { description?: string }[] };
    const detail = j.cause?.[0]?.description ?? j.message;
    if (detail) return `Mercado Pago recusou o pagamento: ${detail}`;
  } catch {
    /* corpo não é JSON */
  }
  return "Pagamento recusado pelo Mercado Pago.";
}

function notificationUrl() {
  // O Mercado Pago só aceita URL pública HTTPS; em localhost use um túnel (cloudflared/ngrok) se quiser o webhook.
  const url = `${env().APP_URL}/api/webhooks/payment`;
  return url.startsWith("https://") ? url : undefined;
}

/** Manifest oficial: `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` assinado com a chave secreta do webhook. */
export function verifyMercadoPagoSignature(secret: string, headers: Headers, dataId: string) {
  const sig = headers.get("x-signature") ?? "";
  const requestId = headers.get("x-request-id") ?? "";
  const parts = Object.fromEntries(
    sig.split(",").map((p) => {
      const [k, ...v] = p.trim().split("=");
      return [k, v.join("=")];
    }),
  );
  if (!parts.ts || !parts.v1) return false;
  // tolerância de 10 min contra replay
  const tsMs = Number(parts.ts) < 1e12 ? Number(parts.ts) * 1000 : Number(parts.ts);
  if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 10 * 60_000) return false;
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  let manifest = `id:${id};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${parts.ts};`;
  return safeEqual(parts.v1, hmacHex(secret, manifest));
}

function toPaymentData(p: MpPayment, method: "pix" | "card"): PaymentData {
  const td = p.point_of_interaction?.transaction_data;
  return {
    method,
    mp_payment_id: String(p.id),
    status: p.status,
    status_detail: p.status_detail,
    pix_qr_code: td?.qr_code,
    pix_qr_code_base64: td?.qr_code_base64,
    ticket_url: td?.ticket_url,
    expires_at: p.date_of_expiration,
  };
}

const mercadopago: PaymentProvider = {
  name: "mercadopago",

  async pay(order, payload) {
    const parsed = brickSchema.safeParse(payload);
    if (!parsed.success) throw new PaymentInputError("Dados de pagamento inválidos.");
    const { paymentType, formData } = parsed.data;
    const payerEmail = formData.payer?.email ?? order.email;
    const base = {
      transaction_amount: order.amount_cents / 100, // valor SEMPRE do banco
      description: description(order),
      external_reference: order.id,
      notification_url: notificationUrl(),
      statement_descriptor: "RETROAVATAR",
      metadata: { order_id: order.id },
    };

    let body: Record<string, unknown>;
    let method: "pix" | "card";
    if (paymentType === "bank_transfer" && formData.payment_method_id === "pix") {
      method = "pix";
      body = {
        ...base,
        payment_method_id: "pix",
        date_of_expiration: new Date(Date.now() + 30 * 60_000).toISOString().replace("Z", "+00:00"),
        payer: {
          email: payerEmail,
          first_name: formData.payer?.first_name,
          last_name: formData.payer?.last_name,
          identification: formData.payer?.identification,
        },
      };
    } else if (CARD_TYPES.has(paymentType) && formData.token) {
      method = "card";
      body = {
        ...base,
        token: formData.token,
        issuer_id: formData.issuer_id,
        payment_method_id: formData.payment_method_id,
        installments: Math.min(Math.max(formData.installments ?? 1, 1), 12),
        payer: { email: payerEmail, identification: formData.payer?.identification },
      };
    } else {
      throw new PaymentInputError("Forma de pagamento não aceita. Use Pix ou cartão.");
    }

    const p = await mpFetch<MpPayment>("/v1/payments", {
      method: "POST",
      idempotencyKey: `${order.id}-${crypto.randomUUID()}`,
      body: JSON.stringify(body),
    });
    if (p.external_reference !== order.id) throw new Error("Resposta do Mercado Pago não confere com o pedido.");
    const amountOk = Math.round((p.transaction_amount ?? 0) * 100) >= order.amount_cents;
    return { paymentId: `mp_${p.id}`, approved: p.status === "approved" && amountOk, data: toPaymentData(p, method) };
  },

  async handleWebhook({ rawBody, headers, url }) {
    let body: { type?: string; data?: { id?: string | number } } = {};
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      /* algumas notificações vêm só na query string */
    }
    const type = body.type ?? url.searchParams.get("type") ?? url.searchParams.get("topic");
    const dataId = String(url.searchParams.get("data.id") ?? body.data?.id ?? "");
    if (!dataId) return { kind: "ignored" };
    if (!verifyMercadoPagoSignature(env().MP_WEBHOOK_SECRET!, headers, dataId)) throw new InvalidSignature();
    if (type !== "payment") return { kind: "ignored" };
    // Nunca confiar no corpo do webhook: consultar o pagamento na API.
    let p: MpPayment;
    try {
      p = await mpFetch<MpPayment>(`/v1/payments/${encodeURIComponent(dataId)}`);
    } catch (err) {
      // Notificação de teste do painel ("Simular notificação") ou pagamento de outra conta: não existe aqui.
      // Responder 200 para o Mercado Pago não ficar reenviando.
      if ((err as { status?: number }).status === 404) {
        console.info(`[webhook/pagamento] pagamento ${dataId} não encontrado no Mercado Pago (teste do painel?): ignorado`);
        return { kind: "ignored" };
      }
      throw err;
    }
    if (!p.external_reference) return { kind: "ignored" };
    return {
      kind: "payment",
      orderId: p.external_reference,
      paymentId: `mp_${p.id}`,
      approved: p.status === "approved",
      // devolvido no painel do Mercado Pago ou contestado no cartão (devolução parcial continua "approved")
      refunded: p.status === "refunded" || p.status === "charged_back",
      amountCents: Math.round((p.transaction_amount ?? 0) * 100),
    };
  },

  async refund(paymentId, orderId) {
    await mpFetch(`/v1/payments/${encodeURIComponent(paymentId.replace(/^mp_/, ""))}/refunds`, {
      method: "POST",
      idempotencyKey: `refund-${orderId}`,
      body: "{}",
    });
  },
};

export function payments(): PaymentProvider {
  return env().PAYMENT_PROVIDER === "mercadopago" ? mercadopago : mock;
}

import { getOrder } from "@/lib/db/orders";
import { alertOps } from "@/lib/notify";
import { InvalidSignature, payments } from "@/lib/payments";
import { onPaymentApproved, onPaymentRefunded } from "@/lib/orders-service";

/**
 * Webhook do gateway. Assinatura validada, status confirmado na API do gateway
 * e idempotente (o mesmo pagamento nunca dispara duas GPUs).
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  let result;
  try {
    result = await payments().handleWebhook({ rawBody, headers: req.headers, url: new URL(req.url) });
  } catch (err) {
    if (err instanceof InvalidSignature) return new Response("assinatura inválida", { status: 401 });
    console.error("[webhook/pagamento] erro", err);
    return new Response("erro", { status: 500 }); // o gateway tenta de novo
  }
  if (result.kind === "payment" && result.refunded) {
    await onPaymentRefunded(result.orderId, result.paymentId);
    return new Response("ok");
  }
  if (result.kind !== "payment" || !result.approved) return new Response("ok");

  const order = await getOrder(result.orderId).catch(() => null);
  if (!order) return new Response("ok");
  if (result.amountCents !== undefined && result.amountCents < order.amount_cents) {
    await alertOps(`Pagamento ${result.paymentId} do pedido ${order.id} com valor menor que o esperado: ignorado.`);
    return new Response("ok");
  }
  await onPaymentApproved(order.id, result.paymentId);
  return new Response("ok");
}

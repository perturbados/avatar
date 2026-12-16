import { env } from "@/lib/env";
import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { mockWebhookSignature } from "@/lib/payments";

/**
 * Só no modo simulado (PAYMENT_PROVIDER=mock): finge que o banco confirmou o Pix,
 * chamando o webhook real com assinatura válida. Em produção responde 404.
 */
export async function POST(_req: Request, ctx: RouteContext<"/api/orders/[id]/simulate-pix">) {
  if (env().PAYMENT_PROVIDER !== "mock" || env().NODE_ENV === "production") return error(404, "not found");
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = await getOrder(id).catch(() => null);
  if (!order || order.user_id !== user.id || !order.payment_data?.mp_payment_id) return error(404, "Pedido não encontrado.");
  const body = JSON.stringify({ order_id: order.id, payment_id: order.payment_data.mp_payment_id, status: "approved" });
  const res = await fetch(`${env().APP_URL}/api/webhooks/payment`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": mockWebhookSignature(body) },
    body,
  });
  return json({ ok: res.ok }, res.ok ? 200 : 502);
}

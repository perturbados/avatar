import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { PaymentInputError } from "@/lib/payments";
import { payOrder } from "@/lib/orders-service";

/** Recebe o formData do Payment Brick (ou { method } no modo simulado) e cria o pagamento. */
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/pay">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = await getOrder(id).catch(() => null);
  if (!order || order.user_id !== user.id) return error(404, "Pedido não encontrado.");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return error(400, "JSON inválido.");
  }
  try {
    const r = await payOrder(order, body);
    return json({ approved: r.approved, payment: r.data });
  } catch (err) {
    if (err instanceof PaymentInputError) return error(422, err.message);
    console.error(`[api/pay ${id}]`, err);
    return error(502, "Falha ao processar o pagamento. Tente novamente.");
  }
}

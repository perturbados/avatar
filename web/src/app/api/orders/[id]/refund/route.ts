import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, requestRefund } from "@/lib/orders-service";

/** Desistência: devolve o valor pelo Mercado Pago se nenhuma imagem desta compra foi gerada (até 7 dias). */
export async function POST(_req: Request, ctx: RouteContext<"/api/orders/[id]/refund">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = await getOrder(id).catch(() => null);
  if (!order || order.user_id !== user.id) return error(404, "Pedido não encontrado.");
  try {
    await requestRefund(order, user);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(403, err.message);
    console.error(`[api/refund ${id}]`, err);
    return error(500, "Não foi possível fazer o reembolso agora. Tente de novo ou fale com a gente pelo e-mail.");
  }
}

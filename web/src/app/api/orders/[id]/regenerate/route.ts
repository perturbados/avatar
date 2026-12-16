import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { canView, regenerate } from "@/lib/orders-service";

/** Nova geração grátis (1 por pedido concluído). */
export async function POST(_req: Request, ctx: RouteContext<"/api/orders/[id]/regenerate">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = await getOrder(id).catch(() => null);
  if (!order || !canView(order, user)) return error(404, "Pedido não encontrado.");
  try {
    await regenerate(id);
    return json({ ok: true });
  } catch (err) {
    return error(409, (err as Error).message);
  }
}

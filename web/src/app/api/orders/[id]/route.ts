import { getUser } from "@/lib/auth";
import { getOrder } from "@/lib/db/orders";
import { error, json } from "@/lib/http";
import { canView, toPublic } from "@/lib/orders-service";

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(_req: Request, ctx: RouteContext<"/api/orders/[id]">) {
  const { id } = await ctx.params;
  const user = await getUser();
  if (!user) return error(401, "Faça login com sua conta Perturbados.");
  const order = UUID.test(id) ? await getOrder(id) : null;
  // 404 também quando não é o dono: não revela que o pedido existe
  if (!order || !canView(order, user)) return error(404, "Pedido não encontrado.");
  return json(await toPublic(order, user));
}

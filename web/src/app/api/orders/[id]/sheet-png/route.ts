import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, requestSheetCutout } from "@/lib/orders-service";

const UUID = /^[0-9a-f-]{36}$/i;

/** Pede o personagem da ficha (T-pose) sem o cenário, em PNG. Pronto: "ready"; senão começa a gerar. */
export async function POST(_req: Request, ctx: RouteContext<"/api/orders/[id]/sheet-png">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = UUID.test(id) ? await getOrder(id).catch(() => null) : null;
  if (!order || order.user_id !== user.id) return error(404, "Pedido não encontrado.");
  try {
    const state = await requestSheetCutout(order, user);
    return json({ state }, state === "ready" ? 200 : 202);
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(403, err.message);
    console.error(`[api/orders ${id}] png da ficha`, err);
    return error(500, "Não foi possível gerar o PNG do personagem.");
  }
}

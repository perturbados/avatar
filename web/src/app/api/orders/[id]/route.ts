import { z } from "zod";
import { getUser } from "@/lib/auth";
import { ORDER_NAME_MAX_CHARS } from "@/lib/catalog";
import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, canView, deletePendingOrder, renameOrder, toPublic } from "@/lib/orders-service";

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(_req: Request, ctx: RouteContext<"/api/orders/[id]">) {
  const { id } = await ctx.params;
  const user = await getUser();
  if (!user) return error(401, "Faça login com sua conta Perturbados.");
  const order = UUID.test(id) ? await getOrder(id) : null;
  // 404 também quando não é o dono: não revela que o pedido existe
  if (!order || !canView(order, user)) return error(404, "Pedido não encontrado.");
  // apagado pelo cliente antes de pagar: para ele, deixa de existir
  if (order.deleted_at && order.status === "pending") return error(404, "Pedido não encontrado.");
  return json(await toPublic(order, user));
}

const renameBody = z.object({ name: z.string().max(ORDER_NAME_MAX_CHARS * 2).nullable() });

/** Muda o nome do personagem (vazio ou null tira o nome). */
export async function PATCH(req: Request, ctx: RouteContext<"/api/orders/[id]">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = UUID.test(id) ? await getOrder(id).catch(() => null) : null;
  if (!order || order.user_id !== user.id) return error(404, "Pedido não encontrado.");
  const parsed = renameBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(422, `Use no máximo ${ORDER_NAME_MAX_CHARS} caracteres no nome.`);
  try {
    await renameOrder(order, user, parsed.data.name);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof UserError) return error(422, err.message);
    if (err instanceof ForbiddenError) return error(403, err.message);
    console.error(`[api/orders ${id}] renomear`, err);
    return error(500, "Não foi possível mudar o nome.");
  }
}

/** Apaga um pedido que ainda não foi pago (o cliente entrou no pagamento e desistiu). */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/orders/[id]">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = UUID.test(id) ? await getOrder(id).catch(() => null) : null;
  if (!order || order.user_id !== user.id) return error(404, "Pedido não encontrado.");
  try {
    await deletePendingOrder(order, user);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(403, err.message);
    console.error(`[api/orders ${id}] apagar`, err);
    return error(500, "Não foi possível apagar o pedido.");
  }
}

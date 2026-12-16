import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, createCreditsOrder } from "@/lib/orders-service";

/** Cria a cobrança de +3 imagens para este personagem (o dono do projeto recebe na hora, sem pagar). */
export async function POST(_req: Request, ctx: RouteContext<"/api/orders/[id]/credits">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const parent = await getOrder(id).catch(() => null);
  if (!parent || parent.user_id !== user.id) return error(404, "Pedido não encontrado.");
  try {
    return json(await createCreditsOrder(user, parent), 201);
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(err.message.startsWith("Muitos") ? 429 : 403, err.message);
    console.error(`[api/credits ${id}]`, err);
    return error(500, "Não foi possível criar a cobrança.");
  }
}

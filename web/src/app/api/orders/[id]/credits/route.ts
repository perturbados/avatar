import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, createCreditsOrder } from "@/lib/orders-service";

/** Cria a cobrança de um pacote de poses extras para este personagem. Devolve o id do novo pedido. */
export async function POST(_req: Request, ctx: RouteContext<"/api/orders/[id]/credits">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const parent = await getOrder(id).catch(() => null);
  if (!parent || parent.user_id !== user.id) return error(404, "Pedido não encontrado.");
  try {
    return json({ id: await createCreditsOrder(user, parent) }, 201);
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(err.message.startsWith("Muitos") ? 429 : 403, err.message);
    console.error(`[api/credits ${id}]`, err);
    return error(500, "Não foi possível criar a cobrança.");
  }
}

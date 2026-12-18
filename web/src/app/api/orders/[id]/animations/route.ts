import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, createAnimationsOrder } from "@/lib/orders-service";

const UUID = /^[0-9a-f-]{36}$/i;

/** Cria a cobrança das animações escolhidas para este personagem (o dono do projeto recebe na hora, sem pagar). */
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/animations">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const parent = UUID.test(id) ? await getOrder(id).catch(() => null) : null;
  if (!parent || parent.user_id !== user.id) return error(404, "Pedido não encontrado.");
  const body = (await req.json().catch(() => null)) as { animations?: unknown } | null;
  try {
    return json(await createAnimationsOrder(user, parent, body?.animations), 201);
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(err.message.startsWith("Muitos") ? 429 : 403, err.message);
    console.error(`[api/animations ${id}]`, err);
    return error(500, "Não foi possível criar a cobrança.");
  }
}

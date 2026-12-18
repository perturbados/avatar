import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, createModelOrder } from "@/lib/orders-service";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * "Transformar em 3D": cria a cobrança do personagem 3D feito a partir de uma imagem deste personagem
 * (body.source = "sheet" para a ficha, ou o id da imagem). Se já existe, devolve o mesmo pedido.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/model">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const parent = UUID.test(id) ? await getOrder(id).catch(() => null) : null;
  if (!parent || parent.user_id !== user.id) return error(404, "Pedido não encontrado.");
  const body = (await req.json().catch(() => null)) as { source?: unknown } | null;
  try {
    return json(await createModelOrder(user, parent, body?.source), 201);
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(err.message.startsWith("Muitos") ? 429 : 403, err.message);
    console.error(`[api/orders ${id}] personagem 3D`, err);
    return error(500, "Não foi possível criar a cobrança.");
  }
}

import { z } from "zod";
import { ASPECTS, CUSTOM_POSE_MAX_CHARS } from "@/lib/catalog";
import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, requestCustomPose } from "@/lib/orders-service";

const body = z.object({
  prompt: z.string().min(1).max(CUSTOM_POSE_MAX_CHARS * 2),
  aspect: z.enum(ASPECTS).default("portrait"),
});

/** Gera uma pose nova a partir da descrição do cliente (gasta 1 crédito; falha devolve o crédito). */
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/poses">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = await getOrder(id).catch(() => null);
  if (!order || order.user_id !== user.id) return error(404, "Pedido não encontrado.");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(422, "Descreva a pose ou a cena.");
  try {
    const requestId = await requestCustomPose(order, user, parsed.data.prompt, parsed.data.aspect);
    return json({ id: requestId }, 201);
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(403, err.message);
    console.error(`[api/poses ${id}]`, err);
    return error(500, "Não foi possível gerar a pose.");
  }
}

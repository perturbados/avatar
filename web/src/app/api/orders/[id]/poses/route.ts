import { z } from "zod";
import { ASPECTS, BACKGROUND_MAX_CHARS, CUSTOM_POSE_MAX_CHARS, LOOKS, OUTFIT_TEXT_MAX_CHARS } from "@/lib/catalog";
import { getOrder } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, requestCustomPose } from "@/lib/orders-service";

const body = z.object({
  prompt: z.string().min(1).max(CUSTOM_POSE_MAX_CHARS * 2),
  background: z.string().max(BACKGROUND_MAX_CHARS * 2).default(""),
  look: z.enum(LOOKS).default("current"),
  outfit_text: z.string().max(OUTFIT_TEXT_MAX_CHARS * 2).optional(),
  aspect: z.enum(ASPECTS).default("portrait"),
  partner_order_id: z.string().uuid().optional(),
  /** false: personagem e cenário numa geração só (o cenário pode ficar na frente dele; sem PNG). */
  separate: z.boolean().default(true),
});

/** Gera uma imagem do pacote: pose, fundo, roupa e formato (gasta 1 crédito; falha devolve o crédito). */
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/poses">) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = await getOrder(id).catch(() => null);
  if (!order || order.user_id !== user.id) return error(404, "Pedido não encontrado.");
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(422, "Pedido inválido: confira a pose, o fundo, a roupa e o formato.");
  try {
    const d = parsed.data;
    const requestId = await requestCustomPose(order, user, {
      prompt: d.prompt,
      background: d.background,
      look: d.look,
      outfitText: d.outfit_text,
      aspect: d.aspect,
      partnerOrderId: d.partner_order_id,
      separate: d.separate,
    });
    return json({ id: requestId }, 201);
  } catch (err) {
    if (err instanceof UserError) return error(409, err.message);
    if (err instanceof ForbiddenError) return error(403, err.message);
    console.error(`[api/poses ${id}]`, err);
    return error(500, "Não foi possível gerar a imagem.");
  }
}

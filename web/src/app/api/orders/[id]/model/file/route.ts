import { getOrder } from "@/lib/db/orders";
import { error, requireUser } from "@/lib/http";
import { canView } from "@/lib/orders-service";
import { keys, storage } from "@/lib/storage";

const UUID = /^[0-9a-f-]{36}$/i;
const NAME = /^[a-z0-9_-]{1,40}$/;

/**
 * GLB do modelo 3D servido pelo próprio site, para o visualizador e a gravação do vídeo (o WebGL só lê arquivos
 * do mesmo endereço ou com CORS). ?k=model | animated | <compra>:<animação>. Só o dono do pedido (ou admin).
 */
export async function GET(req: Request, ctx: RouteContext<"/api/orders/[id]/model/file">) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const order = UUID.test(id) ? await getOrder(id).catch(() => null) : null;
  if (!order || order.kind !== "character" || !canView(order, user)) return error(404, "Pedido não encontrado.");
  const attempt = order.model_attempt;
  if (!attempt || order.model_status !== "ready") return error(404, "Modelo 3D não encontrado.");
  const k = new URL(req.url).searchParams.get("k") ?? "";
  let key: string;
  if (k === "model") key = keys.model(order.id, attempt);
  else if (k === "animated") key = keys.modelAnimated(order.id, attempt);
  else {
    const [purchase, anim] = k.split(":");
    if (!UUID.test(purchase ?? "") || !NAME.test(anim ?? "")) return error(400, "Arquivo inválido.");
    const p = await getOrder(purchase).catch(() => null);
    if (!p || p.parent_id !== order.id || p.status !== "completed" || !p.animations?.includes(anim as never))
      return error(404, "Animação não encontrada.");
    key = keys.animation(order.id, purchase, anim);
  }
  const buf = await (await storage()).get(key);
  if (!buf) return error(404, "Arquivo não encontrado.");
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "model/gltf-binary",
      "Content-Length": String(buf.length),
      "Cache-Control": "private, max-age=3600",
    },
  });
}

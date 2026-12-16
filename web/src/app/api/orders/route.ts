import { z } from "zod";
import { env } from "@/lib/env";
import { ORDER_NAME_MAX_CHARS, OUTFITS, PACKAGES } from "@/lib/catalog";
import { listByUser } from "@/lib/db/orders";
import { error, json, requireUser } from "@/lib/http";
import { ForbiddenError, UserError, createOrder, sniffImage, toPublic } from "@/lib/orders-service";

const fields = z.object({
  package: z.enum(PACKAGES).default("basic"),
  outfit: z.enum(OUTFITS).default("auto"),
  free: z.enum(["true", "false"]).optional(),
  consent: z.literal("true"),
  name: z.string().max(ORDER_NAME_MAX_CHARS * 2).optional(),
});

/** Lista os pedidos do usuário logado. */
export async function GET() {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const orders = await listByUser(user.id);
  return json({ orders: await Promise.all(orders.map((o) => toPublic(o, user, { details: false }))) });
}

/** Cria um pedido (multipart: image, package, outfit, consent, free). */
export async function POST(req: Request) {
  const user = await requireUser({ mutating: true });
  if (user instanceof Response) return user;

  // recusa antes de ler o corpo (evita carregar uploads gigantes na memória)
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (!declared || declared > env().MAX_UPLOAD_MB * 1024 * 1024 + 64 * 1024) {
    return error(413, `A foto deve ter no máximo ${env().MAX_UPLOAD_MB} MB.`);
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return error(400, "Envie o formulário como multipart/form-data.");
  }
  const parsed = fields.safeParse(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")));
  if (!parsed.success) return error(422, "Dados do pedido inválidos (pacote, roupa e consentimento são obrigatórios).");
  const file = form.get("image");
  if (!(file instanceof File)) return error(422, "Envie uma foto.");
  if (file.size > env().MAX_UPLOAD_MB * 1024 * 1024) return error(413, `A foto deve ter no máximo ${env().MAX_UPLOAD_MB} MB.`);
  const buf = Buffer.from(await file.arrayBuffer());
  const ext = sniffImage(buf);
  if (!ext) return error(415, "Formato não suportado. Use JPG, PNG ou WEBP.");

  try {
    const id = await createOrder({
      user,
      name: parsed.data.name,
      package: parsed.data.package,
      outfit: parsed.data.outfit,
      free: parsed.data.free === "true",
      image: buf,
      imageExt: ext,
    });
    return json({ id }, 201);
  } catch (err) {
    if (err instanceof ForbiddenError) return error(err.message.startsWith("Muitos") ? 429 : 403, err.message);
    if (err instanceof UserError) return error(422, err.message);
    console.error("[api/orders] erro", err);
    return error(500, "Não foi possível criar o pedido.");
  }
}

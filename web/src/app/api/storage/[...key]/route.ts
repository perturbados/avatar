import path from "node:path";
import type { NextRequest } from "next/server";
import { servedByApp, storage, verifyLocal } from "@/lib/storage";

/**
 * Entrega os arquivos dos drivers local e squarecloud (o R2 usa URLs pré-assinadas próprias).
 * A URL é assinada por HMAC e expira; o conteúdo de uma chave nunca muda, então o cache pode ser longo.
 */

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

export async function GET(req: NextRequest, ctx: RouteContext<"/api/storage/[...key]">) {
  if (!servedByApp()) return new Response("not found", { status: 404 });
  const key = (await ctx.params).key.map(decodeURIComponent).join("/");
  const q = req.nextUrl.searchParams;
  const exp = Number(q.get("exp"));
  const dl = q.get("dl") ?? "";
  if (!verifyLocal("GET", key, exp, q.get("sig") ?? "", dl)) {
    return new Response("assinatura inválida ou expirada", { status: 403 });
  }
  let file: Buffer | null;
  try {
    file = await (await storage()).get(key);
  } catch (err) {
    console.error(`[storage] falha ao ler ${key}`, err);
    return new Response("storage indisponível", { status: 503 });
  }
  if (!file) return new Response("not found", { status: 404 });
  const maxAge = Math.max(0, Math.min(86_400, exp - Math.floor(Date.now() / 1000)));
  const headers: Record<string, string> = {
    "Content-Type": TYPES[path.extname(key).toLowerCase()] ?? "application/octet-stream",
    "Cache-Control": `private, max-age=${maxAge}, immutable`,
  };
  if (dl) headers["Content-Disposition"] = `attachment; filename="${dl.replace(/[^\w.\-]/g, "_")}"`;
  return new Response(new Uint8Array(file), { headers });
}

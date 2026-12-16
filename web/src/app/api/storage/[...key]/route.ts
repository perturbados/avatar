import fs from "node:fs/promises";
import path from "node:path";
import type { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeLocalPath, verifyLocal } from "@/lib/storage";

/**
 * Storage local (STORAGE_DRIVER=local): serve GET e recebe PUT em URLs assinadas por HMAC,
 * imitando as URLs pré-assinadas do R2. Com R2 esta rota fica desativada.
 */

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
};

function parse(req: NextRequest, parts: string[]) {
  const key = parts.map(decodeURIComponent).join("/");
  const q = req.nextUrl.searchParams;
  return { key, exp: Number(q.get("exp")), sig: q.get("sig") ?? "", ct: q.get("ct") ?? "", dl: q.get("dl") ?? "" };
}

export async function GET(req: NextRequest, ctx: RouteContext<"/api/storage/[...key]">) {
  if (env().STORAGE_DRIVER !== "local") return new Response("not found", { status: 404 });
  const { key, exp, sig, dl } = parse(req, (await ctx.params).key);
  if (!verifyLocal("GET", key, exp, sig, dl)) return new Response("assinatura inválida ou expirada", { status: 403 });
  let file: Buffer;
  try {
    file = await fs.readFile(safeLocalPath(key));
  } catch {
    return new Response("not found", { status: 404 });
  }
  const headers: Record<string, string> = {
    "Content-Type": TYPES[path.extname(key).toLowerCase()] ?? "application/octet-stream",
    "Cache-Control": "private, max-age=3600",
  };
  if (dl) headers["Content-Disposition"] = `attachment; filename="${dl.replace(/[^\w.\-]/g, "_")}"`;
  return new Response(new Uint8Array(file), { headers });
}

export async function PUT(req: NextRequest, ctx: RouteContext<"/api/storage/[...key]">) {
  if (env().STORAGE_DRIVER !== "local") return new Response("not found", { status: 404 });
  const { key, exp, sig, ct } = parse(req, (await ctx.params).key);
  if (!verifyLocal("PUT", key, exp, sig, ct)) return new Response("assinatura inválida ou expirada", { status: 403 });
  const body = Buffer.from(await req.arrayBuffer());
  if (body.length > 200 * 1024 * 1024) return new Response("arquivo grande demais", { status: 413 });
  const p = safeLocalPath(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, body);
  return new Response(null, { status: 200 });
}

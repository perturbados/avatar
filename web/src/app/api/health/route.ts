import { connection } from "next/server";
import { db } from "@/lib/db/client";
import { storage } from "@/lib/storage";

/** Saúde do app: banco e storage (no Square Cloud Blob, confere a chave e obtém as credenciais S3). */
export async function GET() {
  await connection();
  const status = { ok: true, db: true, storage: true };
  try {
    await (await db()).all("select 1 as ok");
  } catch (err) {
    console.error("[health] banco indisponível:", (err as Error).message);
    status.db = false;
  }
  try {
    await storage();
  } catch (err) {
    console.error("[health] storage indisponível:", (err as Error).message);
    status.storage = false;
  }
  status.ok = status.db && status.storage;
  return Response.json(status, { status: status.ok ? 200 : 503 });
}

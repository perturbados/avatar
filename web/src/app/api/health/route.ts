import { connection } from "next/server";
import { db } from "@/lib/db/client";

export async function GET() {
  await connection();
  try {
    await (await db()).all("select 1 as ok");
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}

import { env } from "@/lib/env";
import { callbackSchema } from "@/lib/pipeline";
import { onPipelineCallback } from "@/lib/orders-service";
import { verifyPipelineSignature } from "@/lib/signature";

/** Callbacks do pipeline (Modal). Contrato: docs/contrato-pipeline.md. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyPipelineSignature(env().PIPELINE_SHARED_SECRET, raw, req.headers.get("x-signature"))) {
    return new Response("assinatura inválida", { status: 401 });
  }
  let data;
  try {
    data = callbackSchema.parse(JSON.parse(raw));
  } catch (err) {
    console.warn("[webhook/pipeline] corpo inválido", err);
    return new Response("corpo inválido", { status: 422 });
  }
  try {
    await onPipelineCallback(data);
    return new Response("ok");
  } catch (err) {
    console.error("[webhook/pipeline] erro", err);
    return new Response("erro", { status: 500 });
  }
}

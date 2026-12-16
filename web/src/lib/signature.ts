import "server-only";
import crypto from "node:crypto";

/** HMAC-SHA256 em hex. */
export function hmacHex(secret: string, data: string | Buffer) {
  return crypto.createHmac("sha256", secret).update(data).digest("hex");
}

/** Comparação em tempo constante de duas strings hex/ascii. */
export function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Valida o header `X-Signature: sha256=<hex>` dos callbacks do pipeline. */
export function verifyPipelineSignature(secret: string, rawBody: string, header: string | null) {
  if (!header?.startsWith("sha256=")) return false;
  return safeEqual(header.slice(7), hmacHex(secret, rawBody));
}

export function signPipelineBody(secret: string, rawBody: string) {
  return `sha256=${hmacHex(secret, rawBody)}`;
}

/** Bearer token em tempo constante. */
export function verifyBearer(secret: string, header: string | null) {
  if (!header?.startsWith("Bearer ")) return false;
  return safeEqual(header.slice(7), secret);
}

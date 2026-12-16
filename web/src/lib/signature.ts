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

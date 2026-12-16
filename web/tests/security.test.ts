import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.APP_SECRET = "test-app-secret-0123456789";
  process.env.DATA_DIR = "/tmp/retro-avatar-test";
});

const hmac = (secret: string, data: string) => crypto.createHmac("sha256", secret).update(data).digest("hex");

describe("assinatura do webhook do Mercado Pago", async () => {
  const { verifyMercadoPagoSignature } = await import("@/lib/payments");
  const secret = "mp-secret";
  const ts = String(Date.now());
  const headers = (v1: string, t = ts) => new Headers({ "x-signature": `ts=${t},v1=${v1}`, "x-request-id": "req-1" });

  it("aceita a assinatura oficial (manifest id;request-id;ts)", () => {
    const v1 = hmac(secret, `id:123456;request-id:req-1;ts:${ts};`);
    expect(verifyMercadoPagoSignature(secret, headers(v1), "123456")).toBe(true);
  });
  it("recusa assinatura de outro pagamento", () => {
    const v1 = hmac(secret, `id:999;request-id:req-1;ts:${ts};`);
    expect(verifyMercadoPagoSignature(secret, headers(v1), "123456")).toBe(false);
  });
  it("recusa timestamp antigo (replay)", () => {
    const old = String(Date.now() - 60 * 60_000);
    const v1 = hmac(secret, `id:123456;request-id:req-1;ts:${old};`);
    expect(verifyMercadoPagoSignature(secret, headers(v1, old), "123456")).toBe(false);
  });
  it("recusa header ausente ou malformado", () => {
    expect(verifyMercadoPagoSignature(secret, new Headers(), "1")).toBe(false);
    expect(verifyMercadoPagoSignature(secret, new Headers({ "x-signature": "lixo" }), "1")).toBe(false);
  });
});

describe("assinatura dos callbacks do pipeline", async () => {
  const { verifyPipelineSignature, signPipelineBody } = await import("@/lib/signature");
  it("aceita corpo assinado e recusa corpo alterado", () => {
    const body = JSON.stringify({ order_id: "x", event: "completed" });
    const sig = signPipelineBody("segredo-do-pipeline", body);
    expect(verifyPipelineSignature("segredo-do-pipeline", body, sig)).toBe(true);
    expect(verifyPipelineSignature("segredo-do-pipeline", body + " ", sig)).toBe(false);
    expect(verifyPipelineSignature("outro-segredo", body, sig)).toBe(false);
    expect(verifyPipelineSignature("segredo-do-pipeline", body, null)).toBe(false);
  });
});

describe("URLs assinadas do storage local", async () => {
  const { signLocal, verifyLocal, safeLocalPath } = await import("@/lib/storage");
  const exp = Math.floor(Date.now() / 1000) + 60;
  it("só vale para o mesmo método, chave e prazo", () => {
    const sig = signLocal("GET", "outputs/a/model.glb", exp);
    expect(verifyLocal("GET", "outputs/a/model.glb", exp, sig)).toBe(true);
    expect(verifyLocal("PUT", "outputs/a/model.glb", exp, sig)).toBe(false);
    expect(verifyLocal("GET", "outputs/b/model.glb", exp, sig)).toBe(false);
    expect(verifyLocal("GET", "outputs/a/model.glb", exp + 1, sig)).toBe(false);
    expect(verifyLocal("GET", "outputs/a/model.glb", exp, sig + "x")).toBe(false);
  });
  it("expira", () => {
    const past = Math.floor(Date.now() / 1000) - 1;
    expect(verifyLocal("GET", "k", past, signLocal("GET", "k", past))).toBe(false);
  });
  it("bloqueia path traversal", () => {
    expect(() => safeLocalPath("../app.db")).toThrow();
    expect(() => safeLocalPath("outputs/../../etc/passwd")).toThrow();
  });
});

describe("detecção do tipo real da imagem", async () => {
  const { sniffImage } = await import("@/lib/orders-service");
  it("reconhece JPG, PNG e WEBP pelos bytes, não pela extensão", () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("jpg");
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe("png");
    expect(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(sniffImage(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
  });
});

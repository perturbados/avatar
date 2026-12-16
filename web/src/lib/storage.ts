import "server-only";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";

/**
 * Storage de arquivos com dois drivers:
 * - r2: Cloudflare R2 (API S3) com URLs pré-assinadas;
 * - local: disco em DATA_DIR/storage, servido pela própria aplicação em /api/storage/<chave>
 *   com URLs assinadas por HMAC (mesmo formato de uso que o R2).
 *
 * O pipeline nunca recebe credenciais: só URLs pré-assinadas (docs/contrato-pipeline.md).
 */
export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  presignGet(key: string, expiresSec: number, opts?: { downloadName?: string }): Promise<string>;
  presignPut(key: string, contentType: string, expiresSec: number): Promise<string>;
}

// ---------- local ----------

export function localRoot() {
  return path.resolve(env().DATA_DIR, "storage");
}

export function safeLocalPath(key: string) {
  const root = localRoot();
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("chave inválida");
  return full;
}

export function signLocal(method: "GET" | "PUT", key: string, exp: number, extra = "") {
  return crypto.createHmac("sha256", env().APP_SECRET).update(`${method}\n${key}\n${exp}\n${extra}`).digest("hex");
}

export function verifyLocal(method: "GET" | "PUT", key: string, exp: number, sig: string, extra = "") {
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return false;
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;
  const expected = Buffer.from(signLocal(method, key, exp, extra), "hex");
  const got = Buffer.from(sig, "hex");
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

const localStorage: Storage = {
  async put(key, body) {
    const p = safeLocalPath(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, body);
  },
  async get(key) {
    try {
      return await fs.readFile(safeLocalPath(key));
    } catch {
      return null;
    }
  },
  async delete(key) {
    await fs.rm(safeLocalPath(key), { force: true });
  },
  async deletePrefix(prefix) {
    await fs.rm(safeLocalPath(prefix.replace(/\/$/, "")), { recursive: true, force: true });
  },
  async presignGet(key, expiresSec, opts) {
    const exp = Math.floor(Date.now() / 1000) + expiresSec;
    const dl = opts?.downloadName ?? "";
    const q = new URLSearchParams({ exp: String(exp), sig: signLocal("GET", key, exp, dl) });
    if (dl) q.set("dl", dl);
    return `${env().APP_URL}/api/storage/${key}?${q}`;
  },
  async presignPut(key, contentType, expiresSec) {
    const exp = Math.floor(Date.now() / 1000) + expiresSec;
    const q = new URLSearchParams({ exp: String(exp), sig: signLocal("PUT", key, exp, contentType), ct: contentType });
    return `${env().APP_URL}/api/storage/${key}?${q}`;
  },
};

// ---------- R2 ----------

async function createR2(): Promise<Storage> {
  const e = env();
  const s3 = await import("@aws-sdk/client-s3");
  const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
  const client = new s3.S3Client({
    region: "auto",
    endpoint: `https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: e.R2_ACCESS_KEY_ID!, secretAccessKey: e.R2_SECRET_ACCESS_KEY! },
  });
  const Bucket = e.R2_BUCKET!;
  return {
    async put(Key, Body, ContentType) {
      await client.send(new s3.PutObjectCommand({ Bucket, Key, Body, ContentType }));
    },
    async get(Key) {
      try {
        const r = await client.send(new s3.GetObjectCommand({ Bucket, Key }));
        return Buffer.from(await r.Body!.transformToByteArray());
      } catch {
        return null;
      }
    },
    async delete(Key) {
      await client.send(new s3.DeleteObjectCommand({ Bucket, Key }));
    },
    async deletePrefix(Prefix) {
      let token: string | undefined;
      do {
        const r = await client.send(new s3.ListObjectsV2Command({ Bucket, Prefix, ContinuationToken: token }));
        const objs = (r.Contents ?? []).map((o) => ({ Key: o.Key! }));
        if (objs.length) await client.send(new s3.DeleteObjectsCommand({ Bucket, Delete: { Objects: objs } }));
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
    },
    async presignGet(Key, expiresIn, opts) {
      return getSignedUrl(
        client,
        new s3.GetObjectCommand({
          Bucket,
          Key,
          ResponseContentDisposition: opts?.downloadName ? `attachment; filename="${opts.downloadName}"` : undefined,
        }),
        { expiresIn },
      );
    },
    async presignPut(Key, ContentType, expiresIn) {
      return getSignedUrl(client, new s3.PutObjectCommand({ Bucket, Key, ContentType }), { expiresIn });
    },
  };
}

const g = globalThis as unknown as { __retroStorage?: Promise<Storage> };
export function storage(): Promise<Storage> {
  g.__retroStorage ??= env().STORAGE_DRIVER === "r2" ? createR2() : Promise.resolve(localStorage);
  return g.__retroStorage;
}

// ---------- chaves (docs/contrato-pipeline.md) ----------

export const keys = {
  input: (orderId: string, ext: string) => `inputs/${orderId}/original.${ext}`,
  inputPrefix: (orderId: string) => `inputs/${orderId}/`,
  glb: (orderId: string, attempt: number, style: string) => `outputs/${orderId}/a${attempt}/${style}/model.glb`,
  pose: (orderId: string, attempt: number, style: string, pose: string) =>
    `outputs/${orderId}/a${attempt}/${style}/poses/${pose}.png`,
};

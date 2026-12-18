import "server-only";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";

/**
 * Storage de arquivos com dois drivers:
 * - local: disco em DATA_DIR/storage (desenvolvimento; um novo deploy apaga);
 * - squarecloud: Square Cloud Blob, pelo gateway S3 (bucket `private`, sem URL pública).
 *
 * O navegador recebe URLs da própria aplicação (/api/storage/<chave>), assinadas por HMAC;
 * a rota lê o arquivo do storage e devolve com cache longo.
 *
 * As URLs são estáveis dentro de cada janela de URL_WINDOW_S: a página do pedido consulta o servidor
 * a cada 2 s, e uma URL nova a cada consulta faria o navegador baixar as mesmas imagens de novo
 * (gastando a cota diária de download do Blob).
 */
export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  /** URL para o navegador, válida por pelo menos `expiresSec`. */
  presignGet(key: string, expiresSec: number, opts?: { downloadName?: string }): Promise<string>;
}

const URL_WINDOW_S = 3600;

/** Expiração arredondada para cima até o fim da janela: a mesma URL durante a janela inteira. */
function stableExpiry(expiresSec: number) {
  const now = Math.floor(Date.now() / 1000);
  return Math.ceil((now + expiresSec) / URL_WINDOW_S) * URL_WINDOW_S;
}

// ---------- URLs assinadas pela aplicação ----------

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

function appSignedUrl(key: string, expiresSec: number, downloadName?: string) {
  const exp = stableExpiry(expiresSec);
  const dl = downloadName ?? "";
  const q = new URLSearchParams({ exp: String(exp), sig: signLocal("GET", key, exp, dl) });
  if (dl) q.set("dl", dl);
  return `${env().APP_URL}/api/storage/${key}?${q}`;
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
    return appSignedUrl(key, expiresSec, opts?.downloadName);
  },
};

// ---------- Square Cloud Blob (gateway S3) ----------

type S3Config = {
  endpoint: string;
  region: string;
  bucket: string;
  /** Pasta dentro do bucket (o mesmo bucket pode ter arquivos de outros sistemas). */
  keyPrefix: string;
  credentials: { accessKeyId: string; secretAccessKey: string };
};

async function createS3(cfg: S3Config): Promise<Storage> {
  const s3 = await import("@aws-sdk/client-s3");
  const client = new s3.S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    forcePathStyle: true,
    credentials: cfg.credentials,
  });
  const Bucket = cfg.bucket;
  const full = (key: string) => (cfg.keyPrefix ? `${cfg.keyPrefix}/${key}` : key);
  return {
    async put(key, Body, ContentType) {
      await client.send(new s3.PutObjectCommand({ Bucket, Key: full(key), Body, ContentType }));
    },
    async get(key) {
      try {
        const r = await client.send(new s3.GetObjectCommand({ Bucket, Key: full(key) }));
        return Buffer.from(await r.Body!.transformToByteArray());
      } catch (err) {
        const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
        if (e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404) return null;
        throw err;
      }
    },
    async delete(key) {
      await client.send(new s3.DeleteObjectCommand({ Bucket, Key: full(key) }));
    },
    async deletePrefix(prefix) {
      let token: string | undefined;
      do {
        const r = await client.send(new s3.ListObjectsV2Command({ Bucket, Prefix: full(prefix), ContinuationToken: token }));
        const objs = (r.Contents ?? []).map((o) => ({ Key: o.Key! }));
        if (objs.length) await client.send(new s3.DeleteObjectsCommand({ Bucket, Delete: { Objects: objs } }));
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
    },
    async presignGet(key, expiresSec, opts) {
      return appSignedUrl(key, expiresSec, opts?.downloadName);
    },
  };
}

/**
 * Square Cloud Blob: o par de chaves S3 é derivado da chave da API (escopo blob:read + blob:write).
 * Pode vir pronto nas variáveis SQUARECLOUD_S3_*; senão é buscado uma vez por processo em
 * GET /v1/s3/credentials (limite de 10 consultas por hora por conta).
 */
async function createSquareCloud() {
  const e = env();
  let accessKeyId = e.SQUARECLOUD_S3_ACCESS_KEY_ID;
  let secretAccessKey = e.SQUARECLOUD_S3_SECRET_ACCESS_KEY;
  let endpoint = e.SQUARECLOUD_S3_ENDPOINT;
  if (!accessKeyId || !secretAccessKey) {
    const res = await fetch("https://blob.squarecloud.app/v1/s3/credentials", {
      // sem User-Agent o Cloudflare na frente do Blob responde 403 (erro 1010)
      headers: { Authorization: e.SQUARECLOUD_BLOB_API_KEY!, "User-Agent": "retro-avatar/1.0" },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) {
      const hint =
        res.status === 401
          ? " Confira SQUARECLOUD_BLOB_API_KEY (chave revogada, expirada ou copiada errado)."
          : res.status === 403
            ? " A chave precisa dos escopos blob:read e blob:write, sem restrição de apps."
            : "";
      throw new Error(`Square Cloud Blob recusou a chave (${res.status}): ${text.slice(0, 300)}.${hint}`);
    }
    const data = JSON.parse(text) as {
      response?: { access_key_id?: string; secret_access_key?: string; endpoint?: string; access?: { read?: boolean; write?: boolean } };
    };
    const r = data.response;
    if (!r?.access_key_id || !r.secret_access_key) throw new Error("Square Cloud Blob não devolveu as credenciais S3.");
    if (r.access && (!r.access.read || !r.access.write)) {
      throw new Error("A chave do Square Cloud Blob precisa dos escopos blob:read e blob:write.");
    }
    accessKeyId = r.access_key_id;
    secretAccessKey = r.secret_access_key;
    endpoint = r.endpoint ?? endpoint;
  }
  return createS3({
    endpoint,
    region: "auto",
    bucket: "private",
    keyPrefix: e.SQUARECLOUD_BLOB_PREFIX,
    credentials: { accessKeyId, secretAccessKey },
  });
}

const g = globalThis as unknown as { __retroStorage?: Promise<Storage>; __retroStorageFail?: { at: number; err: unknown } };
/** Depois de uma falha ao iniciar, espera este tempo antes de tentar de novo (a consulta de credenciais tem limite por hora). */
const RETRY_AFTER_MS = 60_000;

export function storage(): Promise<Storage> {
  const fail = g.__retroStorageFail;
  if (!g.__retroStorage && fail && Date.now() - fail.at < RETRY_AFTER_MS) return Promise.reject(fail.err);
  const driver = env().STORAGE_DRIVER;
  g.__retroStorage ??= (
    driver === "squarecloud" ? createSquareCloud() : Promise.resolve(localStorage)
  ).then(
    (st) => {
      g.__retroStorageFail = undefined;
      return st;
    },
    (err) => {
      g.__retroStorage = undefined;
      g.__retroStorageFail = { at: Date.now(), err };
      throw err;
    },
  );
  return g.__retroStorage;
}

// ---------- chaves ----------

export const keys = {
  input: (orderId: string, ext: string) => `inputs/${orderId}/original.${ext}`,
  inputPrefix: (orderId: string) => `inputs/${orderId}/`,
  sheet: (orderId: string, attempt: number) => `outputs/${orderId}/a${attempt}/sheet.png`,
  pose: (orderId: string, attempt: number, pose: string) => `outputs/${orderId}/a${attempt}/poses/${pose}.png`,
  custom: (orderId: string, requestId: string) => `outputs/${orderId}/custom/${requestId}.png`,
  /** Só o personagem, com fundo transparente (download à parte da imagem montada). */
  customCutout: (orderId: string, requestId: string) => `outputs/${orderId}/custom/${requestId}-personagem.png`,
  /** Ficha (T-pose) sem o cenário, em PNG transparente; gerada quando o cliente pede. */
  sheetCutout: (orderId: string, attempt: number) => `outputs/${orderId}/a${attempt}/personagem.png`,
  // personagem 3D (pedido kind 'model'): tudo na pasta do próprio pedido
  /** A T-pose com a roupa da imagem escolhida (PNG transparente): a entrada do Tripo. */
  tpose: (modelId: string) => `outputs/${modelId}/tpose.png`,
  /** Modelo 3D com esqueleto, já com a textura pintada (GLB). */
  model: (modelId: string) => `outputs/${modelId}/modelo-3d.glb`,
  /** O modelo com esqueleto como saiu do Tripo (antes da pintura): se a pintura falhar, tenta de novo sem pagar o Tripo. */
  modelTripo: (modelId: string) => `outputs/${modelId}/modelo-3d-tripo.glb`,
  /** Vista do boneco pintada pela OpenAI (frente, costas, lados). */
  modelView: (modelId: string, view: string) => `outputs/${modelId}/vistas/${view}.png`,
  /** A textura de cor pintada (JPEG): vai também nos GLB das animações extras, que vêm do Tripo sem ela. */
  modelTexture: (modelId: string) => `outputs/${modelId}/textura.jpg`,
  /** O mesmo modelo sem esqueleto: base para refazer o esqueleto se a tarefa do Tripo expirar. */
  modelBase: (modelId: string) => `outputs/${modelId}/modelo-3d-base.glb`,
  /** O modelo com esqueleto + as animações grátis (todas no mesmo GLB, cada uma com o seu nome). */
  modelAnimated: (modelId: string) => `outputs/${modelId}/modelo-3d-animado.glb`,
  /** Modelo 3D animado de uma animação extra comprada (do Tripo, com a textura pintada). */
  animation: (modelId: string, purchaseId: string, animation: string) =>
    `outputs/${modelId}/animacoes/${purchaseId}/${animation}.glb`,
};

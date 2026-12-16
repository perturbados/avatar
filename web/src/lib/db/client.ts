import "server-only";
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";

/**
 * Cliente SQL mínimo com dois dialetos:
 * - Postgres quando DATABASE_URL está definido;
 * - SQLite nativo do Node (node:sqlite) em DATA_DIR/app.db para desenvolvimento.
 *
 * Placeholders: `?` para valores comuns e `?j` para JSON (vira `$n::jsonb` no Postgres).
 * Datas sempre trafegam como ISO-8601 (toISOString) para comparar igual nos dois bancos.
 */
export interface Db {
  dialect: "postgres" | "sqlite";
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<number>;
  exec(sql: string): Promise<void>;
}

function toPg(sql: string) {
  let i = 0;
  return sql.replace(/\?j?/g, (m) => (m === "?j" ? `$${++i}::jsonb` : `$${++i}`));
}

/**
 * TLS com certificado de cliente (Postgres do Square Cloud): o mesmo .pem é chave, certificado e CA.
 * O certificado só traz o host no CN (sem SAN), então conferimos a CA e não o nome (equivale a verify-ca).
 */
function clientCertSsl(certPath: string | undefined) {
  if (!certPath) return undefined;
  const file = path.resolve(certPath);
  if (!fs.existsSync(file)) throw new Error(`DATABASE_CERT_PATH aponta para um arquivo que não existe: ${file}`);
  const pem = fs.readFileSync(file);
  return { ca: pem, cert: pem, key: pem, rejectUnauthorized: true, checkServerIdentity: () => undefined };
}

async function createPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  const ssl = clientCertSsl(env().DATABASE_CERT_PATH);
  const sql = postgres(url, {
    max: 5,
    prepare: false, // compatível com o pooler do Supabase (porta 6543)
    onnotice: () => {},
    ...(ssl ? { ssl } : {}),
  });
  return {
    dialect: "postgres",
    async all<T>(q: string, params: unknown[] = []) {
      return (await sql.unsafe(toPg(q), params as never[])) as unknown as T[];
    },
    async run(q: string, params: unknown[] = []) {
      const r = await sql.unsafe(toPg(q), params as never[]);
      return r.count;
    },
    async exec(q: string) {
      await sql.unsafe(q);
    },
  };
}

async function createSqlite(dir: string): Promise<Db> {
  const { DatabaseSync } = await import("node:sqlite");
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "app.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  const norm = (q: string) => q.replace(/\?j/g, "?");
  const conv = (params: unknown[]) =>
    params.map((p) => (p === undefined ? null : typeof p === "boolean" ? Number(p) : p)) as never[];
  return {
    dialect: "sqlite",
    async all<T>(q: string, params: unknown[] = []) {
      return db.prepare(norm(q)).all(...conv(params)) as T[];
    },
    async run(q: string, params: unknown[] = []) {
      return Number(db.prepare(norm(q)).run(...conv(params)).changes);
    },
    async exec(q: string) {
      db.exec(q);
    },
  };
}

/**
 * Pedido (`orders`):
 * - kind = 'character': cria o personagem (ficha + poses do pacote). `pose_credits` são as poses
 *   personalizadas que vieram no pacote.
 * - kind = 'credits': compra de poses extras para o personagem `parent_id` (`credits_qty` poses).
 * Saldo de poses = pose_credits + créditos comprados (pagos) - pedidos de pose que não falharam.
 */
function schema(pg: boolean) {
  const id = pg ? "uuid" : "text";
  const json = pg ? "jsonb" : "text";
  const ts = pg ? "timestamptz" : "text";
  return /* sql */ `
create table if not exists orders (
  id ${id} primary key,
  kind text not null default 'character' check (kind in ('character','credits')),
  parent_id ${id},
  user_id text not null,
  email text not null,
  granted_by text,
  status text not null check (status in ('pending','paid','processing','completed','failed','refunded')),
  package text not null check (package in ('basic','complete','credits')),
  outfit text,
  poses ${json} not null,
  pose_credits integer not null default 0,
  credits_qty integer not null default 0,
  amount_cents integer not null,
  payment_provider text not null,
  payment_id text unique,
  payment_data ${json},
  input_key text,
  attempt integer not null default 0,
  regen_used integer not null default 0,
  pipeline_call_id text,
  stage text,
  progress real not null default 0,
  stage_message text,
  outputs ${json},
  result_attempt integer,
  failure_reason text,
  error_log text,
  created_at ${ts} not null,
  updated_at ${ts} not null,
  paid_at ${ts},
  dispatched_at ${ts},
  completed_at ${ts},
  input_deleted_at ${ts}
);
create index if not exists orders_status_idx on orders (status, updated_at);
create index if not exists orders_created_idx on orders (created_at);
create index if not exists orders_user_idx on orders (user_id, created_at);
create index if not exists orders_parent_idx on orders (parent_id);

create table if not exists pose_requests (
  id ${id} primary key,
  order_id ${id} not null,
  user_id text not null,
  prompt text not null,
  status text not null check (status in ('processing','completed','failed')),
  sheet_attempt integer not null,
  worker_id text,
  failure_reason text,
  error_log text,
  created_at ${ts} not null,
  updated_at ${ts} not null,
  completed_at ${ts}
);
create index if not exists pose_requests_order_idx on pose_requests (order_id, created_at);
create index if not exists pose_requests_status_idx on pose_requests (status, updated_at);
`;
}

const g = globalThis as unknown as { __retroDb?: Promise<Db> };

/** Conexão única por processo (sobrevive ao hot reload do `next dev`), com o schema já aplicado. */
export function db(): Promise<Db> {
  g.__retroDb ??= (async () => {
    const e = env();
    const client = e.DATABASE_URL ? await createPostgres(e.DATABASE_URL) : await createSqlite(e.DATA_DIR);
    await client.exec(schema(client.dialect === "postgres"));
    return client;
  })().catch((err) => {
    g.__retroDb = undefined;
    throw err;
  });
  return g.__retroDb;
}

import "server-only";
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";

/**
 * Cliente SQL mínimo com dois dialetos:
 * - Postgres (Supabase) quando DATABASE_URL está definido;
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

async function createPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, {
    max: 5,
    prepare: false, // compatível com o pooler do Supabase (porta 6543)
    onnotice: () => {},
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

const SCHEMA_PG = /* sql */ `
create table if not exists orders (
  id uuid primary key,
  user_id text not null,
  email text not null,
  granted_by text,
  status text not null check (status in ('pending','paid','processing','completed','failed','refunded')),
  package text not null check (package in ('basic','complete')),
  styles jsonb not null,
  poses jsonb not null,
  amount_cents integer not null,
  payment_provider text not null,
  payment_id text unique,
  payment_data jsonb,
  input_key text,
  attempt integer not null default 0,
  regen_used integer not null default 0,
  pipeline_call_id text,
  stage text,
  stage_style text,
  progress real not null default 0,
  stage_message text,
  outputs jsonb,
  result_attempt integer,
  failure_reason text,
  error_log text,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  paid_at timestamptz,
  dispatched_at timestamptz,
  completed_at timestamptz,
  input_deleted_at timestamptz
);
create index if not exists orders_status_idx on orders (status, updated_at);
create index if not exists orders_created_idx on orders (created_at);
create index if not exists orders_user_idx on orders (user_id, created_at);
`;

const SCHEMA_SQLITE = /* sql */ `
create table if not exists orders (
  id text primary key,
  user_id text not null,
  email text not null,
  granted_by text,
  status text not null check (status in ('pending','paid','processing','completed','failed','refunded')),
  package text not null check (package in ('basic','complete')),
  styles text not null,
  poses text not null,
  amount_cents integer not null,
  payment_provider text not null,
  payment_id text unique,
  payment_data text,
  input_key text,
  attempt integer not null default 0,
  regen_used integer not null default 0,
  pipeline_call_id text,
  stage text,
  stage_style text,
  progress real not null default 0,
  stage_message text,
  outputs text,
  result_attempt integer,
  failure_reason text,
  error_log text,
  created_at text not null,
  updated_at text not null,
  paid_at text,
  dispatched_at text,
  completed_at text,
  input_deleted_at text
);
create index if not exists orders_status_idx on orders (status, updated_at);
create index if not exists orders_created_idx on orders (created_at);
create index if not exists orders_user_idx on orders (user_id, created_at);
`;

const g = globalThis as unknown as { __retroDb?: Promise<Db> };

/** Conexão única por processo (sobrevive ao hot reload do `next dev`), com o schema já aplicado. */
export function db(): Promise<Db> {
  g.__retroDb ??= (async () => {
    const e = env();
    const client = e.DATABASE_URL ? await createPostgres(e.DATABASE_URL) : await createSqlite(e.DATA_DIR);
    await client.exec(client.dialect === "postgres" ? SCHEMA_PG : SCHEMA_SQLITE);
    return client;
  })().catch((err) => {
    g.__retroDb = undefined;
    throw err;
  });
  return g.__retroDb;
}

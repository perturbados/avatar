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
 * - kind = 'model': personagem em 3D feito a partir de uma imagem do personagem `parent_id` (`model_source`:
 *   "sheet:<versão da ficha>" ou "pose:<id da imagem>"). `model_task` é a tarefa do Tripo com o esqueleto (base
 *   das animações) e `model_ready_at` quando ela ficou pronta (o Tripo apaga as tarefas em 7 dias).
 * - kind = 'animations': compra de animações extras do personagem 3D `parent_id` (as escolhidas em `animations`).
 * (model_attempt, model_status, model_tries, model_worker e model_error são de uma versão anterior e não são usadas.)
 * Saldo de poses = pose_credits + créditos comprados (pagos) - pedidos de pose que não falharam.
 */
function ordersTable(pg: boolean, name = "orders") {
  const id = pg ? "uuid" : "text";
  const json = pg ? "jsonb" : "text";
  const ts = pg ? "timestamptz" : "text";
  return /* sql */ `
create table if not exists ${name} (
  id ${id} primary key,
  kind text not null default 'character' check (kind in ('character','credits','model','animations')),
  parent_id ${id},
  user_id text not null,
  email text not null,
  name text,
  deleted_at text,
  sheet_cutout_attempt integer,
  regen_note text,
  model_attempt integer,
  model_status text,
  model_task text,
  model_tries integer not null default 0,
  model_worker text,
  model_error text,
  model_ready_at ${ts},
  animations text,
  model_source text,
  granted_by text,
  status text not null check (status in ('pending','paid','processing','completed','failed','refunded')),
  package text not null check (package in ('basic','complete','credits','model','animations')),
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
  regen_bonus integer not null default 0,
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
);`;
}

function schema(pg: boolean) {
  const id = pg ? "uuid" : "text";
  const ts = pg ? "timestamptz" : "text";
  return /* sql */ `
${ordersTable(pg)}
create index if not exists orders_status_idx on orders (status, updated_at);
create index if not exists orders_created_idx on orders (created_at);
create index if not exists orders_user_idx on orders (user_id, created_at);
create index if not exists orders_parent_idx on orders (parent_id);

create table if not exists pose_requests (
  id ${id} primary key,
  order_id ${id} not null,
  user_id text not null,
  prompt text not null,
  aspect text not null default 'portrait',
  background text,
  look text not null default 'current',
  outfit_text text,
  partner_order_id text,
  partner_sheet_attempt integer,
  separate integer not null default 1,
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

async function columns(client: Db, table: string) {
  const rows =
    client.dialect === "postgres"
      ? await client.all<{ name: string }>(
          "select column_name as name from information_schema.columns where table_schema = current_schema() and table_name = ?",
          [table],
        )
      : await client.all<{ name: string }>(`select name from pragma_table_info('${table}')`);
  return new Set(rows.map((r) => r.name));
}

/**
 * Migra a tabela `orders` da primeira versão (pacote de estilos PS1/PS2/Xbox) para a atual.
 * Os pedidos antigos continuam visíveis, mas sem resultados (o formato das imagens mudou).
 */
async function migrate(client: Db) {
  // colunas que as imagens do pacote ganharam depois (formato, fundo e roupa de cada imagem)
  const poseCols = await columns(client, "pose_requests");
  const added: [string, string][] = [
    ["aspect", "text not null default 'portrait'"],
    ["background", "text"],
    ["look", "text not null default 'current'"],
    ["outfit_text", "text"],
    ["partner_order_id", "text"],
    ["partner_sheet_attempt", "integer"],
    // 1: personagem gerado à parte e colado no cenário (tem PNG); 0: tudo numa geração só
    ["separate", "integer not null default 1"],
  ];
  for (const [col, ddl] of added) {
    if (poseCols.size > 0 && !poseCols.has(col)) await client.exec(`alter table pose_requests add column ${col} ${ddl}`);
  }
  // nome que o cliente dá ao personagem (para a listagem)
  const orderCols = await columns(client, "orders");
  if (orderCols.size > 0 && !orderCols.has("name")) await client.exec("alter table orders add column name text");
  // pedido pendente que o cliente apagou (some da lista; um pagamento aprovado depois traz de volta)
  if (orderCols.size > 0 && !orderCols.has("deleted_at")) await client.exec("alter table orders add column deleted_at text");
  // versão da ficha (result_attempt) que já tem o personagem recortado em PNG
  // "Gerar de novo": o que o cliente pediu de diferente (vale para a geração em andamento)
  if (orderCols.size > 0 && !orderCols.has("regen_note")) await client.exec("alter table orders add column regen_note text");
  // Novas gerações extras liberadas por você. Ao criar a coluna (roda uma vez só): +1 para quem já usou o
  // "Gerar de novo" e ficou com a ficha do fluxo com erro (personagem duplicado), de 16/12/2026 20h14 em diante.
  if (orderCols.size > 0 && !orderCols.has("regen_bonus")) {
    await client.exec("alter table orders add column regen_bonus integer not null default 0");
    await client.exec(
      `update orders set regen_bonus = 1 where kind = 'character' and regen_used >= 1 and completed_at >= '2026-12-16T23:14:29Z'`,
    );
  }
  if (orderCols.size > 0 && !orderCols.has("sheet_cutout_attempt")) {
    await client.exec("alter table orders add column sheet_cutout_attempt integer");
  }
  // modelo 3D do personagem e compras de animações
  const modelCols: [string, string][] = [
    ["model_attempt", "integer"],
    ["model_status", "text"],
    ["model_task", "text"],
    ["model_tries", "integer not null default 0"],
    ["model_worker", "text"],
    ["model_error", "text"],
    ["model_ready_at", client.dialect === "postgres" ? "timestamptz" : "text"],
    ["animations", "text"],
    ["model_source", "text"],
  ];
  for (const [col, ddl] of modelCols) {
    if (orderCols.size > 0 && !orderCols.has(col)) await client.exec(`alter table orders add column ${col} ${ddl}`);
  }
  if (orderCols.size > 0 && orderCols.has("kind")) await allowAnimationOrders(client);

  const cols = await columns(client, "orders");
  if (cols.size === 0 || cols.has("kind")) return; // banco novo ou já migrado
  console.log("[db] migrando a tabela orders para o formato do personagem low poly");
  if (client.dialect === "postgres") {
    await client.exec(/* sql */ `
begin;
alter table orders add column kind text not null default 'character' check (kind in ('character','credits'));
alter table orders add column parent_id uuid;
alter table orders add column outfit text;
alter table orders add column pose_credits integer not null default 0;
alter table orders add column credits_qty integer not null default 0;
alter table orders drop constraint if exists orders_package_check;
alter table orders add constraint orders_package_check check (package in ('basic','complete','credits'));
alter table orders drop column if exists styles;
alter table orders drop column if exists stage_style;
commit;`);
    return;
  }
  // SQLite não altera CHECK nem NOT NULL: recria a tabela e copia as colunas em comum
  await rebuildSqliteOrders(client);
}

/** Recria a tabela orders no SQLite (não dá para alterar CHECK nem NOT NULL), copiando as colunas em comum. */
async function rebuildSqliteOrders(client: Db) {
  const cols = await columns(client, "orders");
  await client.exec(`drop table if exists orders_new; ${ordersTable(false, "orders_new")}`);
  const keep = [...(await columns(client, "orders_new"))].filter((c) => cols.has(c)).join(", ");
  await client.exec(`
begin;
insert into orders_new (${keep}) select ${keep} from orders;
drop table orders;
alter table orders_new rename to orders;
commit;`);
}

/** Bancos criados antes do 3D: as regras (CHECK) de kind e package passam a aceitar 'model' e 'animations'. */
async function allowAnimationOrders(client: Db) {
  if (client.dialect === "sqlite") {
    const rows = await client.all<{ sql: string }>("select sql from sqlite_master where type = 'table' and name = 'orders'");
    if (rows[0]?.sql.includes("'model'")) return;
    console.log("[db] orders: aceitando pedidos de animações");
    await rebuildSqliteOrders(client);
    return;
  }
  const checks = await client.all<{ name: string; def: string }>(
    `select c.conname as name, pg_get_constraintdef(c.oid) as def from pg_constraint c
       join pg_class t on t.oid = c.conrelid where t.relname = 'orders' and t.relnamespace = current_schema()::regnamespace and c.contype = 'c'`,
  );
  const old = checks.filter((c) => c.def.includes("'credits'") && !c.def.includes("'model'"));
  if (!old.length) return;
  console.log("[db] orders: aceitando pedidos de animações");
  const drops = old.map((c) => `alter table orders drop constraint "${c.name.replace(/"/g, "")}";`).join("\n");
  await client.exec(`
begin;
${drops}
alter table orders add constraint orders_kind_check check (kind in ('character','credits','model','animations'));
alter table orders add constraint orders_package_check check (package in ('basic','complete','credits','model','animations'));
commit;`);
}

const g = globalThis as unknown as { __retroDb?: Promise<Db> };

/** Conexão única por processo (sobrevive ao hot reload do `next dev`), com o schema já aplicado. */
export function db(): Promise<Db> {
  g.__retroDb ??= (async () => {
    const e = env();
    const client = e.DATABASE_URL ? await createPostgres(e.DATABASE_URL) : await createSqlite(e.DATA_DIR);
    await migrate(client);
    await client.exec(schema(client.dialect === "postgres"));
    return client;
  })().catch((err) => {
    g.__retroDb = undefined;
    throw err;
  });
  return g.__retroDb;
}

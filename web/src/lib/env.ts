import "server-only";
import { z } from "zod";

/**
 * Configuração única da aplicação, lida das variáveis de ambiente.
 * Sem nenhuma variável definida, tudo roda em modo local (SQLite, disco, pagamento e pipeline simulados).
 */
const schema = z.object({
  NODE_ENV: z.string().default("development"),
  /** URL pública da aplicação (front + API). Usada em webhooks, callbacks e e-mails. */
  APP_URL: z.string().url().default("http://localhost:3000"),
  /** Segredo da aplicação: assina URLs do storage local. */
  APP_SECRET: z.string().min(16).default("dev-app-secret-troque-em-producao"),
  DATA_DIR: z.string().default("./data"),

  /** postgres://… (Supabase) ou vazio para SQLite local em DATA_DIR. */
  DATABASE_URL: z.string().optional(),
  /** Certificado .pem do cliente (Postgres do Square Cloud exige TLS com certificado). Caminho relativo à pasta do server.js. */
  DATABASE_CERT_PATH: z.string().optional(),

  /** local = disco (só desenvolvimento) | squarecloud = Square Cloud Blob */
  STORAGE_DRIVER: z.enum(["local", "squarecloud"]).default("local"),
  /** Chave da API do Square Cloud com os escopos blob:read e blob:write (sem restrição de apps). */
  SQUARECLOUD_BLOB_API_KEY: z.string().optional(),
  /** Opcional: par S3 já derivado da chave (pula a consulta a /v1/s3/credentials). */
  SQUARECLOUD_S3_ACCESS_KEY_ID: z.string().optional(),
  SQUARECLOUD_S3_SECRET_ACCESS_KEY: z.string().optional(),
  SQUARECLOUD_S3_ENDPOINT: z.string().url().default("https://s3-blob.squarecloud.app"),
  /** Pasta dentro do bucket privado (a conta pode guardar arquivos de outros sistemas). */
  SQUARECLOUD_BLOB_PREFIX: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/).default("retro-avatar"),

  /** SSO do ecossistema (admin-perturbados). O app precisa rodar sob *.perturbados.com.br para receber o cookie. */
  AUTH_MODE: z.enum(["sso", "dev"]).default("sso"),
  AUTH_BASE_URL: z.string().url().default("https://admin.perturbados.com.br"),
  AUTH_ISSUER: z.string().default("https://admin.perturbados.com.br"),
  AUTH_AUDIENCE: z.string().default("perturbados.com.br"),
  AUTH_COOKIE_NAME: z.string().default("perturbados_session"),
  /** Só com AUTH_MODE=dev (proibido em produção): usuário simulado. */
  DEV_USER_ROLE: z.enum(["admin", "perturbado", "guest"]).default("guest"),
  DEV_USER_EMAIL: z.string().email().default("dev@perturbados.com.br"),
  /**
   * Dono do projeto: único admin que pode gerar sem pagar. E-mail ou ID do SSO; vários separados por vírgula.
   * Vazio = ninguém gera de graça.
   */
  ADMIN_OWNER: z.string().default(""),
  /** Teto diário de pedidos grátis do dono (protege o gasto com a OpenAI se a sessão dele vazar). */
  ADMIN_FREE_DAILY_LIMIT: z.coerce.number().int().min(0).default(20),
  /** Preços para admins (centavos); abaixo de R$ 2 vale R$ 2. O papel de admin é confirmado em tempo real no admin-perturbados. */
  ADMIN_PRICE_BASIC_CENTS: z.coerce.number().int().default(200).transform((v) => Math.max(200, v)),
  ADMIN_PRICE_POSE_PACK_CENTS: z.coerce.number().int().default(200).transform((v) => Math.max(200, v)),

  PAYMENT_PROVIDER: z.enum(["mock", "mercadopago"]).default("mock"),
  MP_ACCESS_TOKEN: z.string().optional(),
  MP_WEBHOOK_SECRET: z.string().optional(),

  /** openai = gera de verdade (gpt-image); mock = imagens de exemplo, sem custo (só desenvolvimento). */
  PIPELINE_DRIVER: z.enum(["mock", "openai"]).default("mock"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_IMAGE_MODEL: z.string().default("gpt-image-2.6-sunburst"),
  OPENAI_IMAGE_QUALITY: z.enum(["low", "medium", "high"]).default("high"),
  /** Modelo pequeno de texto: confere se a roupa digitada pelo cliente é mesmo uma roupa. */
  OPENAI_TEXT_MODEL: z.string().default("gpt-5.4-nano"),
  /** Quantas imagens geramos ao mesmo tempo (limite de taxa da conta OpenAI). */
  OPENAI_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(4),

  EMAIL_PROVIDER: z.enum(["console", "resend"]).default("console"),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Retro Avatar <noreply@exemplo.com>"),

  DISCORD_WEBHOOK_URL: z.string().url().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),

  /** Pacote único: personagem + 5 imagens. */
  PRICE_BASIC_CENTS: z.coerce.number().int().positive().default(1490),
  /** Pacote de poses extras para um personagem já criado. */
  PRICE_POSE_PACK_CENTS: z.coerce.number().int().positive().default(990),
  POSE_PACK_SIZE: z.coerce.number().int().positive().default(5),
  INPUT_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),
  /** Liga os jobs internos (varredura de pedidos travados e limpeza LGPD). */
  BACKGROUND_JOBS: z.enum(["on", "off"]).default("on"),
  /** Pedidos aguardando pagamento por usuário na última hora (anti-spam). */
  MAX_PENDING_ORDERS_PER_HOUR: z.coerce.number().int().positive().default(10),
  /** Só para testar o build de produção localmente: permite pagamento/pipeline simulados. NUNCA em produção real. */
  UNSAFE_ALLOW_MOCKS_IN_PRODUCTION: z.enum(["true", "false"]).default("false"),
});

function load() {
  const raw = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""),
  );
  const env = schema.parse(raw);
  const problems: string[] = [];
  if (
    env.STORAGE_DRIVER === "squarecloud" &&
    !env.SQUARECLOUD_BLOB_API_KEY &&
    !(env.SQUARECLOUD_S3_ACCESS_KEY_ID && env.SQUARECLOUD_S3_SECRET_ACCESS_KEY)
  ) {
    problems.push("SQUARECLOUD_BLOB_API_KEY");
  }
  if (env.PAYMENT_PROVIDER === "mercadopago") {
    if (!env.MP_ACCESS_TOKEN) problems.push("MP_ACCESS_TOKEN");
    if (!env.MP_WEBHOOK_SECRET) problems.push("MP_WEBHOOK_SECRET");
  }
  if (env.PIPELINE_DRIVER === "openai" && !env.OPENAI_API_KEY) problems.push("OPENAI_API_KEY");
  if (env.EMAIL_PROVIDER === "resend" && !env.RESEND_API_KEY) problems.push("RESEND_API_KEY");
  if (env.AUTH_MODE === "dev" && env.NODE_ENV === "production") {
    throw new Error("AUTH_MODE=dev é proibido em produção.");
  }
  if (problems.length) {
    throw new Error(`Variáveis de ambiente obrigatórias ausentes: ${problems.join(", ")}`);
  }
  if (
    env.NODE_ENV === "production" &&
    (env.PAYMENT_PROVIDER === "mock" || env.PIPELINE_DRIVER === "mock") &&
    env.UNSAFE_ALLOW_MOCKS_IN_PRODUCTION !== "true"
  ) {
    throw new Error("PAYMENT_PROVIDER=mock/PIPELINE_DRIVER=mock em produção liberaria pedidos de graça. Configure mercadopago e openai.");
  }
  if (env.NODE_ENV === "production" && env.APP_SECRET.startsWith("dev-")) {
    throw new Error("Defina um APP_SECRET forte em produção.");
  }
  return env;
}

let cached: ReturnType<typeof load> | undefined;
export function env() {
  cached ??= load();
  return cached;
}

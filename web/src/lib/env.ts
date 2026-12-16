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

  STORAGE_DRIVER: z.enum(["local", "r2"]).default("local"),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),

  /** SSO do ecossistema (admin-perturbados). O app precisa rodar sob *.perturbados.com.br para receber o cookie. */
  AUTH_MODE: z.enum(["sso", "dev"]).default("sso"),
  AUTH_BASE_URL: z.string().url().default("https://admin.perturbados.com.br"),
  AUTH_ISSUER: z.string().default("https://admin.perturbados.com.br"),
  AUTH_AUDIENCE: z.string().default("perturbados.com.br"),
  AUTH_COOKIE_NAME: z.string().default("perturbados_session"),
  /** Só com AUTH_MODE=dev (proibido em produção): usuário simulado. */
  DEV_USER_ROLE: z.enum(["admin", "perturbado", "guest"]).default("guest"),
  DEV_USER_EMAIL: z.string().email().default("dev@perturbados.com.br"),
  /** Teto diário de pedidos grátis por admin (protege a GPU se uma sessão de admin vazar). */
  ADMIN_FREE_DAILY_LIMIT: z.coerce.number().int().min(0).default(20),

  PAYMENT_PROVIDER: z.enum(["mock", "mercadopago"]).default("mock"),
  MP_ACCESS_TOKEN: z.string().optional(),
  MP_WEBHOOK_SECRET: z.string().optional(),

  PIPELINE_DRIVER: z.enum(["mock", "modal"]).default("mock"),
  MODAL_SUBMIT_URL: z.string().url().optional(),
  PIPELINE_SHARED_SECRET: z.string().min(16).default("dev-pipeline-secret-troque"),

  EMAIL_PROVIDER: z.enum(["console", "resend"]).default("console"),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Retro Avatar <noreply@exemplo.com>"),

  DISCORD_WEBHOOK_URL: z.string().url().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),

  PRICE_BASIC_CENTS: z.coerce.number().int().positive().default(1990),
  PRICE_COMPLETE_CENTS: z.coerce.number().int().positive().default(3490),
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
  if (env.STORAGE_DRIVER === "r2") {
    for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] as const) {
      if (!env[k]) problems.push(k);
    }
  }
  if (env.PAYMENT_PROVIDER === "mercadopago") {
    if (!env.MP_ACCESS_TOKEN) problems.push("MP_ACCESS_TOKEN");
    if (!env.MP_WEBHOOK_SECRET) problems.push("MP_WEBHOOK_SECRET");
  }
  if (env.PIPELINE_DRIVER === "modal" && !env.MODAL_SUBMIT_URL) problems.push("MODAL_SUBMIT_URL");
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
    throw new Error("PAYMENT_PROVIDER=mock/PIPELINE_DRIVER=mock em produção liberaria pedidos de graça. Configure mercadopago e modal.");
  }
  if (env.NODE_ENV === "production" && (env.APP_SECRET.startsWith("dev-") || env.PIPELINE_SHARED_SECRET.startsWith("dev-"))) {
    throw new Error("Defina APP_SECRET e PIPELINE_SHARED_SECRET fortes em produção.");
  }
  return env;
}

let cached: ReturnType<typeof load> | undefined;
export function env() {
  cached ??= load();
  return cached;
}

import "server-only";
import { env } from "@/lib/env";
import { startBackgroundJobs } from "@/lib/jobs";

/** Subida do servidor: valida o ambiente (configuração insegura derruba o processo) e liga os jobs. */
export function startup() {
  try {
    env();
  } catch (err) {
    console.error(`[startup] configuração inválida: ${(err as Error).message}`);
    process.exit(1);
  }
  if (env().BACKGROUND_JOBS === "on") startBackgroundJobs();
}

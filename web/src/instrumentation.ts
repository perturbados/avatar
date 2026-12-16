/**
 * Executado uma vez quando o servidor Next.js sobe (ver src/lib/startup.ts):
 * - valida as variáveis de ambiente e encerra o processo se a configuração for insegura;
 * - liga os jobs de fundo no mesmo processo (o container único não precisa de cron externo):
 *   varredura de pedidos pagos/travados (1 min) e limpeza LGPD das fotos (1 h).
 * Com várias réplicas os jobs rodam em todas, o que é seguro: as atualizações são condicionais.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startup } = await import("./lib/startup");
  startup();
}

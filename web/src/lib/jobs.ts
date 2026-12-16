import "server-only";
import { purgeInputs, sweep } from "@/lib/orders-service";

const g = globalThis as unknown as { __retroJobs?: boolean };

export function startBackgroundJobs() {
  if (g.__retroJobs) return;
  g.__retroJobs = true;
  const safe = (name: string, fn: () => Promise<unknown>) => async () => {
    try {
      await fn();
    } catch (err) {
      console.error(`[job:${name}]`, err);
    }
  };
  const runSweep = safe("varredura", sweep);
  const runPurge = safe("lgpd", purgeInputs);
  setTimeout(runSweep, 15_000).unref();
  setTimeout(runPurge, 30_000).unref();
  setInterval(runSweep, 60_000).unref();
  setInterval(runPurge, 60 * 60_000).unref();
  console.info("[jobs] varredura (1 min) e limpeza LGPD (1 h) ativas");
}

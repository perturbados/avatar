import "server-only";
import { env } from "@/lib/env";
import type { Order } from "@/lib/db/orders";

/** Alerta para o dono do sistema (Discord e/ou Telegram). Nunca lança erro. */
export async function alertOps(message: string) {
  const e = env();
  const text = `[retro-avatar] ${message}`.slice(0, 1900);
  const jobs: Promise<unknown>[] = [];
  if (e.DISCORD_WEBHOOK_URL) {
    jobs.push(
      fetch(e.DISCORD_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: text }),
        signal: AbortSignal.timeout(10_000),
      }),
    );
  }
  if (e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_CHAT_ID) {
    jobs.push(
      fetch(`https://api.telegram.org/bot${e.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: e.TELEGRAM_CHAT_ID, text }),
        signal: AbortSignal.timeout(10_000),
      }),
    );
  }
  if (!jobs.length) console.warn(`[alerta] ${text}`);
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === "rejected") console.error("[alerta] falha ao enviar", r.reason);
}

async function sendEmail(to: string, subject: string, html: string) {
  const e = env();
  if (e.EMAIL_PROVIDER === "console") {
    console.info(`[e-mail] para=${to} assunto="${subject}"\n${html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${e.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: e.EMAIL_FROM, to: [to], subject, html }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function layout(title: string, body: string, cta?: { href: string; label: string }) {
  return `<!doctype html><html><body style="margin:0;background:#0b0b12;font-family:Arial,sans-serif;color:#e8e8f0">
<div style="max-width:520px;margin:0 auto;padding:32px 24px">
<p style="font-family:monospace;color:#a78bfa;letter-spacing:2px;margin:0 0 16px">RETRO AVATAR</p>
<h1 style="font-size:22px;margin:0 0 16px">${escape(title)}</h1>
<div style="font-size:15px;line-height:1.6;color:#c8c8d8">${body}</div>
${cta ? `<p style="margin:28px 0"><a href="${cta.href}" style="background:#a78bfa;color:#0b0b12;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${escape(cta.label)}</a></p>` : ""}
<p style="font-size:12px;color:#77778a;margin-top:32px">Sua foto original é apagada automaticamente em até ${env().INPUT_RETENTION_DAYS} dias.</p>
</div></body></html>`;
}

/** Envia e-mails ao cliente; registra a falha mas nunca derruba o fluxo do pedido. */
export async function emailOrderCompleted(order: Order) {
  const url = `${env().APP_URL}/pedido/${order.id}`;
  try {
    await sendEmail(
      order.email,
      "Seu personagem low poly está pronto! 🎮",
      layout(
        "Seu personagem está pronto",
        `<p>Seu personagem low poly e as ${order.poses.length} poses do pacote já estão disponíveis.</p>
         <p>Na página do personagem você baixa as imagens e cria poses novas do seu jeito: é só descrever a cena.</p>`,
        { href: url, label: "Ver meu personagem" },
      ),
    );
  } catch (err) {
    console.error("[e-mail] falha ao enviar conclusão", err);
  }
}

export async function emailOrderFailed(order: Order, refunded: boolean, reason: string) {
  const url = `${env().APP_URL}/pedido/${order.id}`;
  const why =
    reason === "moderation"
      ? "A foto enviada não passou no nosso filtro de conteúdo."
      : "Tivemos um problema técnico ao gerar o seu personagem, mesmo depois de tentar de novo.";
  try {
    await sendEmail(
      order.email,
      "Não conseguimos gerar seu personagem",
      layout(
        "Algo deu errado com o seu pedido",
        `<p>${why}</p><p>${refunded ? "O valor pago foi <b>estornado automaticamente</b>." : "Nossa equipe já foi avisada e vai entrar em contato."}</p>`,
        { href: url, label: "Ver o pedido" },
      ),
    );
  } catch (err) {
    console.error("[e-mail] falha ao enviar aviso de erro", err);
  }
}

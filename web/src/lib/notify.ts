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

type MoneyEvent = "sale" | "refund_customer" | "refund_mp" | "refund_failure" | "refund_duplicate";

const MONEY_TITLE: Record<MoneyEvent, string> = {
  sale: "💰 Venda",
  refund_customer: "↩️ Reembolso (cliente desistiu no site)",
  refund_mp: "↩️ Dinheiro devolvido no Mercado Pago (painel ou contestação)",
  refund_failure: "↩️ Estorno automático (a geração falhou)",
  refund_duplicate: "↩️ Estorno automático (pagamento em dobro)",
};

/**
 * Avisa no canal de vendas do Discord (DISCORD_SALES_WEBHOOK_URL) cada dinheiro que entra ou volta.
 * Nunca derruba quem chamou: erro de rede só vai para o log. Pedidos grátis (dono/admin) não avisam.
 */
export async function notifyMoney(event: MoneyEvent, order: Order) {
  const url = env().DISCORD_SALES_WEBHOOK_URL;
  if (!url || order.amount_cents <= 0 || order.granted_by) return;
  const value = (order.amount_cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const what =
    order.kind === "credits"
      ? `+${order.credits_qty} imagens`
      : order.kind === "model"
        ? "Personagem 3D"
        : order.kind === "animations"
          ? `${order.animations?.length ?? 2} animações 3D`
        : "Personagem + 3 imagens";
  const [user, domain] = order.email.split("@");
  const who = `${user.slice(0, 2)}***@${domain ?? ""}`;
  const appUrl = env().APP_URL.replace(/\/$/, "");
  const link = `${appUrl}/pedido/${(order.kind === "credits" || order.kind === "animations") && order.parent_id ? order.parent_id : order.id}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: `${MONEY_TITLE[event]}: ${event === "sale" ? "" : "-"}${value}`,
            color: event === "sale" ? 0x22c55e : 0xef4444,
            fields: [
              { name: "O quê", value: what, inline: true },
              { name: "Cliente", value: who, inline: true },
              ...(order.name ? [{ name: "Personagem", value: order.name.slice(0, 100), inline: true }] : []),
              { name: "Pedido", value: `[${order.id.slice(0, 8)}](${link})`, inline: true },
            ],
            timestamp: new Date().toISOString(),
          },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[vendas] Discord respondeu ${res.status}`);
  } catch (err) {
    console.error("[vendas] falha ao avisar no Discord", err);
  }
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
      "Seu personagem de PS2 está pronto! 🎮",
      layout(
        "Seu personagem está pronto",
        `<p>Seu personagem de PS2 está pronto.</p>
         <p>Na página do personagem você monta as suas imagens: escolha a pose, o fundo e a roupa de cada uma.</p>`,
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

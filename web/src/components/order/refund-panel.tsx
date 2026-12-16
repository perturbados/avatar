"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatBRL } from "@/lib/catalog";
import type { PublicOrder } from "./types";

/** Desistência (só aparece enquanto a compra pode ser devolvida: até 7 dias e sem imagens geradas). */
export function RefundPanel({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const [sending, setSending] = useState(false);
  if (!order.is_owner || !order.refund.eligible) return null;
  const what = order.kind === "credits" ? `das +${order.credits_qty} imagens` : "do pacote";

  async function refund() {
    if (
      !confirm(
        `Desistir da compra e receber ${formatBRL(order.amount_cents)} de volta? ` +
          (order.kind === "credits"
            ? "Essas imagens deixam de ficar disponíveis."
            : "O personagem e as imagens do pacote deixam de ficar disponíveis."),
      )
    )
      return;
    setSending(true);
    const res = await fetch(`/api/orders/${order.id}/refund`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? "Não foi possível fazer o reembolso.");
    else toast.success("Reembolso feito. O valor volta pelo mesmo meio de pagamento.");
    await onChange();
    setSending(false);
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
      <span>
        Mudou de ideia? Enquanto nenhuma imagem desta compra for gerada, você pode desistir {what} em até 7 dias e
        receber o valor de volta.
      </span>
      <Button variant="outline" onClick={refund} disabled={sending}>
        {sending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Undo2 data-icon="inline-start" />}
        Desistir e receber {formatBRL(order.amount_cents)}
      </Button>
    </div>
  );
}

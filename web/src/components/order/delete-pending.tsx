"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Apaga um pedido que ainda não foi pago (pede confirmação). */
export function DeletePendingButton({
  orderId,
  onDeleted,
  compact = false,
}: {
  orderId: string;
  onDeleted: () => void;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);

  async function remove(e: React.MouseEvent) {
    // dentro do cartão da lista (que é um link): não abre o pedido
    e.preventDefault();
    e.stopPropagation();
    if (!confirm("Apagar este pedido? Ele ainda não foi pago e vai sumir da sua lista.")) return;
    setBusy(true);
    const res = await fetch(`/api/orders/${orderId}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      toast.error(data.error ?? "Não foi possível apagar o pedido.");
      return;
    }
    toast.success("Pedido apagado.");
    onDeleted();
  }

  const icon = busy ? <Loader2 className="animate-spin" /> : <Trash2 />;
  if (compact) {
    return (
      <Button variant="ghost" size="icon-sm" aria-label="Apagar pedido" title="Apagar pedido" disabled={busy} onClick={remove}>
        {icon}
      </Button>
    );
  }
  return (
    <Button variant="outline" disabled={busy} onClick={remove}>
      {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Trash2 data-icon="inline-start" />}
      Apagar pedido
    </Button>
  );
}

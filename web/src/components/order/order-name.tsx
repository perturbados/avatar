"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ORDER_NAME_MAX_CHARS } from "@/lib/catalog";

/** Título do pedido: o nome dado pelo cliente (editável pelo dono) ou o nome do pacote. */
export function OrderName({
  orderId,
  name,
  fallback,
  editable,
  onChange,
}: {
  orderId: string;
  name: string | null;
  fallback: string;
  editable: boolean;
  onChange: () => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name ?? "");
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch(`/api/orders/${orderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? "Não foi possível mudar o nome.");
    else {
      await onChange();
      setEditing(false);
    }
    setSaving(false);
  }

  if (editing) {
    return (
      <form onSubmit={save} className="flex max-w-md items-center gap-2">
        <Input
          value={value}
          onChange={(e) =>
            setValue(e.target.value.slice(0, ORDER_NAME_MAX_CHARS))
          }
          placeholder="Ex.: Eu no rolê, Presente da Ana"
          aria-label="Nome do personagem"
          autoFocus
          disabled={saving}
        />
        <Button
          type="submit"
          size="icon-sm"
          aria-label="Salvar nome"
          disabled={saving}
        >
          {saving ? <Loader2 className="animate-spin" /> : <Check />}
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Cancelar"
          disabled={saving}
          onClick={() => {
            setValue(name ?? "");
            setEditing(false);
          }}
        >
          <X />
        </Button>
      </form>
    );
  }

  return (
    <h1 className="flex items-center gap-2 font-heading text-lg">
      <span className="min-w-0 break-words">{name || fallback}</span>
      {editable && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={name ? "Mudar o nome" : "Dar um nome"}
          title={name ? "Mudar o nome" : "Dar um nome"}
          onClick={() => setEditing(true)}
        >
          <Pencil />
        </Button>
      )}
    </h1>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PACKAGE_INFO, formatBRL } from "@/lib/catalog";
import type { PublicOrder } from "@/components/order/types";
import { DeletePendingButton } from "@/components/order/delete-pending";

const LABEL: Record<PublicOrder["status"], string> = {
  pending: "Aguardando pagamento",
  paid: "Na fila",
  processing: "Gerando",
  completed: "Pronto",
  failed: "Falhou",
  refunded: "Estornado",
};

export function MyOrders() {
  const [state, setState] = useState<{ orders: PublicOrder[] | null; loginUrl?: string }>({ orders: null });
  useEffect(() => {
    fetch("/api/orders", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        setState(r.ok ? { orders: d.orders } : { orders: [], loginUrl: d.login_url });
      })
      .catch(() => setState({ orders: [] }));
  }, []);

  if (!state.orders) return <Skeleton className="h-40 w-full" />;
  if (state.loginUrl) {
    return (
      <Button nativeButton={false} render={<a href={state.loginUrl} />}>
        Entrar para ver seus pedidos
      </Button>
    );
  }
  if (!state.orders.length) {
    return (
      <div className="space-y-4 text-muted-foreground">
        <p>Você ainda não criou nenhum personagem.</p>
        <Button nativeButton={false} render={<Link href="/criar" />}>
          Criar o primeiro
        </Button>
      </div>
    );
  }
  return (
    <ul className="space-y-3">
      {state.orders.map((o) => (
        <li key={o.id}>
          <Link href={`/pedido/${o.id}`} className="block">
            <Card className="transition-colors hover:border-primary/50">
              <CardContent className="flex items-center gap-4">
                <div className="flex-1 space-y-1">
                  <p className="font-medium">
                    {o.package === "credits" ? "Mais imagens" : o.package === "animations" ? "Animações 3D" : o.package === "model" ? "Personagem 3D" : o.name || PACKAGE_INFO[o.package].label}
                    {o.poses.length > 0 && ` · ${o.poses.length} poses`}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {new Date(o.created_at).toLocaleString("pt-BR")} · {o.free_grant ? "admin" : formatBRL(o.amount_cents)}
                  </p>
                </div>
                <Badge variant={o.status === "completed" ? "default" : o.status === "failed" ? "destructive" : "secondary"}>
                  {LABEL[o.status]}
                </Badge>
                {o.status === "pending" && (
                  <DeletePendingButton
                    compact
                    orderId={o.id}
                    onDeleted={() => setState((s) => ({ ...s, orders: s.orders?.filter((x) => x.id !== o.id) ?? null }))}
                  />
                )}
                <ChevronRight className="size-4 text-muted-foreground" />
              </CardContent>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, LogIn, RotateCcw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { ANIMATION_LABEL, PACKAGE_INFO, formatBRL, type Animation } from "@/lib/catalog";
import { PaymentPanel } from "./payment-panel";
import { DeletePendingButton } from "./delete-pending";
import { OrderName } from "./order-name";
import { ProgressPanel } from "./progress-panel";
import { RefundPanel } from "./refund-panel";
import { ModelPanel } from "./model-panel";
import { ResultsPanel } from "./results-panel";
import type { PublicOrder } from "./types";

const STATUS_BADGE: Record<PublicOrder["status"], string> = {
  pending: "Aguardando pagamento",
  paid: "Pago · na fila",
  processing: "Gerando",
  completed: "Pronto",
  failed: "Falhou",
  refunded: "Estornado",
};

export function OrderView({ id, provider, mpPublicKey }: { id: string; provider: "mock" | "mercadopago"; mpPublicKey: string }) {
  const session = useSession();
  const router = useRouter();
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/orders/${id}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError({ status: res.status, message: data.error ?? "Erro ao carregar o pedido." });
      return null;
    }
    setError(null);
    setOrder(data);
    return data as PublicOrder;
  }, [id]);

  // Algo em andamento (pagamento, geração do personagem ou pose do seu jeito)? Então consulta de novo.
  // Erro definitivo (sem login, sem acesso, não existe) para; erro passageiro (rede, 5xx) continua tentando.
  const fatal = !!error && [401, 403, 404].includes(error.status);
  const active =
    !fatal &&
    (!order ||
      ["pending", "paid", "processing"].includes(order.status) ||
      order.custom_poses.some((p) => p.status === "processing") ||
      order.results?.sheet_cutout_state === "processing" ||
      order.animation_purchases.some((p) => p.status === "paid" || p.status === "processing"));
  const pending = order?.status === "pending";

  // Atualização ao vivo: consulta a cada 2s enquanto houver algo em andamento. Volta a consultar sozinha
  // quando algo novo começa (pose do seu jeito, gerar de novo), sem precisar recarregar a página.
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const tick = async () => {
      await load().catch(() => null);
      if (alive) timer = setTimeout(tick, pending ? 3000 : 2000);
    };
    timer = setTimeout(tick, order ? (pending ? 3000 : 2000) : 0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reinicia só quando muda de ativo/parado ou de pendente
  }, [active, pending, load]);

  if (error?.status === 401) {
    return (
      <Alert>
        <LogIn />
        <AlertTitle>Entre para ver este pedido</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>Os pedidos ficam vinculados à sua conta Perturbados.</p>
          {session.loginUrl && (
            <Button nativeButton={false} render={<a href={session.loginUrl} />}>
              Entrar
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }
  if (error && !order) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>{error.message}</AlertTitle>
      </Alert>
    );
  }
  if (!order) return <Skeleton className="h-96 w-full" />;

  const showProgress = order.kind === "character" && (order.status === "paid" || order.status === "processing");
  const isCredits = order.kind === "credits";
  const isAnimations = order.kind === "animations";
  const isModel = order.kind === "model";
  const isPurchase = isCredits || isAnimations || isModel;
  const animNames = order.animations.map((a) => ANIMATION_LABEL[a as Animation] ?? a).join(" e ");

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <p className="font-mono text-xs text-muted-foreground">Pedido {order.id.slice(0, 8)}</p>
          {isPurchase && order.parent_id && (
            <Link href={`/pedido/${order.parent_id}`} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-4" /> {isAnimations ? "Voltar ao personagem 3D" : "Voltar ao personagem"}
            </Link>
          )}
          {isCredits ? (
            <h1 className="font-heading text-lg">+{order.credits_qty} imagens</h1>
          ) : isAnimations ? (
            <h1 className="font-heading text-lg">Animações 3D: {animNames}</h1>
          ) : isModel ? (
            <h1 className="font-heading text-lg">{order.name ? `${order.name} em 3D` : "Personagem 3D"}</h1>
          ) : (
            <OrderName
              orderId={order.id}
              name={order.name}
              fallback={PACKAGE_INFO[order.package as keyof typeof PACKAGE_INFO].label}
              editable={order.is_owner}
              onChange={load}
            />
          )}
          <p className="text-sm text-muted-foreground">
            {!isPurchase && order.poses.length > 0 && <>{order.poses.length} poses prontas · </>}
            {!isPurchase && order.results && (
              <>
                {order.credits_balance} {order.credits_balance === 1 ? "imagem disponível" : "imagens disponíveis"} ·{" "}
              </>
            )}
            {order.free_grant ? "liberado por admin" : formatBRL(order.amount_cents)}
          </p>
        </div>
        <Badge variant={order.status === "failed" ? "destructive" : order.status === "completed" ? "default" : "secondary"}>
          {STATUS_BADGE[order.status]}
        </Badge>
      </header>

      {isModel && order.status !== "failed" && order.status !== "refunded" && <ModelPanel order={order} onChange={load} />}

      {order.status === "pending" && (
        <PaymentPanel
          order={order}
          provider={provider}
          mpPublicKey={mpPublicKey}
          payerEmail={session.user?.email ?? ""}
          onChange={load}
        />
      )}

      {order.status === "pending" && order.is_owner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          <span>Desistiu de comprar? Apague este pedido para ele sair da sua lista.</span>
          <DeletePendingButton orderId={order.id} onDeleted={() => router.push(order.parent_id ? `/pedido/${order.parent_id}` : "/pedidos")} />
        </div>
      )}

      {showProgress && <ProgressPanel order={order} />}

      {isCredits && (order.status === "paid" || order.status === "completed") && (
        <Alert>
          <CheckCircle2 />
          <AlertTitle>Pagamento confirmado: +{order.credits_qty} imagens</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>Já dá para criar as novas imagens na página do personagem.</p>
            {order.parent_id && (
              <Button nativeButton={false} render={<Link href={`/pedido/${order.parent_id}`} />}>
                Criar imagens agora
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {isAnimations && (order.status === "paid" || order.status === "processing" || order.status === "completed") && (
        <Alert>
          {order.status === "completed" ? <CheckCircle2 /> : <Loader2 className="animate-spin" />}
          <AlertTitle>
            {order.status === "completed" ? "Animações prontas!" : "Pagamento confirmado: gerando as animações…"}
          </AlertTitle>
          <AlertDescription className="space-y-3">
            <p>
              {order.status === "completed"
                ? `${animNames}: já estão no personagem 3D, com vídeo e GLB para baixar.`
                : "Leva cerca de 1 minuto. Elas aparecem na página do personagem 3D."}
            </p>
            {order.parent_id && (
              <Button nativeButton={false} render={<Link href={`/pedido/${order.parent_id}`} />}>
                Ver no personagem 3D
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {order.status === "refunded" && !order.failure_reason && (
        <Alert>
          <CheckCircle2 />
          <AlertTitle>Compra reembolsada</AlertTitle>
          <AlertDescription>
            O valor foi devolvido pelo mesmo meio de pagamento (no cartão, o estorno aparece na fatura conforme o prazo da
            operadora).
          </AlertDescription>
        </Alert>
      )}

      {(order.status === "failed" || (order.status === "refunded" && !!order.failure_reason)) && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>
            {isAnimations
              ? "Não conseguimos gerar as animações"
              : isModel
                ? "Não conseguimos fazer o personagem 3D"
                : "Não conseguimos gerar seu personagem"}
          </AlertTitle>
          <AlertDescription>
            {order.failure_reason === "moderation"
              ? isModel
                ? "A imagem não passou no nosso filtro de conteúdo."
                : "A foto não passou no nosso filtro de conteúdo."
              : "Tivemos um problema técnico mesmo depois de tentar de novo."}{" "}
            {order.status === "refunded"
              ? "O valor foi estornado automaticamente."
              : order.free_grant
                ? ""
                : "Nossa equipe já foi avisada."}
          </AlertDescription>
        </Alert>
      )}

      {order.results && <ResultsPanel order={order} onChange={load} />}


      <RefundPanel order={order} onChange={load} />

      {order.is_regenerating && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <RotateCcw className="size-4" /> Os arquivos acima são da geração anterior e serão substituídos quando a nova ficar pronta.
        </p>
      )}
    </div>
  );
}

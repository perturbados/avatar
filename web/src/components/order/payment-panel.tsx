"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Copy, CreditCard, FlaskConical, Loader2, QrCode } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBRL } from "@/lib/catalog";
import type { PublicOrder } from "./types";

const MercadoPagoBrick = dynamic(() => import("./mp-brick"), {
  ssr: false,
  loading: () => <Skeleton className="h-80 w-full" />,
});

async function pay(orderId: string, payload: unknown) {
  const res = await fetch(`/api/orders/${orderId}/pay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Falha no pagamento.");
  return data as { approved: boolean; payment?: { status?: string; status_detail?: string } };
}

const REJECTED: Record<string, string> = {
  cc_rejected_insufficient_amount: "Cartão recusado: saldo insuficiente.",
  cc_rejected_bad_filled_security_code: "Cartão recusado: código de segurança inválido.",
  cc_rejected_bad_filled_date: "Cartão recusado: data de validade inválida.",
  cc_rejected_bad_filled_other: "Cartão recusado: confira os dados do cartão.",
  cc_rejected_call_for_authorize: "Cartão recusado: autorize o pagamento com o banco emissor.",
  cc_rejected_high_risk: "Pagamento recusado pela análise de risco do Mercado Pago.",
  cc_rejected_other_reason: "Cartão recusado pelo banco emissor.",
};

export function PaymentPanel({
  order,
  provider,
  mpPublicKey,
  payerEmail,
  onChange,
}: {
  order: PublicOrder;
  provider: "mock" | "mercadopago";
  mpPublicKey: string;
  payerEmail: string;
  onChange: () => Promise<unknown>;
}) {
  const pix = order.payment?.method === "pix" && order.payment.pix_qr_code ? order.payment : null;
  const [busy, setBusy] = useState(false);

  async function submit(payload: unknown) {
    setBusy(true);
    try {
      const r = await pay(order.id, payload);
      if (r.approved) toast.success("Pagamento aprovado! Começando a gerar seu personagem.");
      await onChange();
      if (!r.approved && r.payment?.status === "rejected") {
        const msg = REJECTED[r.payment.status_detail ?? ""] ?? `Cartão recusado (${r.payment.status_detail ?? "sem detalhe"}).`;
        throw new Error(msg);
      }
    } catch (err) {
      toast.error((err as Error).message);
      throw err; // o Brick mostra o erro e libera o botão
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pagamento · {formatBRL(order.amount_cents)}</CardTitle>
        <CardDescription>Pix ou cartão via Mercado Pago. A geração começa assim que o pagamento é confirmado.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {pix ? (
          <PixPanel order={order} onChange={onChange} />
        ) : provider === "mercadopago" ? (
          mpPublicKey ? (
            <MercadoPagoBrick
              publicKey={mpPublicKey}
              amount={order.amount_cents / 100}
              payerEmail={payerEmail}
              onSubmit={submit}
              onError={(m) => console.warn("[brick]", m)}
            />
          ) : (
            <Alert variant="destructive">
              <AlertTitle>Pagamento indisponível</AlertTitle>
              <AlertDescription>MP_PUBLIC_KEY não configurada no servidor.</AlertDescription>
            </Alert>
          )
        ) : (
          <div className="space-y-4">
            <Alert>
              <FlaskConical />
              <AlertTitle>Modo de teste</AlertTitle>
              <AlertDescription>
                PAYMENT_PROVIDER=mock: nenhum dinheiro é cobrado. Em produção aqui aparece o Payment Brick do Mercado Pago.
              </AlertDescription>
            </Alert>
            <div className="grid gap-3 sm:grid-cols-2">
              <Button size="lg" className="h-11" disabled={busy} onClick={() => submit({ method: "pix" }).catch(() => {})}>
                <QrCode data-icon="inline-start" /> Pagar com Pix
              </Button>
              <Button size="lg" variant="outline" className="h-11" disabled={busy} onClick={() => submit({ method: "card" }).catch(() => {})}>
                <CreditCard data-icon="inline-start" /> Pagar com cartão (aprova na hora)
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PixPanel({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const p = order.payment!;
  const [img, setImg] = useState<string | null>(p.pix_qr_code_base64 ? `data:image/png;base64,${p.pix_qr_code_base64}` : null);
  const [simulating, setSimulating] = useState(false);

  useEffect(() => {
    if (!img && p.pix_qr_code) QRCode.toDataURL(p.pix_qr_code, { margin: 1, width: 240 }).then(setImg).catch(() => {});
  }, [img, p.pix_qr_code]);

  async function simulate() {
    setSimulating(true);
    const res = await fetch(`/api/orders/${order.id}/simulate-pix`, { method: "POST" });
    if (!res.ok) toast.error("Falha ao simular o Pix.");
    await onChange();
    setSimulating(false);
  }

  const copy = () => navigator.clipboard.writeText(p.pix_qr_code!).then(() => toast.success("Código Pix copiado! Cole no app do seu banco."));

  return (
    <div className="grid items-center gap-6 sm:grid-cols-[auto_1fr]">
      {/* no celular o cliente paga no próprio aparelho: copiar o código vem antes do QR */}
      <div className="space-y-2 sm:hidden">
        <Button size="lg" className="w-full" onClick={copy}>
          <Copy data-icon="inline-start" /> Copiar código Pix
        </Button>
        <p className="text-center text-xs text-muted-foreground">Depois é só colar no app do seu banco, em Pix copia e cola.</p>
      </div>
      {img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={img} alt="QR Code Pix" className="mx-auto size-56 rounded-lg bg-white p-2 sm:mx-0" />
      ) : (
        <Skeleton className="mx-auto size-56 sm:mx-0" />
      )}
      <div className="space-y-4">
        <p className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 shrink-0 animate-spin text-primary" /> Aguardando a confirmação do Pix: esta página
          atualiza sozinha.
        </p>
        <div className="flex gap-2">
          <Input readOnly value={p.pix_qr_code} className="font-mono text-xs" aria-label="Pix copia e cola" />
          <Button variant="secondary" onClick={copy}>
            <Copy data-icon="inline-start" /> Copiar
          </Button>
        </div>
        {p.expires_at && (
          <p className="text-xs text-muted-foreground">Válido até {new Date(p.expires_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.</p>
        )}
        {order.mock_payment && (
          <Button variant="outline" onClick={simulate} disabled={simulating}>
            <FlaskConical data-icon="inline-start" /> Simular confirmação do Pix (teste)
          </Button>
        )}
      </div>
    </div>
  );
}

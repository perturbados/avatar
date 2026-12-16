"use client";

import { Payment, initMercadoPago } from "@mercadopago/sdk-react";
import { useMemo, useState } from "react";

/** Payment Brick do Mercado Pago (Pix + cartão). Só a chave pública vai para o navegador. */
export default function MercadoPagoBrick({
  publicKey,
  amount,
  payerEmail,
  onSubmit,
  onError,
}: {
  publicKey: string;
  amount: number;
  payerEmail: string;
  onSubmit: (payload: unknown) => Promise<void>;
  onError: (message: string) => void;
}) {
  // inicializa o SDK uma vez por montagem (o componente é remontado se a chave mudar)
  useState(() => initMercadoPago(publicKey, { locale: "pt-BR" }));
  const initialization = useMemo(() => ({ amount, payer: payerEmail ? { email: payerEmail } : undefined }), [amount, payerEmail]);
  const customization = useMemo(
    () => ({
      paymentMethods: { creditCard: "all" as const, debitCard: "all" as const, bankTransfer: ["pix"], maxInstallments: 1 },
      visual: { style: { theme: "dark" as const } },
    }),
    [],
  );
  return (
    <Payment
      initialization={initialization}
      customization={customization}
      onSubmit={(data) => onSubmit(data)}
      onError={(e) => onError(e?.message ?? "Erro no formulário de pagamento.")}
    />
  );
}

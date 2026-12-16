"use client";

import { Payment, initMercadoPago } from "@mercadopago/sdk-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
  // O Brick é destruído e recriado sempre que initialization/customization/callbacks mudam de identidade.
  // A página do pedido re-renderiza a cada 2 s (polling): callbacks estáveis via ref evitam que o
  // formulário do cartão feche sozinho enquanto o cliente digita.
  const handlers = useRef({ onSubmit, onError });
  useEffect(() => {
    handlers.current = { onSubmit, onError };
  });
  const handleSubmit = useCallback((data: unknown) => handlers.current.onSubmit(data), []);
  const handleError = useCallback(
    (e: { message?: string } | undefined) => handlers.current.onError(e?.message ?? "Erro no formulário de pagamento."),
    [],
  );
  return (
    <Payment initialization={initialization} customization={customization} onSubmit={handleSubmit} onError={handleError} />
  );
}

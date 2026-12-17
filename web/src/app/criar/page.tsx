import { connection } from "next/server";
import { CreateOrderForm } from "@/components/create-order-form";
import { MEMBER_PACKAGE_PRICE_CENTS, PACKAGE_PRICE_CENTS } from "@/lib/catalog";
import { env } from "@/lib/env";

export const metadata = {
  title: "Criar personagem · Retro Avatar",
  description: "Envie sua foto, pague o pacote e receba seu personagem de PS2 em cerca de 1 minuto.",
  alternates: { canonical: "/criar" },
};

export default async function CriarPage() {
  await connection();
  const price = PACKAGE_PRICE_CENTS;
  const maxMb = env().MAX_UPLOAD_MB;
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="mb-2 font-heading text-lg">Criar personagem</h1>
      <p className="mb-8 text-muted-foreground">
        Envie uma foto e pague o pacote. Depois você monta cada imagem: pose, fundo e roupa.
      </p>
      <CreateOrderForm price={price} adminPrice={MEMBER_PACKAGE_PRICE_CENTS} maxMb={maxMb} />
    </div>
  );
}

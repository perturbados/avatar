import { connection } from "next/server";
import { CreateOrderForm } from "@/components/create-order-form";
import { adminPrices } from "@/lib/auth";

export const metadata = { title: "Criar personagem · Retro Avatar" };

export default async function CriarPage() {
  await connection();
  const price = Number(process.env.PRICE_BASIC_CENTS || 1490);
  const maxMb = Number(process.env.MAX_UPLOAD_MB || 10);
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="mb-2 font-heading text-lg">Criar personagem</h1>
      <p className="mb-8 text-muted-foreground">
        Envie uma foto e pague o pacote. Depois você monta cada imagem: pose, fundo e roupa.
      </p>
      <CreateOrderForm price={price} adminPrice={adminPrices().basic} maxMb={maxMb} />
    </div>
  );
}

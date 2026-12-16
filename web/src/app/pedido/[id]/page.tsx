import { connection } from "next/server";
import { OrderView } from "@/components/order/order-view";

export const metadata = { title: "Seu pedido · Retro Avatar", robots: { index: false, follow: false } };

export default async function PedidoPage({ params }: PageProps<"/pedido/[id]">) {
  await connection();
  const { id } = await params;
  const provider = process.env.PAYMENT_PROVIDER === "mercadopago" ? "mercadopago" : "mock";
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10">
      <OrderView id={id} provider={provider} mpPublicKey={process.env.MP_PUBLIC_KEY ?? ""} />
    </div>
  );
}

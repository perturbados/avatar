import { connection } from "next/server";
import { MyOrders } from "@/components/my-orders";

export const metadata = { title: "Meus pedidos · Retro Avatar", robots: { index: false, follow: false } };

export default async function PedidosPage() {
  // Montada a cada acesso, como as outras páginas: um HTML pré-gerado no build ficou preso numa versão
  // antiga em produção e carregava o JavaScript da primeira versão do site.
  await connection();
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10">
      <h1 className="mb-6 font-heading text-lg">Meus pedidos</h1>
      <MyOrders />
    </div>
  );
}

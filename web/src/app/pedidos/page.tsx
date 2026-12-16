import { MyOrders } from "@/components/my-orders";

export const metadata = { title: "Meus pedidos · Retro Avatar" };

export default function PedidosPage() {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10">
      <h1 className="mb-6 font-heading text-lg">Meus pedidos</h1>
      <MyOrders />
    </div>
  );
}

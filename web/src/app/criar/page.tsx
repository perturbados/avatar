import { connection } from "next/server";
import { CreateOrderForm } from "@/components/create-order-form";
import { PACKAGES, type PackageId } from "@/lib/catalog";

export const metadata = { title: "Criar personagem · Retro Avatar" };

export default async function CriarPage({ searchParams }: PageProps<"/criar">) {
  await connection();
  const sp = await searchParams;
  const pacote = typeof sp.pacote === "string" && (PACKAGES as readonly string[]).includes(sp.pacote) ? (sp.pacote as PackageId) : "basic";
  const prices = {
    basic: Number(process.env.PRICE_BASIC_CENTS || 1990),
    complete: Number(process.env.PRICE_COMPLETE_CENTS || 3490),
  };
  const adminTestPrice = Number(process.env.ADMIN_TEST_PRICE_CENTS ?? 500) || 0;
  const maxMb = Number(process.env.MAX_UPLOAD_MB || 10);
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="mb-2 font-heading text-lg">Criar personagem</h1>
      <p className="mb-8 text-muted-foreground">Envie uma foto, escolha o pacote e a roupa. O resto é com a gente.</p>
      <CreateOrderForm initialPackage={pacote} prices={prices} adminTestPrice={adminTestPrice} maxMb={maxMb} />
    </div>
  );
}

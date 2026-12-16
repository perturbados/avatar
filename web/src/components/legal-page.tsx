import { LEGAL_UPDATED_AT } from "@/lib/seller";

/** Moldura das páginas de texto legal (termos e privacidade). */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-3xl space-y-6 px-4 py-10 text-sm leading-relaxed text-muted-foreground [&_h2]:pt-4 [&_h2]:font-heading [&_h2]:text-sm [&_h2]:text-foreground [&_li]:ml-5 [&_li]:list-disc [&_strong]:text-foreground [&_a]:text-primary [&_a]:underline">
      <header className="space-y-2">
        <h1 className="font-heading text-lg text-foreground">{title}</h1>
        <p>Última atualização: {LEGAL_UPDATED_AT}</p>
      </header>
      {children}
    </article>
  );
}

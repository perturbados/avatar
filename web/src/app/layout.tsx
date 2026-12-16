import type { Metadata } from "next";
import { Geist, Geist_Mono, Press_Start_2P } from "next/font/google";
import { SiteHeader } from "@/components/site-header";
import { Toaster } from "@/components/ui/sonner";
import Link from "next/link";
import { ASSETS } from "@/lib/assets";
import { SELLER } from "@/lib/seller";
import { SEO_DESCRIPTION, SEO_TITLE, SITE_NAME, analyticsToken, siteUrl } from "@/lib/site";
import "./globals.css";

const sans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const pixel = Press_Start_2P({ variable: "--font-pixel", weight: "400", subsets: ["latin"] });

/** Lido em tempo de execução: o endereço público (APP_URL) vem do ambiente do servidor. */
export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(siteUrl()),
    title: SEO_TITLE,
    description: SEO_DESCRIPTION,
    applicationName: SITE_NAME,
    openGraph: {
      type: "website",
      locale: "pt_BR",
      siteName: SITE_NAME,
      title: SEO_TITLE,
      description: SEO_DESCRIPTION,
      images: [{ url: ASSETS.ogImage, width: 1200, height: 630, alt: "Retro Avatar: sua foto vira personagem de PS2" }],
    },
    twitter: { card: "summary_large_image", title: SEO_TITLE, description: SEO_DESCRIPTION, images: [ASSETS.ogImage] },
    icons: ICONS,
  };
}

const ICONS: Metadata["icons"] = {
    icon: [
      { url: ASSETS.favicon, sizes: "48x48", type: "image/x-icon" },
      { url: ASSETS.icon512, sizes: "512x512", type: "image/png" },
    ],
    apple: { url: ASSETS.appleIcon, sizes: "180x180", type: "image/png" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const cfToken = analyticsToken();
  return (
    <html lang="pt-BR" className={`dark ${sans.variable} ${mono.variable} ${pixel.variable} h-full antialiased`}>
      <body className="crt flex min-h-full flex-col">
        <SiteHeader />
        <main className="flex flex-1 flex-col">{children}</main>
        <footer className="space-y-2 border-t px-4 py-8 text-center text-xs text-muted-foreground">
          <p>Retro Avatar · um projeto Perturbados · suas fotos originais são apagadas automaticamente em até 7 dias.</p>
          <p>
            {SELLER.name} · CPF {SELLER.cpf} ·{" "}
            <a href={`mailto:${SELLER.email}`} className="underline hover:text-foreground">
              {SELLER.email}
            </a>
          </p>
          <p className="space-x-3">
            <Link href="/exemplos" className="underline hover:text-foreground">
              Exemplos
            </Link>
            <Link href="/termos" className="underline hover:text-foreground">
              Termos de uso
            </Link>
            <Link href="/privacidade" className="underline hover:text-foreground">
              Política de privacidade
            </Link>
          </p>
        </footer>
        <Toaster richColors position="top-center" />
        {/* contador de visitas do Cloudflare (sem cookies), só se o token estiver configurado */}
        {cfToken && (
          <script
            defer
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: cfToken })}
          />
        )}
      </body>
    </html>
  );
}

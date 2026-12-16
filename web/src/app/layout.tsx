import type { Metadata } from "next";
import { Geist, Geist_Mono, Press_Start_2P } from "next/font/google";
import { SiteHeader } from "@/components/site-header";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const sans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const pixel = Press_Start_2P({ variable: "--font-pixel", weight: "400", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Retro Avatar · Seu personagem 3D estilo PS1, PS2 e Xbox 360",
  description:
    "Envie uma foto e receba seu personagem 3D retrô (PS1, PS2 ou Xbox 360) em .glb, com poses prontas para compartilhar.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`dark ${sans.variable} ${mono.variable} ${pixel.variable} h-full antialiased`}>
      <body className="crt flex min-h-full flex-col">
        <SiteHeader />
        <main className="flex flex-1 flex-col">{children}</main>
        <footer className="border-t py-8 text-center text-xs text-muted-foreground">
          Retro Avatar · um projeto Perturbados · suas fotos originais são apagadas automaticamente em até 7 dias.
        </footer>
        <Toaster richColors position="top-center" />
      </body>
    </html>
  );
}

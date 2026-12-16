import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// gerado a cada pedido: arquivo fixo ficaria preso no cache da frente do site (ver lib/assets.ts)
export const dynamic = "force-dynamic";

/**
 * Tudo público pode ser lido por buscadores e IAs; pedidos e API são privados.
 * Atenção: o Cloudflare pode acrescentar regras próprias (bloqueio de robôs de IA) ao publicar este arquivo.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/pedido/", "/pedidos"] }],
    sitemap: `${siteUrl()}/sitemap.xml`,
    host: siteUrl(),
  };
}

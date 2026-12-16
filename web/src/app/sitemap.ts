import type { MetadataRoute } from "next";
import { PUBLIC_PAGES, siteUrl } from "@/lib/site";

// gerado a cada pedido: arquivo fixo ficaria preso no cache da frente do site (ver lib/assets.ts)
export const dynamic = "force-dynamic";

/** Páginas públicas para o Google e o Bing (enviar este endereço no Search Console e no Bing Webmaster). */
export default function sitemap(): MetadataRoute.Sitemap {
  const url = siteUrl();
  return PUBLIC_PAGES.map((p) => ({
    url: `${url}${p.path === "/" ? "" : p.path}`,
    changeFrequency: p.priority >= 0.7 ? "weekly" : "yearly",
    priority: p.priority,
  }));
}

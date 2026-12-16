import { IMAGES_PER_PACKAGE, PACKAGE_PRICE_CENTS, formatBRL } from "@/lib/catalog";

/**
 * Textos e endereço públicos do site, usados em metadados, dados estruturados (schema.org), sitemap,
 * robots e llms.txt. Uma fonte só: nome, preço e descrição iguais em todo lugar (bom para Google e IAs).
 */
export const SITE_NAME = "Retro Avatar";

/**
 * Endereço público do site, sem barra no fim (APP_URL em produção). Lê a variável direto, sem a validação
 * completa de lib/env: o layout usa isto e também roda no build (página 404), quando o resto não existe.
 */
export function siteUrl() {
  const raw = process.env.APP_URL?.trim();
  try {
    if (raw) return new URL(raw).toString().replace(/\/$/, "");
  } catch {
    /* endereço inválido: cai no padrão */
  }
  return "http://localhost:3000";
}

/** Token do Cloudflare Web Analytics; formato estranho ou vazio = sem contador (nunca derruba o site). */
export function analyticsToken() {
  const t = process.env.CF_WEB_ANALYTICS_TOKEN?.trim();
  return t && /^[A-Za-z0-9]{16,64}$/.test(t) ? t : null;
}

export const PRICE_TEXT = formatBRL(PACKAGE_PRICE_CENTS);

export const SEO_TITLE = `${SITE_NAME}: sua foto vira personagem de PS2 | ${PRICE_TEXT}`;

export const SEO_DESCRIPTION =
  `Envie uma foto e vire um personagem 3D low-poly estilo PlayStation 2. Personagem + ${IMAGES_PER_PACKAGE} imagens ` +
  `com a pose, o fundo e a roupa que você quiser por ${PRICE_TEXT}, e o personagem recortado em PNG. Também em dupla.`;

/** Descrição curta e igual em todo lugar (diretórios, llms.txt, schema). */
export const SHORT_PITCH =
  `${SITE_NAME}: envie uma foto e vire um personagem 3D low-poly estilo PlayStation 2. Personagem + ` +
  `${IMAGES_PER_PACKAGE} imagens com pose, fundo e roupa à sua escolha por ${PRICE_TEXT}. Também gera imagens em dupla.`;

/** Páginas públicas (sitemap e llms.txt). */
export const PUBLIC_PAGES = [
  { path: "/", title: "Início: o que é, como funciona, preço e perguntas frequentes", priority: 1 },
  { path: "/exemplos", title: "Exemplos de personagens de PS2 feitos com o Retro Avatar", priority: 0.8 },
  { path: "/criar", title: "Criar personagem (enviar a foto e pagar)", priority: 0.7 },
  { path: "/termos", title: "Termos de uso", priority: 0.2 },
  { path: "/privacidade", title: "Política de privacidade", priority: 0.2 },
] as const;

/** JSON para <script type="application/ld+json">, sem permitir fechar a tag (recomendação do Next). */
export function jsonLd(data: unknown) {
  return { __html: JSON.stringify(data).replace(/</g, "\\u003c") };
}

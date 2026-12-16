/**
 * Arquivos fixos de public/ com o hash do conteúdo no nome.
 *
 * O cache na frente do site (Cloudflare / rede do Square Cloud) guarda arquivos fixos por
 * ~31 dias e ignora o "?versão" do endereço. Por isso, ao trocar um destes arquivos, salve
 * com um nome novo (o hash é `md5sum arquivo | cut -c1-8`) e atualize o caminho aqui.
 */
export const ASSETS = {
  favicon: "/marca/favicon.cdba119b.ico",
  icon192: "/marca/icon-192.47e08b74.png",
  icon512: "/marca/icon-512.52d6e295.png",
  appleIcon: "/marca/apple-icon.bcabfa3f.png",
  logo: "/marca/logo.38286306.png",
  /** Prévia do link (WhatsApp, Instagram, X, Discord): 1200x630. */
  ogImage: "/marca/og.676d3f0b.jpg",
  examples: [
    "/exemplos/personagem-1.65010ec2.png",
    "/exemplos/personagem-2.54cc697e.png",
    "/exemplos/personagem-3.17be9285.png",
  ],
} as const;

/** Catálogo compartilhado entre front-end e API (sem segredos). */

/**
 * Cenas prontas que vêm no pacote. O texto que vai para a IA fica em lib/generator.ts (só no servidor).
 * Os ids são estáveis: viram nome de arquivo no storage.
 */
export const POSES = ["portrait", "hero", "victory", "skate", "wave", "running", "gamer", "cafe"] as const;
export type Pose = (typeof POSES)[number];

export const POSE_LABEL: Record<Pose, string> = {
  portrait: "Retrato",
  hero: "Pose de herói",
  victory: "Vitória",
  skate: "Skate no fim de tarde",
  wave: "Acenando na praia",
  running: "Correndo na trilha",
  gamer: "Jogando videogame",
  cafe: "Lendo no café",
};

/** Roupa da parte de baixo: a foto costuma mostrar só do peito para cima. */
export const OUTFITS = ["auto", "jeans", "social", "shorts", "moletom", "saia", "cargo"] as const;
export type Outfit = (typeof OUTFITS)[number];

export const OUTFIT_LABEL: Record<Outfit, string> = {
  auto: "Deixa com a gente",
  jeans: "Jeans e tênis",
  social: "Calça social e sapato",
  shorts: "Bermuda e tênis",
  moletom: "Moletom e tênis",
  saia: "Saia e bota",
  cargo: "Cargo e coturno",
};

/** Pacote à venda: o personagem + créditos para gerar imagens uma a uma. */
/**
 * PREÇO ÚNICO, fixo no código de propósito (nenhuma variável de ambiente muda isso):
 * - pacote = personagem + 3 imagens: R$ 10,00 (Perturbado Oficial e admin: R$ 5,00);
 * - "+3 imagens" para um personagem já criado: o MESMO valor, R$ 10,00 (Perturbado Oficial e admin: R$ 5,00).
 * O dono do projeto (ADMIN_OWNER) pode gerar sem pagar.
 */
export const IMAGES_PER_PACKAGE = 3;
export const PACKAGE_PRICE_CENTS = 1000;
export const MEMBER_PACKAGE_PRICE_CENTS = 500;

export const PACKAGES = ["basic"] as const;
/** "complete" só existe em pedidos antigos (antes do pacote único). */
export type PackageId = (typeof PACKAGES)[number] | "complete";

export const PACKAGE_INFO: Record<PackageId, { label: string; poses: readonly Pose[]; credits: number; bullets: string[] }> = {
  basic: {
    label: `Personagem + ${IMAGES_PER_PACKAGE} imagens`,
    poses: [],
    credits: IMAGES_PER_PACKAGE,
    bullets: [
      "Seu personagem de PS2 a partir da foto",
      `${IMAGES_PER_PACKAGE} imagens: você escolhe a pose, o fundo e a roupa`,
      "Cada imagem vem também com o personagem recortado (PNG transparente)",
    ],
  },
  complete: {
    label: "Personagem Completo",
    poses: POSES,
    credits: 10,
    bullets: [],
  },
};

/** Pedido de personagem ou compra de poses extras para um personagem existente. */
export const ORDER_KINDS = ["character", "credits"] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];

export const STAGES = ["sheet", "poses", "upload"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  sheet: "Criando seu personagem",
  poses: "Gerando as poses",
  upload: "Salvando as imagens",
};

export const ORDER_STATUSES = ["pending", "paid", "processing", "completed", "failed", "refunded"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Limites dos textos de uma imagem (pose, fundo e roupa digitada). */
export const CUSTOM_POSE_MAX_CHARS = 300;
/** "Gerar de novo": o que o cliente quer de diferente no personagem (opcional). */
export const REGEN_NOTE_MAX_CHARS = 200;
/** Nome que o cliente dá ao personagem (aparece na listagem de pedidos). */
export const ORDER_NAME_MAX_CHARS = 40;
export const BACKGROUND_MAX_CHARS = 300;
export const OUTFIT_TEXT_MAX_CHARS = 150;

/** Roupa de cada imagem: a da ficha (foto), um visual pronto ou um texto do cliente (validado no servidor). */
export const LOOKS = ["current", "casual", "social", "moletom", "esporte", "inverno", "festa", "custom"] as const;
export type Look = (typeof LOOKS)[number];
export const LOOK_LABEL: Record<Look, string> = {
  current: "Roupa atual",
  casual: "Casual",
  social: "Social",
  moletom: "Moletom",
  esporte: "Esporte",
  inverno: "Inverno",
  festa: "Festa",
  custom: "Outra roupa…",
};

/** Proporção das imagens (tamanhos aceitos pela API de imagens). */
export const ASPECTS = ["portrait", "square", "landscape"] as const;
export type Aspect = (typeof ASPECTS)[number];
export const ASPECT_INFO: Record<Aspect, { label: string; size: string; ratio: string }> = {
  portrait: { label: "Em pé", size: "1024x1536", ratio: "2/3" },
  square: { label: "Quadrada", size: "1024x1024", ratio: "1/1" },
  landscape: { label: "Deitada", size: "1536x1024", ratio: "3/2" },
};

export function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

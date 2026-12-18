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

/** Pedido de personagem, compra de imagens extras ou compra de animações do modelo 3D de um personagem existente. */
export const ORDER_KINDS = ["character", "credits", "model", "animations"] as const;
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

/**
 * Animações do modelo 3D (biblioteca `preset:biped:*` do Tripo, que funciona no esqueleto ActorCore).
 * - SELECTED_ANIMATIONS: vêm grátis com todo personagem. Foram geradas uma vez num boneco de referência e são
 *   reaproveitadas no esqueleto de cada personagem (src/assets/animacoes.json, scripts/gerar-animacoes.mts).
 * - As outras da biblioteca: o cliente libera ANIMATIONS_PER_PACK por ANIMATION_PACK_PRICE_CENTS (o dono gera sem
 *   pagar); essas são geradas no Tripo sob medida para o personagem (US$ 0,10 cada).
 * Tudo com o boneco no lugar (sem sair andando), para o visualizador e o vídeo.
 */
export const ANIMATION_LABEL = {
  // seleção grátis
  idle: "Parado",
  agree: "Concordando",
  cheer: "Comemorando",
  clap: "Aplaudindo",
  complain_01: "Reclamando",
  afraid: "Com medo",
  scared_01: "Assustado",
  fold_arms: "Braços cruzados",
  greet_02: "Cumprimentando",
  defeat_02: "Derrota",
  depressed: "Deprimido",
  laugh_02: "Rindo",
  look_around: "Olhando ao redor",
  // biblioteca (pagas)
  angry_01: "Bravo 1",
  angry_02: "Bravo 2",
  angry_03: "Bravo 3",
  basketball_shot: "Arremesso de basquete",
  bow: "Reverência",
  box_01: "Boxe 1",
  box_02: "Boxe 2",
  box_03: "Boxe 3",
  cast_a_spell: "Lançando feitiço",
  chop: "Golpe de machado",
  climb: "Escalando",
  complain_02: "Reclamando 2",
  cross_body_crunch: "Abdominal cruzado",
  crossover_dribble: "Drible cruzado",
  cry: "Chorando",
  dance_01: "Dança 1",
  dance_02: "Dança 2",
  dance_03: "Dança 3",
  dance_04: "Dança 4",
  dance_05: "Dança 5",
  dance_06: "Dança 6",
  defeat_03: "Derrota 2",
  dig: "Cavando",
  dive: "Mergulhando",
  dribble: "Driblando",
  fall: "Caindo",
  fire: "Disparando",
  flee_01: "Fugindo 1",
  flee_02: "Fugindo 2",
  flip: "Mortal",
  football_catch: "Agarrando a bola",
  football_save: "Defesa de goleiro",
  football_pass: "Passe de bola",
  freaky: "Esquisito",
  frightened: "Apavorado",
  front_kick_01: "Chute frontal 1",
  front_kick_02: "Chute frontal 2",
  frustrated_01: "Frustrado 1",
  frustrated_02: "Frustrado 2",
  golf: "Golfe",
  greet_01: "Cumprimentando 2",
  greet_03: "Cumprimentando 3",
  greet_04: "Cumprimentando 4",
  heart_pose: "Coração com as mãos",
  hit_to_body_01: "Golpe no corpo 1",
  hit_to_body_02: "Golpe no corpo 2",
  hit_to_head: "Golpe na cabeça",
  hit_to_side: "Golpe de lado",
  hit_to_stomach: "Golpe na barriga",
  hug: "Abraço",
  hurt: "Levando dano",
  jump_down: "Pulando para baixo",
  jump: "Pulando",
  jump_rope_01: "Pulando corda 1",
  jump_rope_02: "Pulando corda 2",
  laugh_01: "Rindo 2",
  lift_heavy: "Levantando peso",
  make_a_call_01: "Ligando 1",
  make_a_call_02: "Ligando 2",
  pitch_baseball: "Arremesso de beisebol",
  play_mobile_game: "Jogando no celular",
  play_video_game: "Jogando videogame",
  "press-up": "Flexão",
  run_upstairs: "Subindo escada",
  run: "Correndo",
  scared_02: "Assustado 2",
  scratch: "Coçando a cabeça",
  shoot: "Atirando",
  shovel: "Usando pá",
  sing_01: "Cantando 1",
  sing_02: "Cantando 2",
  sing_03: "Cantando 3",
  sing_04: "Cantando 4",
  sit: "Sentando",
  slash: "Golpe de espada",
  sob: "Soluçando",
  standing_relax: "Relaxado",
  surf: "Surfando",
  swagger: "Andando com estilo",
  swim: "Nadando",
  turn: "Virando",
  victory_celebration: "Comemorando vitória",
  volleyball: "Vôlei",
  wait: "Esperando",
  walk: "Andando",
  warm_up: "Aquecendo",
  wave_goodbye_01: "Dando tchau 1",
  wave_goodbye_02: "Dando tchau 2",
} as const;
export type Animation = keyof typeof ANIMATION_LABEL;
export const ANIMATIONS = Object.keys(ANIMATION_LABEL) as Animation[];
/** Vêm grátis com todo personagem (reaproveitadas). */
export const SELECTED_ANIMATIONS = [
  "idle",
  "agree",
  "cheer",
  "clap",
  "complain_01",
  "afraid",
  "scared_01",
  "fold_arms",
  "greet_02",
  "defeat_02",
  "depressed",
  "laugh_02",
  "look_around",
] as const satisfies readonly Animation[];
/** As que o cliente pode comprar (a biblioteca menos as que já vêm grátis). */
export const EXTRA_ANIMATIONS = ANIMATIONS.filter((a) => !(SELECTED_ANIMATIONS as readonly string[]).includes(a));
/**
 * Personagem em 3D: o cliente escolhe uma imagem (ou a ficha) e paga MODEL_PRICE_CENTS. O site gera a T-pose do
 * personagem com a roupa daquela imagem e o Tripo faz o modelo low poly com esqueleto, já com as animações grátis.
 */
export const MODEL_PRICE_CENTS = 500;
export const ANIMATIONS_PER_PACK = 2;
export const ANIMATION_PACK_PRICE_CENTS = 500;

export function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

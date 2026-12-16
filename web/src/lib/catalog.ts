/** Catálogo compartilhado entre front-end e API (sem segredos). Espelha docs/contrato-pipeline.md. */

export const STYLES = ["ps1", "ps2", "xbox360"] as const;
export type Style = (typeof STYLES)[number];

export const STYLE_INFO: Record<Style, { label: string; era: string; blurb: string; specs: string }> = {
  ps1: {
    label: "PS1",
    era: "1995 · 32 bits",
    blurb: "Polígonos crus, texturas pixeladas e aquele tremido nostálgico.",
    specs: "300–800 triângulos · textura 128 px · filtro nearest",
  },
  ps2: {
    label: "PS2",
    era: "2000 · 128 bits",
    blurb: "Formas mais suaves, sombras macias e brilho especular simples.",
    specs: "1.500–3.500 triângulos · textura 512 px",
  },
  xbox360: {
    label: "Xbox 360",
    era: "2005 · HD",
    blurb: "Normal map, especular e o visual HD da sétima geração.",
    specs: "6.000–12.000 triângulos · textura 1024 px · normal map",
  },
};

export const POSES = [
  "battle",
  "victory",
  "game_cover",
  "menu_portrait",
  "idle",
  "sitting",
  "running",
  "waving",
] as const;
export type Pose = (typeof POSES)[number];

export const POSE_LABEL: Record<Pose, string> = {
  battle: "Pose de batalha",
  victory: "Vitória",
  game_cover: "Capa de jogo",
  menu_portrait: "Retrato de menu",
  idle: "Parado",
  sitting: "Sentado",
  running: "Correndo",
  waving: "Acenando",
};

export const PACKAGES = ["basic", "complete"] as const;
export type PackageId = (typeof PACKAGES)[number];

export const PACKAGE_INFO: Record<PackageId, { label: string; poses: readonly Pose[]; allStyles: boolean; bullets: string[] }> = {
  basic: {
    label: "Pacote Básico",
    poses: ["battle", "victory", "game_cover", "menu_portrait"],
    allStyles: false,
    bullets: ["1 estilo à sua escolha", "4 poses em PNG", "Modelo 3D .glb com esqueleto"],
  },
  complete: {
    label: "Pacote Completo",
    poses: POSES,
    allStyles: true,
    bullets: ["Os 3 estilos (PS1, PS2 e Xbox 360)", "8 poses por estilo", "3 modelos 3D .glb com esqueleto"],
  },
};

export const STAGES = ["moderation", "standardize", "mesh", "rig", "stylize", "render", "upload"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  moderation: "Verificando a foto",
  standardize: "Padronizando o personagem em A-Pose",
  mesh: "Gerando o modelo 3D",
  rig: "Colocando o esqueleto",
  stylize: "Aplicando o estilo retrô",
  render: "Fotografando as poses",
  upload: "Salvando os arquivos",
};

export const ORDER_STATUSES = ["pending", "paid", "processing", "completed", "failed", "refunded"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

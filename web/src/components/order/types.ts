import type { Aspect, Look, OrderKind, OrderStatus, Outfit, PackageId, Pose, Stage } from "@/lib/catalog";

export type ImageLink = { url: string; download_url: string };

export type CustomPose = {
  id: string;
  prompt: string;
  aspect: Aspect;
  background: string | null;
  look: Look;
  outfit_text: string | null;
  partner_order_id: string | null;
  status: "processing" | "completed" | "failed";
  failure_reason: string | null;
  image: ImageLink | null;
  cutout: ImageLink | null;
  created_at: string;
  /** false: personagem e cenário gerados juntos (sem PNG do personagem). */
  separate: boolean;
};

/** Espelho de PublicOrder (src/lib/orders-service.ts) para o navegador. */
export type PublicOrder = {
  /** Nome dado pelo cliente ao personagem. */
  name: string | null;
  id: string;
  kind: OrderKind;
  parent_id: string | null;
  status: OrderStatus;
  package: PackageId | "credits" | "model" | "animations";
  outfit: Outfit | null;
  poses: Pose[];
  credits_qty: number;
  amount_cents: number;
  email_masked: string;
  payment: {
    method?: "pix" | "card";
    mp_payment_id?: string;
    status?: string;
    status_detail?: string;
    pix_qr_code?: string;
    pix_qr_code_base64?: string;
    ticket_url?: string;
    expires_at?: string;
  } | null;
  progress: number;
  stage: Stage | null;
  stage_message: string | null;
  failure_reason: string | null;
  can_regenerate: boolean;
  is_regenerating: boolean;
  results: {
    sheet: ImageLink;
    /** A ficha sem o cenário (PNG transparente), quando já foi gerada; e o andamento, quando foi pedida. */
    sheet_cutout: ImageLink | null;
    sheet_cutout_state: "processing" | "failed" | null;
    poses: (ImageLink & { pose: Pose })[];
  } | null;
  custom_poses: CustomPose[];
  credits_balance: number;
  /** Personagem: os personagens 3D já comprados, por imagem ("sheet" = a ficha, ou o id da imagem). */
  models3d: { id: string; source: string; status: OrderStatus }[];
  /** Preço do "Transformar em 3D" (null: 3D indisponível). */
  model_price_cents: number | null;
  /** Personagem 3D: a imagem de origem, a T-pose usada e os GLBs quando pronto. */
  model: {
    source_image: ImageLink | null;
    tpose: ImageLink | null;
    /** Com esqueleto, como saiu do Tripo. */
    glb: ImageLink | null;
    /** O mesmo com as animações grátis (cada uma com o seu nome). */
    animated: ImageLink | null;
    free_animations: string[];
  } | null;
  animation_purchases: {
    id: string;
    status: OrderStatus;
    animations: { id: string; glb: ImageLink | null }[];
  }[];
  /** Compra de animações: as escolhidas. */
  animations: string[];
  animation_pack: { size: number; price_cents: number };
  partners: { id: string; name: string | null; sheet_url: string }[];
  refund: { eligible: boolean; reason: string | null };
  pose_pack: { size: number; price_cents: number };
  mock_payment: boolean;
  free_grant: boolean;
  is_owner: boolean;
  created_at: string;
  completed_at: string | null;
};

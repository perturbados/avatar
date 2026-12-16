import type { OrderStatus, PackageId, Pose, Stage, Style } from "@/lib/catalog";

/** Espelho de PublicOrder (src/lib/orders-service.ts) para o navegador. */
export type PublicOrder = {
  id: string;
  status: OrderStatus;
  package: PackageId;
  styles: Style[];
  poses: Pose[];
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
  stage_style: Style | null;
  stage_message: string | null;
  failure_reason: string | null;
  can_regenerate: boolean;
  is_regenerating: boolean;
  results: Partial<
    Record<Style, { glb_url: string; glb_download_url: string; poses: { pose: Pose; url: string; download_url: string }[] }>
  > | null;
  mock_payment: boolean;
  free_grant: boolean;
  is_owner: boolean;
  created_at: string;
  completed_at: string | null;
};

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Box, Download, Film, Loader2, ShoppingCart, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ANIMATION_LABEL, EXTRA_ANIMATIONS, formatBRL, type Animation } from "@/lib/catalog";
import { cn } from "@/lib/utils";
import { BG, canEncodeVideo, exportAnimation, type VideoFormat } from "@/lib/video-export";
import type { ImageLink, PublicOrder } from "./types";

/** Elemento <model-viewer> (carregado só no navegador). */
type ModelViewerEl = HTMLElement & {
  src: string;
  animationName: string | undefined;
  currentTime: number;
  duration: number;
  loaded: boolean;
  cameraOrbit: string;
  cameraTarget: string;
  fieldOfView: string;
  maxCameraOrbit: string;
  play(opts?: { repetitions?: number }): void;
  pause(): void;
  jumpCameraToGoal(): void;
  getDimensions(): { x: number; y: number; z: number };
  getBoundingBoxCenter(): { x: number; y: number; z: number };
};

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & Record<string, unknown>;
    }
  }
}

const label = (id: string) => ANIMATION_LABEL[id as Animation] ?? id;
/** O Tripo exporta o boneco olhando para +X: a câmera de frente fica em 90°. */
const FRONT = 90;
const FOV = 30;

type Entry = { key: string; id: string; src: string; anim?: string; download: ImageLink | null; extra: boolean };

/** Página do personagem 3D: o que está sendo feito (antes de ficar pronto) ou o 3D pronto. */
export function ModelPanel({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const model = order.model;
  if (!model) return null;
  if (order.status === "completed" && model.glb && model.animated) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Box className="size-5 text-accent" /> Seu personagem em 3D
          </CardTitle>
          <CardDescription>
            Escolha uma animação para ver. Você pode baixar o vídeo dela ou o boneco 3D (arquivo GLB).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ReadyModel order={order} onChange={onChange} />
        </CardContent>
      </Card>
    );
  }
  const working = order.status === "paid" || order.status === "processing";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Box className="size-5 text-accent" /> Transformar em 3D
        </CardTitle>
        <CardDescription>
          A partir desta imagem, a gente faz o seu personagem em 3D, com a mesma roupa, pronto para animar.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <div className="flex gap-2">
          {model.source_image && <Thumb src={model.source_image.url} label="Imagem escolhida" />}
          {model.tpose && <Thumb src={model.tpose.url} label="T-pose" />}
        </div>
        <div className="space-y-4 text-sm">
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Boneco 3D low poly no estilo PS2, com esqueleto (abre no Blender, Unity, Unreal, Godot).</li>
            <li>{model.free_animations.length} animações prontas: parado, comemorando, aplaudindo, rindo e outras.</li>
            <li>Vídeo de cada animação para baixar e postar.</li>
            <li>Fica pronto uns 3 minutos depois do pagamento.</li>
          </ul>
          {order.status === "pending" && (
            <p className="text-xs text-muted-foreground">
              Como é feito na hora, logo depois do pagamento, não tem reembolso por desistência. Se der errado do nosso
              lado, o valor volta automaticamente (veja os{" "}
              <a href="/termos" target="_blank" className="underline">
                Termos de uso
              </a>
              ).
            </p>
          )}
          {working && (
            <p className="flex items-center gap-2 font-medium">
              <Loader2 className="size-4 animate-spin text-primary" />
              {order.stage_message ?? "Pagamento confirmado. Começando…"}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Thumb({ src, label }: { src: string; label: string }) {
  return (
    <figure className="w-1/2 space-y-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={label} className="aspect-[2/3] w-full rounded-lg border bg-muted/30 object-contain" />
      <figcaption className="text-center text-xs text-muted-foreground">{label}</figcaption>
    </figure>
  );
}

function ReadyModel({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const model = order.model!;
  const entries: Entry[] = [
    ...model.free_animations.map((id) => ({
      key: `free:${id}`,
      id,
      src: model.animated!.url,
      anim: id,
      download: null,
      extra: false,
    })),
    ...order.animation_purchases
      .filter((p) => p.status === "completed")
      .flatMap((p) =>
        p.animations
          .filter((a) => a.glb)
          .map((a) => ({ key: `${p.id}:${a.id}`, id: a.id, src: a.glb!.url, download: a.glb, extra: true })),
      ),
  ];
  const [current, setCurrent] = useState(entries[0]?.key ?? "");
  const entry = entries.find((e) => e.key === current) ?? entries[0] ?? null;
  const viewer = useRef<ModelViewerEl | null>(null);
  /** Vídeo sendo feito: o formato e quanto já foi (0 a 1). */
  const [making, setMaking] = useState<{ format: VideoFormat; done: number } | null>(null);
  const recording = !!making;
  const generating = order.animation_purchases.some((p) => p.status === "paid" || p.status === "processing");

  async function video(format: VideoFormat) {
    if (!entry) return;
    if (format !== "png" && !canEncodeVideo()) {
      toast.error("Este navegador não faz o vídeo. Use o Chrome, o Edge ou o Safari, ou baixe os PNGs.");
      return;
    }
    setMaking({ format, done: 0 });
    try {
      const { blob, ext } = await exportAnimation(entry.src, entry.anim, format, (done) => setMaking({ format, done }));
      const suffix = format === "green" ? "-fundo-verde" : format === "webm" || format === "png" ? "-sem-fundo" : "";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${order.name?.trim() || "personagem"}-${label(entry.id)}${suffix}.${ext}`.replace(/\s+/g, "-").toLowerCase();
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    } catch (err) {
      console.error(err);
      toast.error("Não foi possível fazer o vídeo neste navegador. Tente pelo Chrome.");
    }
    setMaking(null);
  }

  const videoButton = (format: VideoFormat, text: string, primary = false) => (
    <Button variant={primary ? "default" : "outline"} size="sm" onClick={() => video(format)} disabled={recording}>
      {making?.format === format ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Film data-icon="inline-start" />}
      {making?.format === format ? `Fazendo… ${Math.round(making.done * 100)}%` : text}
    </Button>
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Viewer ref={viewer} src={entry?.src ?? model.glb!.url} animation={entry?.anim} busy={recording} />
        <div className="space-y-4">
          <div className={cn("space-y-2", !entries.length && !generating && "hidden")}>
            <p className="text-sm font-medium">Animação</p>
            <div role="radiogroup" aria-label="Animação" className="flex flex-wrap gap-2">
              {entries.map((e) => (
                <Button
                  key={e.key}
                  type="button"
                  role="radio"
                  aria-checked={e.key === entry?.key}
                  size="sm"
                  variant={e.key === entry?.key ? "default" : "outline"}
                  disabled={recording}
                  onClick={() => setCurrent(e.key)}
                >
                  {e.extra && <Sparkles data-icon="inline-start" />}
                  {label(e.id)}
                </Button>
              ))}
            </div>
            {generating && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Gerando as animações compradas… leva cerca de 1 minuto.
              </p>
            )}
          </div>
          <div className={cn("flex flex-col gap-2 sm:flex-row sm:flex-wrap", !entry && "hidden")}>
            {entry?.download && (
              <Button variant="outline" nativeButton={false} render={<a href={entry.download.download_url} download />}>
                <Download data-icon="inline-start" />
                GLB desta animação
              </Button>
            )}
          </div>
          <div className={cn("space-y-2 border-t pt-4", !entry && "hidden")}>
            <p className="text-sm font-medium">Vídeo desta animação</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {videoButton("mp4", "Com fundo (MP4)", true)}
              {videoButton("webm", "Sem fundo (WebM)")}
              {videoButton("png", "Sem fundo (PNGs)")}
              {videoButton("green", "Fundo verde (MP4)")}
            </div>
            <p className="text-xs text-muted-foreground">
              Sem fundo é só o personagem, para pôr em cima de outro vídeo: o WebM abre no Premiere, DaVinci e After
              Effects; os PNGs (um por quadro, num .zip) abrem em qualquer editor. No CapCut, use o fundo verde com o
              recorte por cor (chroma key).
            </p>
          </div>
          <div className="space-y-2 border-t pt-4">
            <p className="text-sm font-medium">Modelo 3D (GLB)</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {model.free_animations.length > 0 && (
                <Button variant="outline" size="sm" nativeButton={false} render={<a href={model.animated!.download_url} download />}>
                  <Download data-icon="inline-start" />
                  Com as {model.free_animations.length} animações
                </Button>
              )}
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={model.glb!.download_url} download />}>
                <Download data-icon="inline-start" />
                Só o modelo com esqueleto
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Abre no Blender, Unity, Unreal, Godot e em visualizadores de GLB. Esqueleto padrão ActorCore.
            </p>
          </div>
        </div>
      </div>
      {order.is_owner && <BuyAnimations order={order} onChange={onChange} />}
    </div>
  );
}

/** Visualizador com câmera fixa: enquadra uma vez pelo tamanho do boneco e não reenquadra durante a animação. */
function Viewer({
  ref,
  src,
  animation,
  busy,
}: {
  ref: React.RefObject<ModelViewerEl | null>;
  src: string;
  animation?: string;
  busy: boolean;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void import("@google/model-viewer").then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const mv = ref.current;
    if (!mv || !ready) return;
    const frame = () => {
      const d = mv.getDimensions();
      const c = mv.getBoundingBoxCenter();
      // folga para os braços e as animações que sobem (pulo, comemoração)
      const dist = (Math.max(d.y, d.x * 1.2) * 1.4) / 2 / Math.tan(((FOV / 2) * Math.PI) / 180);
      mv.fieldOfView = `${FOV}deg`;
      mv.maxCameraOrbit = `auto auto ${dist * 2}m`;
      mv.cameraTarget = `${c.x}m ${c.y}m ${c.z}m`;
      mv.cameraOrbit = `${FRONT}deg 82deg ${dist}m`;
      mv.jumpCameraToGoal();
    };
    mv.addEventListener("load", frame);
    if (mv.loaded) frame();
    return () => mv.removeEventListener("load", frame);
  }, [ref, ready, src]);

  useEffect(() => {
    const mv = ref.current;
    if (!mv || !ready) return;
    mv.animationName = animation;
    mv.currentTime = 0;
    mv.play();
  }, [ref, ready, src, animation]);

  return (
    <div className="relative overflow-hidden rounded-lg border" style={{ aspectRatio: "3/4", background: BG_CSS }}>
      {ready ? (
        <model-viewer
          ref={ref}
          src={src}
          alt="Personagem em 3D"
          autoplay
          camera-controls={busy ? undefined : true}
          interaction-prompt="none"
          environment-image="neutral"
          shadow-intensity="0.6"
          style={{ width: "100%", height: "100%", background: "transparent" }}
        />
      ) : (
        <div className="flex size-full items-center justify-center">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      )}
    </div>
  );
}

const BG_CSS = `radial-gradient(circle at 50% 40%, ${BG[0]}, ${BG[1]})`;

/** Compra de animações extras (geradas sob medida para o personagem). */
function BuyAnimations({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const router = useRouter();
  const pack = order.animation_pack;
  const owned = new Set(order.animation_purchases.filter((p) => p.status !== "refunded").flatMap((p) => p.animations.map((a) => a.id)));
  const options = EXTRA_ANIMATIONS.filter((a) => !owned.has(a));
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [buying, setBuying] = useState(false);

  function toggle(id: string) {
    // cheio: a escolha mais antiga sai
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-pack.size)));
  }

  async function buy() {
    setBuying(true);
    const res = await fetch(`/api/orders/${order.id}/animations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ animations: chosen }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? "Não foi possível criar a cobrança.");
      setBuying(false);
      return;
    }
    if (data.free) {
      toast.success("Animações liberadas! Ficam prontas em cerca de 1 minuto.");
      setChosen([]);
      setOpen(false);
      await onChange();
      setBuying(false);
      return;
    }
    router.push(`/pedido/${data.id}`);
  }

  if (!options.length) return null;
  const price = pack.price_cents === 0 ? "grátis (dono)" : formatBRL(pack.price_cents);
  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm text-muted-foreground">
        <span>
          Quer outras? Dança, luta, esportes, sentar, dar tchau… {pack.size} animações à sua escolha por {price}.
        </span>
        <Button variant="outline" onClick={() => setOpen(true)}>
          <ShoppingCart data-icon="inline-start" />
          Ver mais animações
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Escolha {pack.size} animações</p>
        <Badge variant={chosen.length === pack.size ? "default" : "secondary"}>
          {chosen.length} de {pack.size}
        </Badge>
      </div>
      <div className="flex max-h-72 flex-wrap gap-2 overflow-y-auto rounded-lg border p-2">
        {options.map((id) => (
          <Button
            key={id}
            type="button"
            size="sm"
            aria-pressed={chosen.includes(id)}
            variant={chosen.includes(id) ? "default" : "outline"}
            className={cn(!chosen.includes(id) && chosen.length >= pack.size && "opacity-70")}
            onClick={() => toggle(id)}
          >
            {label(id)}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Feitas sob medida para o seu personagem, em cerca de 1 minuto depois do pagamento: cada uma com vídeo e
        modelo 3D animado (GLB). Como são geradas na hora, não têm reembolso por desistência (veja os{" "}
        <a href="/termos" target="_blank" className="underline">
          Termos de uso
        </a>
        ).
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={buy} disabled={buying || chosen.length !== pack.size}>
          {buying ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <ShoppingCart data-icon="inline-start" />}
          Liberar por {price}
        </Button>
        <Button variant="ghost" disabled={buying} onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

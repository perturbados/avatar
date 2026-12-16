"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Download,
  Loader2,
  RectangleHorizontal,
  RectangleVertical,
  RotateCcw,
  Share2,
  ShoppingCart,
  Sparkles,
  Square,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ASPECTS, ASPECT_INFO, CUSTOM_POSE_MAX_CHARS, POSE_LABEL, formatBRL, type Aspect } from "@/lib/catalog";
import type { CustomPose, ImageLink, PublicOrder } from "./types";

async function share(url: string, filename: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], filename, { type: blob.type || "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "Meu personagem de PS2", text: "Virei personagem de PS2! 🎮" });
      return;
    }
  } catch (err) {
    if ((err as Error).name === "AbortError") return;
  }
  // sem Web Share (desktop): baixa o arquivo para postar manualmente
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  toast.info("Imagem baixada: é só postar no Instagram ou TikTok.");
}

const IDEAS = [
  "tocando guitarra num palco com luzes coloridas",
  "surfando uma onda gigante",
  "de astronauta flutuando no espaço",
  "cozinhando uma pizza numa cozinha aconchegante",
  "andando de bicicleta numa rua com árvores no outono",
];

export function ResultsPanel({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const [regenerating, setRegenerating] = useState(false);

  async function regenerate() {
    if (!confirm("Gerar o personagem de novo? Você tem 1 nova geração grátis e o personagem e as poses do pacote serão substituídos.")) return;
    setRegenerating(true);
    const res = await fetch(`/api/orders/${order.id}/regenerate`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? "Não foi possível gerar de novo.");
    else toast.success("Nova geração iniciada!");
    await onChange();
    setRegenerating(false);
  }

  if (!order.results) return null;
  const { sheet, poses } = order.results;

  return (
    <div className="space-y-8">
      <Card>
        <CardHeader>
          <CardTitle>Seu personagem</CardTitle>
          <CardDescription>Baixe as imagens ou compartilhe direto do celular.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
          <figure className="space-y-3">
            <ImageCard image={sheet} alt="Ficha do personagem" label="Personagem" filename="personagem.png" />
          </figure>
          <ul className="grid grid-cols-2 gap-3 self-start">
            {poses.map((p) => (
              <li key={p.pose}>
                <ImageCard image={p} alt={POSE_LABEL[p.pose]} label={POSE_LABEL[p.pose]} filename={`pose-${p.pose}.png`} />
              </li>
            ))}
          </ul>
        </CardContent>
        {order.can_regenerate && order.is_owner && (
          <CardContent>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm text-muted-foreground">
              <span>Não ficou parecido? Você tem 1 nova geração grátis do personagem.</span>
              <Button variant="outline" onClick={regenerate} disabled={regenerating}>
                {regenerating ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
                Gerar de novo
              </Button>
            </div>
          </CardContent>
        )}
      </Card>

      <CustomPoses order={order} onChange={onChange} />
    </div>
  );
}

function CustomPoses({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<Aspect>("portrait");
  const [sending, setSending] = useState(false);
  const [buying, setBuying] = useState(false);
  const busy = order.status === "processing";
  const canCreate = order.is_owner && order.credits_balance > 0 && !busy;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (prompt.trim().length < 3) return toast.error("Descreva a pose ou a cena.");
    setSending(true);
    const res = await fetch(`/api/orders/${order.id}/poses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, aspect }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? "Não foi possível gerar a pose.");
    else {
      toast.success("Pose em produção! Fica pronta em cerca de 1 minuto.");
      setPrompt("");
    }
    await onChange();
    setSending(false);
  }

  async function buy() {
    setBuying(true);
    const res = await fetch(`/api/orders/${order.id}/credits`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? "Não foi possível criar a cobrança.");
      setBuying(false);
      return;
    }
    router.push(`/pedido/${data.id}`);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="size-5 text-accent" /> Poses do seu jeito
        </CardTitle>
        <CardDescription>
          Descreva a cena e o seu personagem aparece nela, com a mesma cara e o mesmo estilo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {order.is_owner && (
          <form onSubmit={create} className="space-y-3">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value.slice(0, CUSTOM_POSE_MAX_CHARS))}
              placeholder={`Ex.: ${IDEAS[order.id.charCodeAt(0) % IDEAS.length]}`}
              rows={3}
              disabled={!canCreate || sending}
              className="w-full min-w-0 resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30"
            />
            <div role="radiogroup" aria-label="Formato da imagem" className="flex flex-wrap gap-2">
              {ASPECTS.map((a) => {
                const Icon = ASPECT_ICON[a];
                return (
                  <Button
                    key={a}
                    type="button"
                    role="radio"
                    aria-checked={aspect === a}
                    size="sm"
                    variant={aspect === a ? "default" : "outline"}
                    disabled={!canCreate || sending}
                    onClick={() => setAspect(a)}
                  >
                    <Icon data-icon="inline-start" />
                    {ASPECT_INFO[a].label}
                  </Button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-muted-foreground">
                <Badge variant={order.credits_balance > 0 ? "default" : "secondary"} className="mr-2">
                  {order.credits_balance} {order.credits_balance === 1 ? "pose disponível" : "poses disponíveis"}
                </Badge>
                <span className="font-mono text-xs">
                  {prompt.length}/{CUSTOM_POSE_MAX_CHARS}
                </span>
              </span>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={buy} disabled={buying}>
                  {buying ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <ShoppingCart data-icon="inline-start" />}
                  +{order.pose_pack.size} poses por {formatBRL(order.pose_pack.price_cents)}
                </Button>
                <Button type="submit" disabled={!canCreate || sending}>
                  {sending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Sparkles data-icon="inline-start" />}
                  Gerar pose
                </Button>
              </div>
            </div>
            {busy && <p className="text-sm text-muted-foreground">Espere a nova geração do personagem terminar para criar poses.</p>}
          </form>
        )}

        {order.custom_poses.length > 0 ? (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {order.custom_poses.map((p) => (
              <li key={p.id}>
                <CustomPoseCard pose={p} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma pose personalizada ainda.</p>
        )}
      </CardContent>
    </Card>
  );
}

const ASPECT_ICON: Record<Aspect, typeof Square> = {
  portrait: RectangleVertical,
  square: Square,
  landscape: RectangleHorizontal,
};

function CustomPoseCard({ pose }: { pose: CustomPose }) {
  const ratio = ASPECT_INFO[pose.aspect ?? "portrait"].ratio;
  if (pose.status === "completed" && pose.image) {
    return (
      <ImageCard image={pose.image} alt={pose.prompt} label={pose.prompt} filename={`pose-${pose.id.slice(0, 8)}.png`} ratio={ratio} />
    );
  }
  return (
    <div style={{ aspectRatio: ratio }} className="flex flex-col items-center justify-center gap-3 rounded-lg border bg-muted/30 p-4 text-center">
      {pose.status === "processing" ? (
        <Loader2 className="size-6 animate-spin text-primary" />
      ) : (
        <AlertTriangle className="size-6 text-destructive" />
      )}
      <p className="line-clamp-3 text-xs">{pose.prompt}</p>
      <p className="text-xs text-muted-foreground">
        {pose.status === "processing"
          ? "Gerando…"
          : pose.failure_reason === "moderation"
            ? "Barrada pelo filtro de conteúdo. O crédito voltou."
            : "Não deu certo. O crédito voltou."}
      </p>
    </div>
  );
}

function ImageCard({
  image,
  alt,
  label,
  filename,
  ratio = "2/3",
}: {
  image: ImageLink;
  alt: string;
  label: string;
  filename: string;
  ratio?: string;
}) {
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/30">
      <a href={image.url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.url} alt={alt} loading="lazy" style={{ aspectRatio: ratio }} className="w-full object-cover" />
      </a>
      <div className="flex items-center justify-between gap-1 p-2">
        <span className="truncate text-xs" title={label}>
          {label}
        </span>
        <span className="flex shrink-0">
          <Button variant="ghost" size="icon-xs" aria-label="Compartilhar" onClick={() => share(image.url, filename)}>
            <Share2 />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Baixar" nativeButton={false} render={<a href={image.download_url} download />}>
            <Download />
          </Button>
        </span>
      </div>
    </div>
  );
}

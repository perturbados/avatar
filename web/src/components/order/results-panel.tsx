"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download, Loader2, RotateCcw, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { POSE_LABEL, STYLE_INFO, type Pose, type Style } from "@/lib/catalog";
import { cn } from "@/lib/utils";
import { ModelViewer } from "./model-viewer";
import type { PublicOrder } from "./types";

async function share(url: string, filename: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], filename, { type: blob.type || "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "Meu personagem retrô", text: "Virei personagem de jogo! 🎮" });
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

export function ResultsPanel({ order, onChange }: { order: PublicOrder; onChange: () => Promise<unknown> }) {
  const styles = Object.keys(order.results ?? {}) as Style[];
  const [regenerating, setRegenerating] = useState(false);

  async function regenerate() {
    if (!confirm("Gerar de novo? Você tem 1 nova geração grátis neste pedido e o resultado atual será substituído.")) return;
    setRegenerating(true);
    const res = await fetch(`/api/orders/${order.id}/regenerate`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? "Não foi possível gerar de novo.");
    else toast.success("Nova geração iniciada!");
    await onChange();
    setRegenerating(false);
  }

  if (!styles.length) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Seu personagem</CardTitle>
        <CardDescription>Gire o modelo, baixe o .glb e as poses ou compartilhe direto do celular.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue={styles[0]}>
          {styles.length > 1 && (
            <TabsList className="mb-4">
              {styles.map((s) => (
                <TabsTrigger key={s} value={s} className="font-heading text-[10px]">
                  {STYLE_INFO[s].label}
                </TabsTrigger>
              ))}
            </TabsList>
          )}
          {styles.map((s) => {
            const r = order.results![s]!;
            return (
              <TabsContent key={s} value={s} className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
                <div className="space-y-3">
                  <ModelViewer src={r.glb_url} alt={`Modelo 3D estilo ${STYLE_INFO[s].label}`} />
                  <Button className="w-full" nativeButton={false} render={<a href={r.glb_download_url} download />}>
                    <Download data-icon="inline-start" /> Baixar modelo 3D (.glb)
                  </Button>
                </div>
                <ul className="grid grid-cols-2 gap-3 self-start">
                  {r.poses.map(({ pose, url, download_url }) => (
                    <PoseCard key={pose} pose={pose} style={s} url={url} downloadUrl={download_url} />
                  ))}
                </ul>
              </TabsContent>
            );
          })}
        </Tabs>
        {order.can_regenerate && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm text-muted-foreground">
            <span>Não curtiu? Você tem 1 nova geração grátis.</span>
            <Button variant="outline" onClick={regenerate} disabled={regenerating}>
              {regenerating ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
              Gerar de novo
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PoseCard({ pose, style, url, downloadUrl }: { pose: Pose; style: Style; url: string; downloadUrl: string }) {
  return (
    <li className="overflow-hidden rounded-lg border bg-muted/30">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={`${POSE_LABEL[pose]} (${STYLE_INFO[style].label})`}
        loading="lazy"
        className={cn("aspect-[3/4] w-full object-cover", style === "ps1" && "pixelated")}
      />
      <div className="flex items-center justify-between gap-1 p-2">
        <span className="truncate text-xs">{POSE_LABEL[pose]}</span>
        <span className="flex">
          <Button variant="ghost" size="icon-xs" aria-label="Compartilhar" onClick={() => share(url, `${style}-${pose}.png`)}>
            <Share2 />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Baixar" nativeButton={false} render={<a href={downloadUrl} download />}>
            <Download />
          </Button>
        </span>
      </div>
    </li>
  );
}

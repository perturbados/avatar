"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ImagePlus, Loader2, LogIn, ShieldCheck, Sun, User, X } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { OUTFIT_LABEL, OUTFITS, PACKAGE_INFO, PACKAGES, formatBRL, type Outfit, type PackageId } from "@/lib/catalog";
import { cn } from "@/lib/utils";

const ACCEPT = ["image/jpeg", "image/png", "image/webp"];

export function CreateOrderForm({
  initialPackage,
  prices: basePrices,
  adminPrices,
  maxMb,
}: {
  initialPackage: PackageId;
  prices: Record<PackageId, number>;
  adminPrices: Record<PackageId, number>;
  maxMb: number;
}) {
  const router = useRouter();
  const session = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [pkg, setPkg] = useState<PackageId>(initialPackage);
  const [outfit, setOutfit] = useState<Outfit>("auto");
  const [consent, setConsent] = useState(false);
  const [free, setFree] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // libera a URL de prévia ao trocar de foto ou sair da página
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function choose(f: File | null) {
    setFile(f);
    setPreview(f ? URL.createObjectURL(f) : null);
  }

  function pick(f: File | undefined | null) {
    if (!f) return;
    if (!ACCEPT.includes(f.type)) return toast.error("Use uma foto JPG, PNG ou WEBP.");
    if (f.size > maxMb * 1024 * 1024) return toast.error(`A foto deve ter no máximo ${maxMb} MB.`);
    choose(f);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return toast.error("Envie uma foto.");
    if (!consent) return toast.error("Confirme o consentimento para continuar.");
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("image", file);
      fd.set("package", pkg);
      fd.set("outfit", outfit);
      fd.set("consent", "true");
      if (free) fd.set("free", "true");
      const res = await fetch("/api/orders", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Não foi possível criar o pedido.");
      router.push(`/pedido/${data.id}`);
    } catch (err) {
      toast.error((err as Error).message);
      setSubmitting(false);
    }
  }

  if (session.loading) return <Skeleton className="h-96 w-full" />;

  if (!session.user) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Entre com sua conta Perturbados</CardTitle>
          <CardDescription>
            Usamos a conta Perturbados (Google, link por e-mail ou senha) para que só você tenha acesso aos seus
            personagens. Leva menos de um minuto.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button nativeButton={false} render={<a href={session.loginUrl ?? "#"} />}>
            <LogIn data-icon="inline-start" /> Entrar ou criar conta
          </Button>
        </CardContent>
      </Card>
    );
  }

  const isAdmin = session.user.is_admin;
  const isOwner = session.user.is_owner;
  // Só exibição: o servidor decide o preço de verdade (e confere o admin em tempo real).
  const prices: Record<PackageId, number> = isAdmin ? adminPrices : basePrices;

  return (
    <form onSubmit={submit} className="space-y-8">
      {/* 1. Foto */}
      <section className="space-y-3">
        <h2 className="font-heading text-xs text-primary">1 · Sua foto</h2>
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            pick(e.dataTransfer.files?.[0]);
          }}
          className={cn(
            "relative flex min-h-56 cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-card p-6 text-center transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/50",
          )}
        >
          {preview ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview} alt="Prévia da foto" className="max-h-72 rounded-lg object-contain" />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={(e) => {
                  e.stopPropagation();
                  choose(null);
                }}
              >
                <X data-icon="inline-start" /> Trocar foto
              </Button>
            </>
          ) : (
            <>
              <ImagePlus className="size-10 text-muted-foreground" />
              <p className="font-medium">Arraste a foto aqui ou clique para escolher</p>
              <p className="text-sm text-muted-foreground">JPG, PNG ou WEBP até {maxMb} MB</p>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT.join(",")}
            className="hidden"
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </div>
        <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-3">
          <li className="flex gap-2"><Sun className="size-4 shrink-0 text-accent" /> Boa luz, sem contraluz</li>
          <li className="flex gap-2"><User className="size-4 shrink-0 text-accent" /> Rosto visível, de frente</li>
          <li className="flex gap-2"><ImagePlus className="size-4 shrink-0 text-accent" /> Selfie também funciona</li>
        </ul>
      </section>

      {/* 2. Pacote */}
      <section className="space-y-3">
        <h2 className="font-heading text-xs text-primary">2 · Pacote</h2>
        <RadioGroup value={pkg} onValueChange={(v) => setPkg(v as PackageId)} className="grid gap-3 sm:grid-cols-2">
          {PACKAGES.map((p) => (
            <Label
              key={p}
              htmlFor={`pkg-${p}`}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4 font-normal",
                pkg === p && "border-primary ring-1 ring-primary",
              )}
            >
              <RadioGroupItem id={`pkg-${p}`} value={p} className="mt-1" />
              <div className="space-y-1">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-medium">{PACKAGE_INFO[p].label}</span>
                  <span className={cn("font-heading text-xs", free && "line-through opacity-50")}>{formatBRL(prices[p])}</span>
                </div>
                <p className="text-sm text-muted-foreground">{PACKAGE_INFO[p].bullets.join(" · ")}</p>
              </div>
            </Label>
          ))}
        </RadioGroup>
      </section>

      {/* 3. Roupa */}
      <section className="space-y-3">
        <h2 className="font-heading text-xs text-primary">3 · Roupa</h2>
        <p className="text-sm text-muted-foreground">
          A parte de cima vem da sua foto. Se ela não mostra o corpo inteiro, escolha o que vai na parte de baixo.
        </p>
        <RadioGroup value={outfit} onValueChange={(v) => setOutfit(v as Outfit)} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {OUTFITS.map((o) => (
            <Label
              key={o}
              htmlFor={`outfit-${o}`}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-xl border bg-card p-3 text-sm font-normal",
                outfit === o && "border-primary ring-1 ring-primary",
              )}
            >
              <RadioGroupItem id={`outfit-${o}`} value={o} />
              {OUTFIT_LABEL[o]}
            </Label>
          ))}
        </RadioGroup>
      </section>

      {isAdmin && (
        <Alert className="border-primary/40">
          <ShieldCheck />
          <AlertTitle>Você é admin dos Perturbados</AlertTitle>
          <AlertDescription>
            {isOwner ? (
              <Label className="mt-2 flex items-center gap-2 font-normal text-foreground">
                <Checkbox checked={free} onCheckedChange={(v) => setFree(v === true)} />
                Gerar sem pagamento (fica registrado no seu nome e tem limite diário)
              </Label>
            ) : (
              "Os preços acima já estão com o valor de admin."
            )}
          </AlertDescription>
        </Alert>
      )}

      <Label className="flex items-start gap-3 font-normal leading-relaxed text-muted-foreground">
        <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" />
        Tenho direito de uso desta foto e autorizo o processamento dela para gerar o personagem. A foto original é apagada
        automaticamente em até 7 dias.
      </Label>

      <Button type="submit" size="lg" className="h-11 w-full text-base" disabled={submitting}>
        {submitting && <Loader2 className="animate-spin" data-icon="inline-start" />}
        {free ? "Gerar agora (admin)" : `Continuar para o pagamento · ${formatBRL(prices[pkg])}`}
      </Button>
    </form>
  );
}

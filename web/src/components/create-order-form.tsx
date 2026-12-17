"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ImagePlus,
  Loader2,
  LogIn,
  ShieldCheck,
  Sun,
  User,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { loginTo, useSession } from "@/hooks/use-session";
import { ORDER_NAME_MAX_CHARS, PACKAGE_INFO, formatBRL } from "@/lib/catalog";
import { cn } from "@/lib/utils";

const ACCEPT = ["image/jpeg", "image/png", "image/webp"];

export function CreateOrderForm({
  price: basePrice,
  adminPrice,
  maxMb,
}: {
  price: number;
  /** Preço para membros oficiais (Perturbado Oficial ou admin); o dono do projeto ainda pode gerar sem pagar. */
  adminPrice: number;
  maxMb: number;
}) {
  const router = useRouter();
  const session = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState("");
  const [free, setFree] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // libera a URL de prévia ao trocar de foto ou sair da página
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  function choose(f: File | null) {
    setFile(f);
    setPreview(f ? URL.createObjectURL(f) : null);
  }

  function pick(f: File | undefined | null) {
    if (!f) return;
    if (!ACCEPT.includes(f.type))
      return toast.error("Use uma foto JPG, PNG ou WEBP.");
    if (f.size > maxMb * 1024 * 1024)
      return toast.error(`A foto deve ter no máximo ${maxMb} MB.`);
    choose(f);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return toast.error("Envie uma foto.");
    if (!consent)
      return toast.error("Confirme o consentimento para continuar.");
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("image", file);
      fd.set("package", "basic");
      if (name.trim()) fd.set("name", name.trim());
      fd.set("consent", "true");
      if (free) fd.set("free", "true");
      const res = await fetch("/api/orders", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(data.error ?? "Não foi possível criar o pedido.");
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
            Usamos a conta Perturbados (Google, link por e-mail ou senha) para
            que só você tenha acesso aos seus personagens. Leva menos de um
            minuto.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            nativeButton={false}
            render={<a href={loginTo(session.loginUrl, "/criar") ?? "#"} />}
          >
            <LogIn data-icon="inline-start" /> Entrar ou criar conta
          </Button>
        </CardContent>
      </Card>
    );
  }

  const isAdmin = session.user.is_admin;
  const isMember = session.user.is_admin || session.user.is_perturbado;
  const isOwner = session.user.is_owner;
  // Só exibição: o servidor decide o preço de verdade (e confere o membro em tempo real).
  const price = isMember ? adminPrice : basePrice;

  return (
    <form onSubmit={submit} className="space-y-8">
      {/* 1. Foto */}
      <section className="space-y-3">
        <h2 className="font-heading text-xs text-primary">1 · Sua foto</h2>
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) =>
            (e.key === "Enter" || e.key === " ") && inputRef.current?.click()
          }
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
            dragging
              ? "border-primary bg-primary/5"
              : "border-border hover:border-primary/50",
          )}
        >
          {preview ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview}
                alt="Prévia da foto"
                className="max-h-72 rounded-lg object-contain"
              />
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
              <p className="font-medium">
                Arraste a foto aqui ou clique para escolher
              </p>
              <p className="text-sm text-muted-foreground">
                JPG, PNG ou WEBP até {maxMb} MB
              </p>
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
          <li className="flex gap-2">
            <Sun className="size-4 shrink-0 text-accent" /> Boa luz, sem
            contraluz
          </li>
          <li className="flex gap-2">
            <User className="size-4 shrink-0 text-accent" /> Rosto visível, de
            frente
          </li>
          <li className="flex gap-2">
            <ImagePlus className="size-4 shrink-0 text-accent" /> Selfie também
            funciona
          </li>
        </ul>
      </section>

      {/* Nome (opcional): é o que aparece em "Meus pedidos" */}
      <section className="space-y-2">
        <Label htmlFor="order-name">
          Nome do personagem{" "}
          <span className="font-normal text-muted-foreground">(opcional)</span>
        </Label>
        <Input
          id="order-name"
          value={name}
          onChange={(e) =>
            setName(e.target.value.slice(0, ORDER_NAME_MAX_CHARS))
          }
          placeholder="Ex.: Eu no rolê, Presente da Ana"
        />
        <p className="text-xs text-muted-foreground">
          Ajuda a achar o personagem em Meus pedidos. Dá para mudar depois.
        </p>
      </section>

      {/* 2. Pacote */}
      <section className="space-y-3">
        <h2 className="font-heading text-xs text-primary">2 · Pacote</h2>
        <div className="rounded-xl border border-primary bg-card p-4 ring-1 ring-primary">
          <div className="flex items-baseline justify-between gap-4">
            <span className="font-medium">{PACKAGE_INFO.basic.label}</span>
            <span
              className={cn(
                "font-heading text-xs",
                free && "line-through opacity-50",
              )}
            >
              {formatBRL(price)}
            </span>
          </div>
          {isMember && (
            <p className="mt-1 text-xs text-muted-foreground">
              Preço de membro Perturbado. Clientes pagam {formatBRL(basePrice)}.
            </p>
          )}
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {PACKAGE_INFO.basic.bullets.map((b) => (
              <li key={b}>· {b}</li>
            ))}
          </ul>
        </div>
      </section>

      {isAdmin && (
        <Alert className="border-primary/40">
          <ShieldCheck />
          <AlertTitle>Você é admin dos Perturbados</AlertTitle>
          <AlertDescription>
            {isOwner ? (
              <Label className="mt-2 flex items-center gap-2 font-normal text-foreground">
                <Checkbox
                  checked={free}
                  onCheckedChange={(v) => setFree(v === true)}
                />
                Gerar sem pagamento (fica registrado no seu nome e tem limite
                diário)
              </Label>
            ) : (
              "Os preços acima já estão com o valor de membro."
            )}
          </AlertDescription>
        </Alert>
      )}

      <Label className="flex items-start gap-3 font-normal leading-relaxed text-muted-foreground">
        <Checkbox
          checked={consent}
          onCheckedChange={(v) => setConsent(v === true)}
          className="mt-0.5"
        />
        <span>
          Tenho direito de uso desta foto e autorizo o processamento dela para
          gerar o personagem. A foto original é apagada automaticamente em até 7
          dias. Sei que o reembolso por desistência só é possível antes de gerar
          a primeira imagem. Li e concordo com os{" "}
          <Link
            href="/termos"
            target="_blank"
            className="text-primary underline"
          >
            Termos de uso
          </Link>{" "}
          e a{" "}
          <Link
            href="/privacidade"
            target="_blank"
            className="text-primary underline"
          >
            Política de privacidade
          </Link>
          .
        </span>
      </Label>

      <Button
        type="submit"
        size="lg"
        className="h-11 w-full text-base"
        disabled={submitting}
      >
        {submitting && (
          <Loader2 className="animate-spin" data-icon="inline-start" />
        )}
        {free
          ? "Gerar agora (admin)"
          : `Continuar para o pagamento · ${formatBRL(price)}`}
      </Button>
    </form>
  );
}

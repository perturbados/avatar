"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Box,
  Download,
  Loader2,
  PenLine,
  RectangleHorizontal,
  RectangleVertical,
  RotateCcw,
  Share2,
  Shirt,
  ShoppingCart,
  Sparkles,
  Square,
  UserRound,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ASPECTS,
  ASPECT_INFO,
  BACKGROUND_MAX_CHARS,
  CUSTOM_POSE_MAX_CHARS,
  LOOKS,
  LOOK_LABEL,
  OUTFIT_TEXT_MAX_CHARS,
  POSE_LABEL,
  REGEN_NOTE_MAX_CHARS,
  formatBRL,
  type Aspect,
  type Look,
} from "@/lib/catalog";
import { cn } from "@/lib/utils";
import type { CustomPose, ImageLink, PublicOrder } from "./types";

async function share(url: string, filename: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], filename, { type: blob.type || "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: "Meu personagem de PS2",
        text: "Virei personagem de PS2! 🎮",
      });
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

const POSE_IDEAS = [
  "acenando com um sorriso",
  "tocando guitarra, empolgado",
  "andando de skate, fazendo uma manobra",
  "sentado lendo um livro",
  "comemorando com os braços para cima",
];
const BG_IDEAS = [
  "uma praia ao pôr do sol",
  "uma rua de cidade com prédios e árvores",
  "um quarto aconchegante com videogame",
  "um parque com grama e lago",
  "um palco de show com luzes",
];

const textareaCls =
  "w-full min-w-0 resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30";

export function ResultsPanel({
  order,
  onChange,
}: {
  order: PublicOrder;
  onChange: () => Promise<unknown>;
}) {
  const [regenerating, setRegenerating] = useState(false);
  // "Gerar de novo" abre um campo para dizer o que mudar antes de confirmar
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenNote, setRegenNote] = useState("");

  async function regenerate(e: React.FormEvent) {
    e.preventDefault();
    setRegenerating(true);
    const res = await fetch(`/api/orders/${order.id}/regenerate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: regenNote.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? "Não foi possível gerar de novo.");
    else {
      toast.success("Nova geração iniciada!");
      setRegenOpen(false);
      setRegenNote("");
    }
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
          <CardDescription>
            É ele que aparece em todas as suas imagens.
            {order.is_owner && order.model_price_cents !== null && (
              <>
                {" "}
                Quer ele em 3D? Use <strong>Transformar em 3D</strong> na ficha ou numa imagem com ele sozinho e
                separado do cenário: o boneco 3D sai com a roupa daquela imagem.
              </>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent
          className={
            poses.length ? "grid gap-6 lg:grid-cols-[1fr_1.4fr]" : "max-w-xs"
          }
        >
          <figure className="space-y-3">
            <ImageCard
              image={sheet}
              cutout={order.results.sheet_cutout}
              alt="Ficha do personagem"
              label="Personagem"
              filename="personagem.png"
              to3d={<To3dButton order={order} source="sheet" />}
              extra={
                !order.results.sheet_cutout && order.is_owner ? (
                  <SheetPngButton
                    orderId={order.id}
                    state={order.results.sheet_cutout_state}
                    disabled={order.status === "processing"}
                    onChange={onChange}
                  />
                ) : null
              }
            />
          </figure>
          {poses.length > 0 && (
            <ul className="grid grid-cols-2 gap-3 self-start">
              {poses.map((p) => (
                <li key={p.pose}>
                  <ImageCard
                    image={p}
                    alt={POSE_LABEL[p.pose]}
                    label={POSE_LABEL[p.pose]}
                    filename={`pose-${p.pose}.png`}
                  />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
        {order.can_regenerate && order.is_owner && (
          <CardContent>
            {!regenOpen ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm text-muted-foreground">
                <span>
                  Não ficou parecido? Você tem 1 nova geração grátis do
                  personagem.
                </span>
                <Button variant="outline" onClick={() => setRegenOpen(true)}>
                  <RotateCcw data-icon="inline-start" />
                  Gerar de novo
                </Button>
              </div>
            ) : (
              <form onSubmit={regenerate} className="space-y-3 border-t pt-4">
                <Label htmlFor="regen-note">
                  O que você quer de diferente?{" "}
                  <span className="font-normal text-muted-foreground">
                    (opcional)
                  </span>
                </Label>
                <textarea
                  id="regen-note"
                  value={regenNote}
                  onChange={(e) =>
                    setRegenNote(e.target.value.slice(0, REGEN_NOTE_MAX_CHARS))
                  }
                  placeholder="Ex.: cabelo mais curto e mais escuro, sem barba, rosto mais fino"
                  rows={2}
                  autoFocus
                  disabled={regenerating}
                  className={textareaCls}
                />
                <p className="text-xs text-muted-foreground">
                  É a sua nova geração grátis: o personagem atual será
                  substituído (as imagens já feitas continuam).
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={regenerating}>
                    {regenerating ? (
                      <Loader2
                        className="animate-spin"
                        data-icon="inline-start"
                      />
                    ) : (
                      <RotateCcw data-icon="inline-start" />
                    )}
                    Gerar de novo
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={regenerating}
                    onClick={() => setRegenOpen(false)}
                  >
                    Cancelar
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        )}
      </Card>

      <CustomPoses order={order} onChange={onChange} />
    </div>
  );
}

function CustomPoses({
  order,
  onChange,
}: {
  order: PublicOrder;
  onChange: () => Promise<unknown>;
}) {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [background, setBackground] = useState("");
  const [look, setLook] = useState<Look>("current");
  const [outfitText, setOutfitText] = useState("");
  const [aspect, setAspect] = useState<Aspect>("portrait");
  const [partner, setPartner] = useState<string | null>(null);
  // marcado: personagem idêntico à ficha, colado no cenário, com PNG; desmarcado: tudo junto (cenário na frente dele)
  const [separate, setSeparate] = useState(true);
  const chosen = order.partners.find((p) => p.id === partner) ?? null;
  const [sending, setSending] = useState(false);
  const [buying, setBuying] = useState(false);
  const busy = order.status === "processing";
  const canCreate = order.is_owner && order.credits_balance > 0 && !busy;
  const off = !canCreate || sending;
  const n = order.id.charCodeAt(0);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (prompt.trim().length < 3) return toast.error("Descreva a pose.");
    if (look === "custom" && outfitText.trim().length < 3)
      return toast.error("Descreva a roupa ou escolha uma das opções.");
    setSending(true);
    const res = await fetch(`/api/orders/${order.id}/poses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        background,
        look,
        outfit_text: look === "custom" ? outfitText : undefined,
        aspect,
        partner_order_id: partner ?? undefined,
        separate,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? "Não foi possível gerar a imagem.");
    else {
      toast.success("Imagem em produção! Fica pronta em cerca de 1 minuto.");
      setPrompt("");
    }
    await onChange();
    setSending(false);
  }

  async function buy() {
    setBuying(true);
    const res = await fetch(`/api/orders/${order.id}/credits`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? "Não foi possível criar a cobrança.");
      setBuying(false);
      return;
    }
    if (data.free) {
      toast.success(`+${order.pose_pack.size} imagens liberadas.`);
      await onChange();
      setBuying(false);
      return;
    }
    router.push(`/pedido/${data.id}`);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="size-5 text-accent" /> Suas imagens
        </CardTitle>
        <CardDescription>
          Monte cada imagem: a pose, o fundo e a roupa. Com o personagem
          separado do cenário, ela vem também com o personagem recortado (PNG
          transparente).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {order.is_owner && (
          <form onSubmit={create} className="space-y-5">
            {order.partners.length > 0 && (
              <div className="space-y-2">
                <Label id="who-label">Quem aparece</Label>
                <div
                  role="radiogroup"
                  aria-labelledby="who-label"
                  className="flex flex-wrap items-stretch gap-2"
                >
                  <WhoOption
                    checked={partner === null}
                    disabled={off}
                    onClick={() => setPartner(null)}
                    label={
                      order.name ? `Só ${order.name}` : "Só este personagem"
                    }
                    caption={order.name || "Só este"}
                  >
                    {order.results && <Thumb src={order.results.sheet.url} />}
                  </WhoOption>
                  {order.partners.map((p, i) => {
                    const other = p.name || `Personagem ${i + 2}`;
                    return (
                      <WhoOption
                        key={p.id}
                        checked={partner === p.id}
                        disabled={off}
                        onClick={() => setPartner(p.id)}
                        label={`Junto com ${other}`}
                        caption={`+ ${other}`}
                      >
                        {order.results && (
                          <Thumb src={order.results.sheet.url} />
                        )}
                        <span className="self-center text-muted-foreground">
                          +
                        </span>
                        <Thumb src={p.sheet_url} />
                      </WhoOption>
                    );
                  })}
                </div>
                {chosen && <DuoHint me={order.name} other={chosen.name} />}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="pose-text">Pose</Label>
              <textarea
                id="pose-text"
                value={prompt}
                onChange={(e) =>
                  setPrompt(e.target.value.slice(0, CUSTOM_POSE_MAX_CHARS))
                }
                placeholder={`Ex.: ${POSE_IDEAS[n % POSE_IDEAS.length]}`}
                rows={2}
                disabled={off}
                className={textareaCls}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bg-text">
                Fundo{" "}
                <span className="font-normal text-muted-foreground">
                  (opcional)
                </span>
              </Label>
              <textarea
                id="bg-text"
                value={background}
                onChange={(e) =>
                  setBackground(e.target.value.slice(0, BACKGROUND_MAX_CHARS))
                }
                placeholder={`Ex.: ${BG_IDEAS[n % BG_IDEAS.length]}`}
                rows={2}
                disabled={off}
                className={textareaCls}
              />
            </div>
            <div className="space-y-2">
              <Label id="look-label">Roupa</Label>
              <div
                role="radiogroup"
                aria-labelledby="look-label"
                className="flex flex-wrap gap-2"
              >
                {LOOKS.map((l) => (
                  <Button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={look === l}
                    size="sm"
                    variant={look === l ? "default" : "outline"}
                    disabled={off}
                    onClick={() => setLook(l)}
                  >
                    {l === "current" && <Shirt data-icon="inline-start" />}
                    {l === "custom" && <PenLine data-icon="inline-start" />}
                    {LOOK_LABEL[l]}
                  </Button>
                ))}
              </div>
              {look === "custom" && (
                <Input
                  value={outfitText}
                  onChange={(e) =>
                    setOutfitText(
                      e.target.value.slice(0, OUTFIT_TEXT_MAX_CHARS),
                    )
                  }
                  placeholder="Ex.: jaqueta jeans, camiseta branca e tênis vermelho"
                  disabled={off}
                  aria-label="Descreva a roupa"
                  autoFocus
                />
              )}
            </div>
            <div className="space-y-2">
              <Label id="aspect-label">Formato</Label>
              <div
                role="radiogroup"
                aria-labelledby="aspect-label"
                className="flex flex-wrap gap-2"
              >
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
                      disabled={off}
                      onClick={() => setAspect(a)}
                    >
                      <Icon data-icon="inline-start" />
                      {ASPECT_INFO[a].label}
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Checkbox
                id="separate"
                checked={separate}
                onCheckedChange={(v) => setSeparate(v === true)}
                disabled={off}
                className="mt-0.5"
              />
              <div className="space-y-1">
                <Label htmlFor="separate">Personagem separado do cenário</Label>
                <p className="text-xs text-muted-foreground">
                  {separate
                    ? "O personagem fica idêntico ao da ficha e vem também em PNG, sem fundo. Ele fica sempre na frente do cenário."
                    : "Personagem e cenário feitos juntos: partes do cenário podem ficar na frente dele (dentro de um carro, atrás de uma mesa). Não vem o PNG do personagem, ele pode mudar um pouco em relação à ficha e a imagem não pode virar 3D."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <Badge
                variant={order.credits_balance > 0 ? "default" : "secondary"}
              >
                {order.credits_balance}{" "}
                {order.credits_balance === 1
                  ? "imagem disponível"
                  : "imagens disponíveis"}
              </Badge>
              {/* no celular: botões ocupando a largura, "Gerar imagem" primeiro */}
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
                <Button
                  type="button"
                  variant="outline"
                  onClick={buy}
                  disabled={buying}
                  className="order-2 w-full sm:order-1 sm:w-auto"
                >
                  {buying ? (
                    <Loader2
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <ShoppingCart data-icon="inline-start" />
                  )}
                  {order.pose_pack.price_cents === 0
                    ? `+${order.pose_pack.size} imagens grátis (dono)`
                    : `+${order.pose_pack.size} imagens por ${formatBRL(order.pose_pack.price_cents)}`}
                </Button>
                <Button
                  type="submit"
                  disabled={off}
                  size="lg"
                  className="order-1 w-full sm:order-2 sm:w-auto"
                >
                  {sending ? (
                    <Loader2
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <Sparkles data-icon="inline-start" />
                  )}
                  Gerar imagem
                </Button>
              </div>
            </div>
            {order.pose_pack.price_cents > 0 && (
              <p className="text-xs text-muted-foreground">
                Comprando mais {order.pose_pack.size} imagens, o reembolso por
                desistência só é possível antes de gerar alguma delas (veja os{" "}
                <a href="/termos" target="_blank" className="underline">
                  Termos de uso
                </a>
                ).
              </p>
            )}
            {busy && (
              <p className="text-sm text-muted-foreground">
                Espere a nova geração do personagem terminar para criar imagens.
              </p>
            )}
          </form>
        )}

        {order.custom_poses.length > 0 ? (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {order.custom_poses.map((p) => (
              <li key={p.id}>
                <CustomPoseCard pose={p} order={order} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhuma imagem ainda. Monte a primeira acima.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** Dica da pose em dupla: com os dois nomes, mostra que dá para chamar cada um pelo nome. */
function DuoHint({ me, other }: { me: string | null; other: string | null }) {
  if (me && other) {
    return (
      <p className="text-xs text-muted-foreground">
        Os dois saem juntos na mesma imagem. Chame cada um pelo nome na pose
        (ex.: &quot;{me} do lado esquerdo apertando a mão de {other}, do lado
        direito&quot;). Imagens a dois não viram 3D.
      </p>
    );
  }
  return (
    <p className="text-xs text-muted-foreground">
      Os dois saem juntos na mesma imagem (imagens a dois não viram 3D). Descreva a pose dos dois (ex.:
      &quot;os dois de costas um para o outro&quot;). Para chamar cada um pelo
      nome, dê um nome{" "}
      {me
        ? "ao outro personagem"
        : other
          ? "a este personagem (no lápis, no topo da página)"
          : "aos dois personagens (no lápis, no topo da página de cada um)"}
      .
    </p>
  );
}

function WhoOption({
  checked,
  disabled,
  onClick,
  label,
  caption,
  children,
}: {
  checked: boolean;
  disabled: boolean;
  onClick: () => void;
  label: string;
  caption: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex max-w-40 flex-col items-center gap-1 rounded-lg border bg-card p-1.5 transition-colors hover:border-primary/60 disabled:cursor-not-allowed disabled:opacity-50",
        checked && "border-primary ring-1 ring-primary",
      )}
    >
      <span className="flex gap-1">{children}</span>
      <span className="w-full truncate text-center text-xs">{caption}</span>
    </button>
  );
}

function Thumb({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className="h-16 w-11 rounded object-cover" />;
}

const ASPECT_ICON: Record<Aspect, typeof Square> = {
  portrait: RectangleVertical,
  square: Square,
  landscape: RectangleHorizontal,
};

function CustomPoseCard({ pose, order }: { pose: CustomPose; order: PublicOrder }) {
  const ratio = ASPECT_INFO[pose.aspect ?? "portrait"].ratio;
  const label = [
    pose.partner_order_id ? "a dois" : null,
    pose.prompt,
    pose.background,
  ]
    .filter(Boolean)
    .join(" · ");
  if (pose.status === "completed" && pose.image) {
    return (
      <ImageCard
        image={pose.image}
        cutout={pose.cutout}
        alt={label}
        label={label}
        filename={`imagem-${pose.id.slice(0, 8)}.png`}
        ratio={ratio}
        // a dois ou com o personagem junto do cenário: não vira 3D
        to3d={!pose.partner_order_id && pose.separate ? <To3dButton order={order} source={pose.id} /> : null}
      />
    );
  }
  return (
    <div
      style={{ aspectRatio: ratio }}
      className="flex flex-col items-center justify-center gap-3 rounded-lg border bg-muted/30 p-4 text-center"
    >
      {pose.status === "processing" ? (
        <Loader2 className="size-6 animate-spin text-primary" />
      ) : (
        <AlertTriangle className="size-6 text-destructive" />
      )}
      <p className="line-clamp-3 text-xs">{label}</p>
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

/**
 * "Personagem PNG" da ficha: o PNG sem cenário só é gerado quando o cliente pede (1 geração, ~1 minuto).
 * Enquanto gera, a página consulta sozinha (order-view) e o botão vira o de baixar quando fica pronto.
 */
function SheetPngButton({
  orderId,
  state,
  disabled,
  onChange,
}: {
  orderId: string;
  state: "processing" | "failed" | null;
  disabled: boolean;
  onChange: () => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  const working = asking || state === "processing";

  async function ask() {
    setAsking(true);
    const res = await fetch(`/api/orders/${orderId}/sheet-png`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok)
      toast.error(data.error ?? "Não foi possível gerar o PNG do personagem.");
    await onChange();
    setAsking(false);
  }

  return (
    <div className="space-y-1">
      <Button
        variant="secondary"
        size="sm"
        className="w-full rounded-none"
        disabled={working || disabled}
        onClick={ask}
      >
        {working ? (
          <Loader2 className="animate-spin" data-icon="inline-start" />
        ) : (
          <UserRound data-icon="inline-start" />
        )}
        {working
          ? "Tirando o cenário… (~1 min)"
          : state === "failed"
            ? "Tentar de novo: personagem PNG"
            : "Personagem PNG (sem cenário)"}
      </Button>
      {state === "failed" && !working && (
        <p className="px-2 pb-1 text-xs text-destructive">
          Não deu certo desta vez. Tente de novo.
        </p>
      )}
    </div>
  );
}

/**
 * "Transformar em 3D" (só para o dono): compra o boneco 3D com a roupa desta imagem. Se a imagem já virou 3D,
 * o botão leva até ele ("Ver em 3D").
 */
function To3dButton({ order, source }: { order: PublicOrder; source: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!order.is_owner || order.model_price_cents === null) return null;
  const existing = order.models3d.find((m) => m.source === source);

  async function go() {
    if (existing) return router.push(`/pedido/${existing.id}`);
    setBusy(true);
    const res = await fetch(`/api/orders/${order.id}/model`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? "Não foi possível transformar em 3D.");
      setBusy(false);
      return;
    }
    router.push(`/pedido/${data.id}`);
  }

  const price = order.model_price_cents === 0 ? "grátis (dono)" : formatBRL(order.model_price_cents);
  return (
    <Button variant="secondary" size="sm" className="w-full rounded-none border-t" disabled={busy} onClick={go}>
      {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Box data-icon="inline-start" />}
      {existing ? "Ver em 3D" : `Transformar em 3D · ${price}`}
    </Button>
  );
}

function ImageCard({
  image,
  cutout,
  extra,
  to3d,
  alt,
  label,
  filename,
  ratio = "2/3",
}: {
  image: ImageLink;
  /** Personagem recortado (PNG transparente), quando a imagem tem. */
  cutout?: ImageLink | null;
  /** Conteúdo no lugar do botão do recorte (ex.: pedir o PNG da ficha). */
  extra?: React.ReactNode;
  /** Botão "Transformar em 3D". */
  to3d?: React.ReactNode;
  alt: string;
  label: string;
  filename: string;
  ratio?: string;
}) {
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/30">
      <a href={image.url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image.url}
          alt={alt}
          loading="lazy"
          style={{ aspectRatio: ratio }}
          className="w-full object-cover"
        />
      </a>
      <div className="flex items-center justify-between gap-1 p-2">
        <span className="truncate text-xs" title={label}>
          {label}
        </span>
        <span className="flex shrink-0">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Compartilhar"
            onClick={() => share(image.url, filename)}
          >
            <Share2 />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Baixar imagem"
            title="Baixar imagem"
            nativeButton={false}
            render={<a href={image.download_url} download />}
          >
            <Download />
          </Button>
        </span>
      </div>
      {cutout && (
        <Button
          variant="secondary"
          size="sm"
          className="w-full rounded-none"
          nativeButton={false}
          render={<a href={cutout.download_url} download />}
        >
          <UserRound data-icon="inline-start" />
          <span className="sm:hidden">Personagem PNG</span>
          <span className="hidden sm:inline">Só o personagem (PNG)</span>
        </Button>
      )}
      {!cutout && extra}
      {to3d}
    </div>
  );
}

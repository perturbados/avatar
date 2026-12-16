import Link from "next/link";
import { connection } from "next/server";
import { ArrowRight, Box, Camera, CreditCard, Download, Sparkles } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { PACKAGE_INFO, PACKAGES, POSE_LABEL, STYLE_INFO, STYLES, formatBRL } from "@/lib/catalog";
import { RetroFigure } from "@/components/retro-figure";


const STEPS = [
  { icon: Camera, title: "Envie uma foto", text: "Corpo inteiro ou da cintura pra cima, com boa luz e rosto visível." },
  { icon: CreditCard, title: "Escolha e pague", text: "Estilo PS1, PS2 ou Xbox 360. Pix ou cartão pelo Mercado Pago." },
  { icon: Sparkles, title: "A IA modela", text: "Geramos a malha 3D, o esqueleto e aplicamos o visual da época." },
  { icon: Download, title: "Baixe e compartilhe", text: "Modelo .glb interativo e poses em PNG prontas para o feed." },
];

const FAQ = [
  ["Quanto tempo demora?", "Normalmente cerca de 2 a 3 minutos depois da confirmação do pagamento. Você acompanha cada etapa ao vivo."],
  ["Preciso de conta?", "Sim, usamos a conta Perturbados (Google, link por e-mail ou senha). Assim só você vê os seus pedidos."],
  ["E se eu não gostar do resultado?", "Cada pedido concluído tem 1 nova geração grátis. Se algo der errado do nosso lado, o valor é estornado automaticamente."],
  ["O que faço com o arquivo .glb?", "Ele já vem com esqueleto humanoide: abre no Blender, Unity, Godot, Unreal e em visualizadores 3D online."],
  ["E a minha foto?", "Ela é usada só para gerar o personagem e é apagada automaticamente em até 7 dias (LGPD). Não aceitamos conteúdo impróprio."],
];

export default async function Home() {
  // preços vêm do ambiente em tempo de execução (o mesmo container serve vários preços)
  await connection();
  const PRICES = {
    basic: Number(process.env.PRICE_BASIC_CENTS || 1990),
    complete: Number(process.env.PRICE_COMPLETE_CENTS || 3490),
  };
  return (
    <div className="mx-auto w-full max-w-6xl px-4">
      {/* Hero */}
      <section className="grid items-center gap-10 py-16 md:grid-cols-[1.1fr_1fr] md:py-24">
        <div className="space-y-6">
          <Badge variant="outline" className="border-primary/40 text-primary">
            Foto → personagem 3D retrô
          </Badge>
          <h1 className="font-heading text-2xl leading-relaxed text-balance md:text-3xl md:leading-relaxed glow">
            Vire personagem de jogo dos anos 90 e 2000
          </h1>
          <p className="max-w-prose text-lg text-muted-foreground">
            Envie uma foto e receba seu modelo 3D no estilo <b className="text-foreground">PS1</b>,{" "}
            <b className="text-foreground">PS2</b> ou <b className="text-foreground">Xbox 360</b>: arquivo .glb com
            esqueleto e um pacote de poses prontas: batalha, vitória, capa de jogo e retrato de menu.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" className="h-11 px-5" nativeButton={false} render={<Link href="/criar" />}>
              Criar meu personagem <ArrowRight data-icon="inline-end" />
            </Button>
            <Button size="lg" variant="outline" className="h-11 px-5" nativeButton={false} render={<a href="#precos" />}>
              Ver preços
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">A partir de {formatBRL(PRICES.basic)} · pronto em ~2 minutos</p>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {STYLES.map((s) => (
            <div key={s} className="flex flex-col items-center gap-2 rounded-xl border bg-card p-3">
              <RetroFigure style={s} className="h-40 w-full" />
              <span className="font-heading text-[10px] text-muted-foreground">{STYLE_INFO[s].label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Estilos */}
      <section className="space-y-6 py-12">
        <h2 className="font-heading text-lg">Escolha a sua geração</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {STYLES.map((s) => (
            <Card key={s}>
              <CardHeader>
                <CardDescription>{STYLE_INFO[s].era}</CardDescription>
                <CardTitle className="font-heading text-sm">{STYLE_INFO[s].label}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>{STYLE_INFO[s].blurb}</p>
                <p className="font-mono text-xs text-muted-foreground">{STYLE_INFO[s].specs}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Como funciona */}
      <section className="space-y-6 py-12">
        <h2 className="font-heading text-lg">Como funciona</h2>
        <ol className="grid gap-4 md:grid-cols-4">
          {STEPS.map((st, i) => (
            <li key={st.title} className="rounded-xl border bg-card p-5">
              <div className="mb-3 flex items-center gap-3">
                <span className="font-heading text-xs text-primary">0{i + 1}</span>
                <st.icon className="size-5 text-accent" />
              </div>
              <h3 className="font-medium">{st.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{st.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Preços */}
      <section id="precos" className="scroll-mt-20 space-y-6 py-12">
        <h2 className="font-heading text-lg">Preços</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {PACKAGES.map((p) => (
            <Card key={p} className={p === "complete" ? "ring-2 ring-primary" : undefined}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {PACKAGE_INFO[p].label}
                  {p === "complete" && <Badge>Mais escolhido</Badge>}
                </CardTitle>
                <CardDescription className="font-heading text-xl text-foreground">{formatBRL(PRICES[p])}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <ul className="space-y-1.5">
                  {PACKAGE_INFO[p].bullets.map((b) => (
                    <li key={b} className="flex gap-2">
                      <Box className="mt-0.5 size-4 shrink-0 text-accent" /> {b}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  Poses: {PACKAGE_INFO[p].poses.map((x) => POSE_LABEL[x]).join(", ")}.
                </p>
              </CardContent>
              <CardFooter>
                <Button className="w-full" nativeButton={false} render={<Link href={`/criar?pacote=${p}`} />}>
                  Escolher {PACKAGE_INFO[p].label}
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section className="space-y-6 py-12">
        <h2 className="font-heading text-lg">Perguntas frequentes</h2>
        <Accordion className="rounded-xl border bg-card px-4">
          {FAQ.map(([q, a]) => (
            <AccordionItem key={q} value={q}>
              <AccordionTrigger>{q}</AccordionTrigger>
              <AccordionContent className="text-muted-foreground">{a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>
    </div>
  );
}

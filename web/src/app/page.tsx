import Link from "next/link";
import { connection } from "next/server";
import { ArrowRight, Box, Camera, CreditCard, Sparkles, Wand2 } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { PACKAGE_INFO, PACKAGES, POSE_LABEL, formatBRL } from "@/lib/catalog";
import { LowPolyFigure } from "@/components/lowpoly-figure";


const STEPS = [
  { icon: Camera, title: "Envie uma foto", text: "Uma selfie com boa luz e o rosto visível já basta." },
  { icon: CreditCard, title: "Escolha e pague", text: "Personagem ou Personagem Completo. Pix ou cartão pelo Mercado Pago." },
  { icon: Sparkles, title: "Vire personagem de PS2", text: "Criamos o seu personagem e as primeiras poses em uns 2 minutos." },
  { icon: Wand2, title: "Poses do seu jeito", text: "Descreva qualquer cena e o seu personagem aparece nela, sempre igual." },
];

const FAQ = [
  ["Quanto tempo demora?", "Normalmente 1 a 3 minutos depois da confirmação do pagamento. Você acompanha ao vivo. Cada pose nova fica pronta em cerca de 1 minuto."],
  ["Como funcionam as poses do seu jeito?", "Na página do personagem você escreve a cena (\"surfando uma onda gigante\", \"de astronauta no espaço\") e geramos a imagem com o mesmo personagem. Cada pose usa 1 crédito; os pacotes já vêm com créditos e dá para comprar mais."],
  ["Preciso de conta?", "Sim, usamos a conta Perturbados (Google, link por e-mail ou senha). Assim só você vê os seus personagens."],
  ["E se eu não gostar do resultado?", "Cada personagem tem 1 nova geração grátis. Se algo der errado do nosso lado, o valor é estornado automaticamente; pose que falha devolve o crédito."],
  ["E a minha foto?", "Ela é usada só para criar o personagem e é apagada automaticamente em até 7 dias (LGPD). As poses novas usam o personagem, não a foto. Não aceitamos conteúdo impróprio."],
];

export default async function Home() {
  // preços vêm do ambiente em tempo de execução (o mesmo container serve vários preços)
  await connection();
  const PRICES = {
    basic: Number(process.env.PRICE_BASIC_CENTS || 1990),
    complete: Number(process.env.PRICE_COMPLETE_CENTS || 3490),
  };
  const POSE_PACK = { size: Number(process.env.POSE_PACK_SIZE || 5), price: Number(process.env.PRICE_POSE_PACK_CENTS || 990) };
  return (
    <div className="mx-auto w-full max-w-6xl px-4">
      {/* Hero */}
      <section className="grid items-center gap-10 py-16 md:grid-cols-[1.1fr_1fr] md:py-24">
        <div className="space-y-6">
          <Badge variant="outline" className="border-primary/40 text-primary">
            Foto → personagem de PS2
          </Badge>
          <h1 className="font-heading text-2xl leading-relaxed text-balance md:text-3xl md:leading-relaxed glow">
            Vire um personagem de PS2
          </h1>
          <p className="max-w-prose text-lg text-muted-foreground">
            Envie uma foto e receba o seu <b className="text-foreground">personagem 3D de PS2</b>, com clima de terror dos anos 2000 e a sua
            cara, já com poses prontas para postar. Depois é só descrever uma cena que ele aparece nela:{" "}
            <b className="text-foreground">poses do seu jeito</b>, sempre o mesmo personagem.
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
          {(["a", "b", "c"] as const).map((v) => (
            <div key={v} className="flex flex-col items-center gap-2 rounded-xl border bg-card p-3">
              <LowPolyFigure variant={v} className="h-44 w-full" />
            </div>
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
                  Poses prontas: {PACKAGE_INFO[p].poses.map((x) => POSE_LABEL[x]).join(", ")}.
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
        <p className="text-sm text-muted-foreground">
          Acabaram as poses do seu jeito? Compre mais {POSE_PACK.size} por {formatBRL(POSE_PACK.price)} direto na página do personagem.
        </p>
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

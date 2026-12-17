import Link from "next/link";
import { ASSETS } from "@/lib/assets";
import { connection } from "next/server";
import {
  ArrowRight,
  Box,
  Camera,
  CreditCard,
  Sparkles,
  Wand2,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  MEMBER_PACKAGE_PRICE_CENTS,
  IMAGES_PER_PACKAGE,
  PACKAGE_INFO,
  PACKAGE_PRICE_CENTS,
  formatBRL,
} from "@/lib/catalog";
import { getUser, isMemberNow } from "@/lib/auth";
import { SHORT_PITCH, SITE_NAME, jsonLd, siteUrl } from "@/lib/site";

export const metadata = { alternates: { canonical: "/" } };

const STEPS = [
  {
    icon: Camera,
    title: "Envie uma foto",
    text: "Uma selfie com boa luz e o rosto visível já basta.",
  },
  {
    icon: CreditCard,
    title: "Pague o pacote",
    text: `Personagem + ${IMAGES_PER_PACKAGE} imagens por ${formatBRL(PACKAGE_PRICE_CENTS)}. Pix ou cartão pelo Mercado Pago.`,
  },
  {
    icon: Sparkles,
    title: "Vire personagem de PS2",
    text: "Criamos o seu personagem em cerca de 1 minuto.",
  },
  {
    icon: Wand2,
    title: "Monte cada imagem",
    text: "Escolha a pose, o fundo e a roupa. Baixe a imagem ou só o personagem recortado.",
  },
];

const FAQ = [
  [
    "Quanto tempo demora?",
    "O personagem fica pronto em cerca de 1 minuto depois da confirmação do pagamento. Cada imagem leva mais ou menos 1 minuto. Você acompanha ao vivo.",
  ],
  [
    `Como funcionam as ${IMAGES_PER_PACKAGE} imagens?`,
    `Na página do personagem você descreve a pose (\"acenando com um sorriso\") e o fundo (\"uma praia ao pôr do sol\"), escolhe a roupa (a da foto, um visual pronto ou uma que você descrever) e o formato. Cada imagem usa 1 das ${IMAGES_PER_PACKAGE}; acabou, você libera mais ${IMAGES_PER_PACKAGE} para o mesmo personagem pelo mesmo valor do pacote.`,
  ],
  [
    "Posso baixar só o personagem?",
    "Sim. Cada imagem vem com o personagem recortado em PNG com fundo transparente, para usar onde quiser.",
  ],
  [
    "Preciso de conta?",
    "Sim, usamos a conta Perturbados (Google, link por e-mail ou senha). Assim só você vê os seus personagens.",
  ],
  [
    "E se eu não gostar do resultado?",
    "O personagem tem 1 nova geração grátis. Se algo der errado do nosso lado, o valor é estornado automaticamente; imagem que falha devolve o crédito.",
  ],
  [
    "E a minha foto?",
    "Ela é usada só para criar o personagem e é apagada automaticamente em até 7 dias (LGPD). As imagens usam o personagem, não a foto. Não aceitamos conteúdo impróprio.",
  ],
  [
    "Quanto custa?",
    `${formatBRL(PACKAGE_PRICE_CENTS)} o pacote: o personagem + ${IMAGES_PER_PACKAGE} imagens. Mais ${IMAGES_PER_PACKAGE} imagens para o mesmo personagem custam o mesmo valor. Pix ou cartão pelo Mercado Pago.`,
  ],
  [
    "Dá para fazer uma imagem com duas pessoas?",
    'Sim. Se você tem mais de um personagem na sua conta, escolha "Quem aparece" e os dois saem juntos na mesma imagem. Dando um nome a cada personagem, dá para chamar cada um pelo nome na pose.',
  ],
  [
    "Posso desistir e pedir o dinheiro de volta?",
    "Sim, em até 7 dias depois do pagamento, desde que nenhuma imagem do pacote tenha sido gerada. O botão de desistir fica na página do pedido e o valor volta pelo Mercado Pago.",
  ],
];

/** Dados estruturados (schema.org): o que é, quem vende, preço e perguntas. Ajuda Google e IAs a citar certo. */
function structuredData() {
  const url = siteUrl();
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${url}/#org`,
        name: SITE_NAME,
        url,
        logo: `${url}${ASSETS.icon512}`,
      },
      {
        "@type": "WebSite",
        "@id": `${url}/#site`,
        name: SITE_NAME,
        url,
        inLanguage: "pt-BR",
        publisher: { "@id": `${url}/#org` },
      },
      {
        "@type": "Product",
        name: `${SITE_NAME}: personagem de PS2 a partir da sua foto`,
        description: SHORT_PITCH,
        image: [
          `${url}${ASSETS.ogImage}`,
          ...ASSETS.examples.map((e) => `${url}${e}`),
        ],
        brand: { "@type": "Brand", name: SITE_NAME },
        offers: {
          "@type": "Offer",
          url: `${url}/criar`,
          price: (PACKAGE_PRICE_CENTS / 100).toFixed(2),
          priceCurrency: "BRL",
          availability: "https://schema.org/InStock",
          seller: { "@id": `${url}/#org` },
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: FAQ.map(([q, a]) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      },
    ],
  };
}

export default async function Home() {
  // preços vêm do ambiente em tempo de execução (o mesmo container serve vários preços)
  await connection();
  // membro oficial (Perturbado Oficial ou admin) vê o preço que vai pagar de fato
  const admin = await isMemberNow(await getUser());
  const LIST_PRICE = PACKAGE_PRICE_CENTS;
  const PRICE = admin ? MEMBER_PACKAGE_PRICE_CENTS : LIST_PRICE;
  const N = IMAGES_PER_PACKAGE;
  const adminNote = admin
    ? ` (preço de membro Perturbado; clientes pagam ${formatBRL(LIST_PRICE)})`
    : "";
  return (
    <div className="mx-auto w-full max-w-6xl px-4">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={jsonLd(structuredData())}
      />
      {/* Hero */}
      <section className="grid items-center gap-8 py-8 md:grid-cols-[1.1fr_1fr] md:gap-10 md:py-24">
        <div className="space-y-6">
          <Badge variant="outline" className="border-primary/40 text-primary">
            Foto → personagem de PS2
          </Badge>
          <h1 className="font-heading text-2xl leading-relaxed text-balance md:text-3xl md:leading-relaxed glow">
            Vire um personagem de PS2
          </h1>
          <p className="max-w-prose text-lg text-muted-foreground">
            Envie uma foto e receba o seu{" "}
            <b className="text-foreground">personagem 3D de PS2</b>, com cara de
            jogo dos anos 2000 e a sua cara. Depois monte{" "}
            <b className="text-foreground">{N} imagens do seu jeito</b>: você
            escolhe a pose, o fundo e a roupa, e ainda baixa o personagem
            recortado em PNG.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              className="h-11 px-5"
              nativeButton={false}
              render={<Link href="/criar" />}
            >
              Criar meu personagem <ArrowRight data-icon="inline-end" />
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-11 px-5"
              nativeButton={false}
              render={<a href="#precos" />}
            >
              Ver preço
            </Button>
            <Button
              size="lg"
              variant="ghost"
              className="h-11 px-5"
              nativeButton={false}
              render={<Link href="/exemplos" />}
            >
              Ver exemplos
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {formatBRL(PRICE)}
            {adminNote} · personagem pronto em ~1 minuto
          </p>
        </div>
        {/* personagens de verdade gerados pelo site (PNG transparente) */}
        {/* largura de cada cartão proporcional ao personagem (largura/altura do PNG): os três ficam da mesma altura */}
        <div className="flex items-end gap-3">
          {[0.265, 0.354, 0.547].map((ratio, i) => (
            <div
              key={i}
              style={{ flex: `${ratio} 1 0` }}
              className="flex h-72 min-w-0 items-end justify-center rounded-xl border bg-card p-3 md:h-96"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={ASSETS.examples[i]}
                alt="Exemplo de personagem de PS2 criado pelo Retro Avatar"
                className="h-full w-full object-contain object-bottom"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Como funciona */}
      <section className="space-y-6 py-8 md:py-12">
        <h2 className="font-heading text-lg">Como funciona</h2>
        <ol className="grid gap-4 md:grid-cols-4">
          {STEPS.map((st, i) => (
            <li key={st.title} className="rounded-xl border bg-card p-5">
              <div className="mb-3 flex items-center gap-3">
                <span className="font-heading text-xs text-primary">
                  0{i + 1}
                </span>
                <st.icon className="size-5 text-accent" />
              </div>
              <h3 className="font-medium">{st.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{st.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Preços */}
      <section id="precos" className="scroll-mt-20 space-y-6 py-8 md:py-12">
        <h2 className="font-heading text-lg">Preço</h2>
        <Card className="max-w-md ring-2 ring-primary">
          <CardHeader>
            <CardTitle>{PACKAGE_INFO.basic.label}</CardTitle>
            <CardDescription className="font-heading text-xl text-foreground">
              {formatBRL(PRICE)}
            </CardDescription>
            {admin && (
              <p className="text-xs text-muted-foreground">
                Preço de membro Perturbado. Clientes pagam{" "}
                {formatBRL(LIST_PRICE)}.
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <ul className="space-y-1.5">
              {PACKAGE_INFO.basic.bullets.map((b) => (
                <li key={b} className="flex gap-2">
                  <Box className="mt-0.5 size-4 shrink-0 text-accent" /> {b}
                </li>
              ))}
            </ul>
          </CardContent>
          <CardFooter>
            <Button
              className="w-full"
              nativeButton={false}
              render={<Link href="/criar" />}
            >
              Criar meu personagem
            </Button>
          </CardFooter>
        </Card>
        <p className="text-sm text-muted-foreground">
          Acabaram as imagens? Libere mais {N} para o mesmo personagem pelo
          mesmo valor ({formatBRL(PRICE)}), direto na página dele.
        </p>
      </section>

      {/* FAQ */}
      <section className="space-y-6 py-8 md:py-12">
        <h2 className="font-heading text-lg">Perguntas frequentes</h2>
        <Accordion className="rounded-xl border bg-card px-4">
          {FAQ.map(([q, a]) => (
            <AccordionItem key={q} value={q}>
              <AccordionTrigger>{q}</AccordionTrigger>
              <AccordionContent className="text-muted-foreground">
                {a}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>
    </div>
  );
}

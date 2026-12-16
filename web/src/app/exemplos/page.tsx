import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ASSETS } from "@/lib/assets";
import { IMAGES_PER_PACKAGE } from "@/lib/catalog";
import { PRICE_TEXT } from "@/lib/site";

// gerada na hora: página fixa fica presa no cache da frente do site (ver lib/assets.ts)
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Exemplos de personagem de PS2 feitos a partir de foto · Retro Avatar",
  description:
    "Veja personagens 3D low-poly estilo PlayStation 2 criados a partir de fotos reais no Retro Avatar. Faça o seu por " +
    `${PRICE_TEXT}: personagem + ${IMAGES_PER_PACKAGE} imagens com pose, fundo e roupa à sua escolha.`,
  alternates: { canonical: "/exemplos" },
};

/**
 * Galeria pública. Para incluir um exemplo novo: salve o PNG em public/exemplos com o hash no nome
 * (ver lib/assets.ts), coloque o caminho em ASSETS e um item aqui. Só use imagens com autorização de quem aparece.
 */
const EXAMPLES = [
  { src: ASSETS.examples[0], text: "De pé, braços cruzados, jaqueta de couro e calça cargo." },
  { src: ASSETS.examples[1], text: "Mão na cintura, segurando um copo." },
  { src: ASSETS.examples[2], text: "Pose de ação de jogo de tiro, com o clarão do disparo." },
];

export default function Exemplos() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 px-4 py-10 md:py-14">
      <header className="max-w-prose space-y-4">
        <h1 className="font-heading text-xl leading-relaxed md:text-2xl">Exemplos de personagens de PS2</h1>
        <p className="text-muted-foreground">
          Estes personagens foram criados no Retro Avatar a partir de fotos reais: o rosto, o cabelo e a roupa da pessoa
          viram um modelo 3D low-poly com cara de jogo de PlayStation 2. Depois, cada imagem é montada com a pose, o fundo e
          a roupa que a pessoa descreveu, e ainda vem com o personagem recortado em PNG transparente.
        </p>
      </header>

      <ul className="grid gap-4 sm:grid-cols-3">
        {EXAMPLES.map((ex) => (
          <li key={ex.src} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
            <div className="flex h-80 items-end justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={ex.src}
                alt={`Personagem 3D low-poly estilo PS2 criado a partir de foto: ${ex.text}`}
                className="h-full w-full object-contain object-bottom"
                loading="lazy"
              />
            </div>
            <p className="text-sm text-muted-foreground">{ex.text}</p>
          </li>
        ))}
      </ul>

      <section className="max-w-prose space-y-4">
        <h2 className="font-heading text-base">O que dá para fazer</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
          <li>Qualquer pose descrita em uma frase: acenando, sentado num banco, andando de skate, encostado numa parede.</li>
          <li>Qualquer fundo: o quarto, a praia, uma rua à noite, um cenário de jogo antigo.</li>
          <li>A roupa da foto, um visual pronto (casual, social, moletom, esporte, inverno, festa) ou a que você descrever.</li>
          <li>Imagens em dupla: dois personagens juntos, chamados pelo nome na pose.</li>
          <li>Formato em pé (stories), quadrado (feed) ou deitado.</li>
        </ul>
        <Button size="lg" className="h-11 px-5" nativeButton={false} render={<Link href="/criar" />}>
          Criar o meu por {PRICE_TEXT} <ArrowRight data-icon="inline-end" />
        </Button>
      </section>
    </div>
  );
}

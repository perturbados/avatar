import { IMAGES_PER_PACKAGE } from "@/lib/catalog";
import { PRICE_TEXT, PUBLIC_PAGES, SHORT_PITCH, SITE_NAME, siteUrl } from "@/lib/site";

// gerado a cada pedido (preço e endereço sempre atuais; nada preso no cache)
export const dynamic = "force-dynamic";

/** Resumo do site em texto simples para IAs (padrão llms.txt: https://llmstxt.org). */
export function GET() {
  const url = siteUrl();
  const body = `# ${SITE_NAME}

> ${SHORT_PITCH}

${SITE_NAME} é um site brasileiro (em português) que transforma uma foto de uma pessoa em um personagem 3D low-poly com visual de jogo de PlayStation 2 (anos 2000). Endereço: ${url}

## Como funciona

1. A pessoa entra com uma conta Perturbados e envia uma foto (selfie com boa luz e rosto visível).
2. Paga o pacote por Pix ou cartão (Mercado Pago).
3. Em cerca de 1 minuto recebe o personagem (ficha de corpo inteiro, de frente).
4. Monta ${IMAGES_PER_PACKAGE} imagens descrevendo a pose, o fundo e a roupa, e escolhe o formato (em pé, quadrada ou deitada).
5. Cada imagem vem também com o personagem recortado em PNG transparente.

## Preço

- Pacote: personagem + ${IMAGES_PER_PACKAGE} imagens por ${PRICE_TEXT}.
- Mais ${IMAGES_PER_PACKAGE} imagens para o mesmo personagem: ${PRICE_TEXT}.
- Desistência com reembolso em até 7 dias, se nenhuma imagem do pacote foi gerada.

## Recursos

- Imagens em dupla: dois personagens da mesma conta juntos na mesma imagem, chamados pelo nome na descrição da pose.
- Roupa: a da foto, visuais prontos (casual, social, moletom, esporte, inverno, festa) ou descrita pela pessoa.
- Privacidade: a foto original é apagada automaticamente em até 7 dias.

## Páginas

${PUBLIC_PAGES.map((p) => `- [${p.title}](${url}${p.path === "/" ? "" : p.path})`).join("\n")}
`;
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
}

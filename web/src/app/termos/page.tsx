import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import {
  ANIMATIONS_PER_PACK,
  ANIMATION_PACK_PRICE_CENTS,
  IMAGES_PER_PACKAGE,
  MODEL_PRICE_CENTS,
  PACKAGE_PRICE_CENTS,
  SELECTED_ANIMATIONS,
  formatBRL,
} from "@/lib/catalog";
import { SELLER } from "@/lib/seller";

// gerada na hora: página fixa fica presa no cache da frente do site (ver lib/assets.ts)
export const dynamic = "force-dynamic";

export const metadata = { title: "Termos de uso · Retro Avatar", alternates: { canonical: "/termos" } };

export default function TermosPage() {
  const price = formatBRL(PACKAGE_PRICE_CENTS);
  return (
    <LegalPage title="Termos de uso">
      <p>
        Estes termos valem para o uso do <strong>Retro Avatar</strong> (retroavatar.perturbados.com.br), serviço que
        transforma uma foto em um personagem no estilo de videogame dos anos 2000 e gera imagens com esse personagem. Ao
        criar um pedido, você declara que leu e concorda com estes termos e com a{" "}
        <Link href="/privacidade">Política de privacidade</Link>.
      </p>

      <h2>1. Quem oferece o serviço</h2>
      <p>
        {SELLER.name}, CPF {SELLER.cpf}. Contato e suporte: <a href={`mailto:${SELLER.email}`}>{SELLER.email}</a>.
      </p>

      <h2>2. Conta</h2>
      <p>
        Para usar o serviço é preciso entrar com uma conta Perturbados. Você é responsável pelo acesso à sua conta. Só
        você vê os seus personagens e imagens.
      </p>

      <h2>3. O que é vendido</h2>
      <ul>
        <li>
          <strong>Pacote:</strong> o seu personagem criado a partir da foto + {IMAGES_PER_PACKAGE} imagens, por {price}.
          Em cada imagem você escolhe a pose, o fundo, a roupa e o formato, e pode baixar também só o personagem
          recortado (PNG com fundo transparente).
        </li>
        <li>
          <strong>Mais imagens:</strong> para o mesmo personagem, você pode liberar mais {IMAGES_PER_PACKAGE} imagens pelo
          mesmo valor, {price}.
        </li>
        <li>
          <strong>Personagem 3D (opcional):</strong> na ficha ou numa imagem com o personagem sozinho e separado do
          cenário (imagens a dois ou com o personagem feito junto do cenário não viram 3D), o botão
          &quot;Transformar em 3D&quot; faz, por {formatBRL(MODEL_PRICE_CENTS)}, o personagem em 3D low poly com esqueleto
          (arquivo GLB), com a roupa daquela imagem e {SELECTED_ANIMATIONS.length} animações prontas, com vídeo de cada
          uma. É feito por inteligência artificial logo depois do pagamento e fica pronto em alguns minutos.
        </li>
        <li>
          <strong>Mais animações:</strong> para um personagem 3D, você pode liberar {ANIMATIONS_PER_PACK} animações à sua
          escolha, de uma biblioteca maior, por {formatBRL(ANIMATION_PACK_PRICE_CENTS)}. Elas são geradas sob medida
          logo depois do pagamento.
        </li>
        <li>
          O personagem tem <strong>1 nova geração grátis</strong>, caso você não goste do primeiro resultado.
        </li>
      </ul>
      <p>
        As imagens são criadas por inteligência artificial. O resultado é uma interpretação artística: a semelhança com a
        foto, a pose e o fundo podem não sair exatamente como você imaginou, e o mesmo pedido pode gerar resultados
        diferentes.
      </p>

      <h2>4. Pagamento</h2>
      <p>
        Os pagamentos são feitos por Pix ou cartão, processados pelo Mercado Pago. Não recebemos nem guardamos os dados do
        seu cartão. O personagem começa a ser criado depois da confirmação do pagamento.
      </p>

      <h2>5. Cancelamento e reembolso</h2>
      <ul>
        <li>
          <strong>Falha nossa:</strong> se o personagem não puder ser criado por um problema do nosso lado, o valor é
          estornado automaticamente. Imagem que não sai devolve o crédito dela para você gerar outra.
        </li>
        <li>
          <strong>Desistência:</strong> você pode desistir da compra em até 7 dias a partir do pagamento,{" "}
          <strong>desde que nenhuma imagem dessa compra tenha sido gerada</strong>. Basta usar o botão &quot;Desistir e
          receber&quot; na página do pedido (ou escrever para {SELLER.email}). A criação
          automática do personagem logo após o pagamento não conta como imagem. O valor é devolvido pelo mesmo meio de
          pagamento.
        </li>
        <li>
          <strong>Depois de gerar imagens:</strong> as imagens são um conteúdo digital personalizado, feito sob medida e
          entregue na hora a seu pedido. Por isso, a partir do momento em que você gera a primeira imagem de uma compra,
          essa compra não pode mais ser reembolsada por desistência. Você é avisado disso antes de pagar.
        </li>
        <li>
          A mesma regra vale para cada compra de mais {IMAGES_PER_PACKAGE} imagens: reembolso só se nenhuma delas tiver
          sido gerada.
        </li>
        <li>
          O personagem 3D e as animações extras são gerados logo depois do pagamento, por isso não têm reembolso por
          desistência (você é avisado antes de pagar). Se não puderem ser gerados por um problema nosso, o valor é
          estornado. Quem transforma um personagem em 3D não pode mais desistir do pacote desse personagem.
        </li>
        <li>Estornos de cartão seguem os prazos do Mercado Pago e da operadora do cartão.</li>
      </ul>

      <h2>6. A foto que você envia</h2>
      <ul>
        <li>
          Envie apenas foto <strong>sua</strong> ou de alguém que <strong>autorizou</strong> o uso. Para foto de menor de
          18 anos, é preciso ser o responsável legal ou ter a autorização dele.
        </li>
        <li>
          É proibido enviar foto ou pedir imagem com nudez, conteúdo sexual, ódio, ameaça, automutilação, violência
          explícita (sangue, gore) ou qualquer conteúdo ilegal, e usar o serviço para se passar por outra pessoa ou
          prejudicar alguém.
        </li>
        <li>
          Os textos de pose, fundo e roupa passam por filtros automáticos. Pedidos barrados não consomem crédito. Contas que
          tentarem burlar as regras podem ser bloqueadas, sem prejuízo de reembolso do que não foi usado.
        </li>
      </ul>

      <h2>7. Uso das imagens</h2>
      <p>
        As imagens geradas são suas: você pode baixar, postar e usar como quiser, inclusive em redes sociais, respeitando
        os direitos das pessoas retratadas e a lei. Não usamos as suas imagens para divulgação sem a sua autorização.
      </p>

      <h2>8. Disponibilidade</h2>
      <p>
        Fazemos o possível para manter o serviço funcionando, mas ele depende de serviços de terceiros (como o gerador de
        imagens e o meio de pagamento) e pode ficar indisponível em alguns momentos. Recomendamos baixar as suas imagens.
      </p>

      <h2>9. Alterações</h2>
      <p>
        Estes termos podem ser atualizados. A data da última atualização aparece no topo da página. Mudanças não afetam
        pedidos já pagos.
      </p>

      <h2>10. Lei e foro</h2>
      <p>
        Valem as leis brasileiras, incluindo o Código de Defesa do Consumidor. Fica eleito o foro do domicílio do
        consumidor.
      </p>
    </LegalPage>
  );
}

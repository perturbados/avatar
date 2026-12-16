import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { SELLER } from "@/lib/seller";

// gerada na hora: página fixa fica presa no cache da frente do site (ver lib/assets.ts)
export const dynamic = "force-dynamic";

export const metadata = { title: "Política de privacidade · Retro Avatar", alternates: { canonical: "/privacidade" } };

export default function PrivacidadePage() {
  return (
    <LegalPage title="Política de privacidade">
      <p>
        Esta política explica quais dados o <strong>Retro Avatar</strong> usa, para quê e por quanto tempo, de acordo
        com a Lei Geral de Proteção de Dados (LGPD, Lei 13.709/2018). Veja também os{" "}
        <Link href="/termos">Termos de uso</Link>.
      </p>

      <h2>1. Controlador e contato</h2>
      <p>
        {SELLER.name}, CPF {SELLER.cpf}. Para qualquer assunto sobre os seus dados, inclusive os pedidos da seção 7:{" "}
        <a href={`mailto:${SELLER.email}`}>{SELLER.email}</a>.
      </p>

      <h2>2. Dados que usamos</h2>
      <ul>
        <li>
          <strong>Conta:</strong> identificador, nome e e-mail da sua conta Perturbados, usada para entrar.
        </li>
        <li>
          <strong>Foto enviada:</strong> a foto do rosto que você envia para criar o personagem.
        </li>
        <li>
          <strong>Textos que você escreve:</strong> descrições de pose, fundo e roupa das imagens.
        </li>
        <li>
          <strong>Imagens geradas:</strong> o personagem e as imagens criadas a partir dele.
        </li>
        <li>
          <strong>Pedidos e pagamentos:</strong> valor, data, situação e o identificador do pagamento no Mercado Pago. Não
          recebemos nem guardamos dados de cartão.
        </li>
        <li>
          <strong>Dados técnicos:</strong> registros de acesso e de erros do servidor, usados para segurança e para
          corrigir problemas.
        </li>
      </ul>

      <h2>3. Para que usamos</h2>
      <ul>
        <li>Criar o seu personagem e as suas imagens e entregá-los a você (execução do contrato).</li>
        <li>Processar o pagamento, emitir estornos e cumprir obrigações legais.</li>
        <li>Enviar e-mails sobre os seus pedidos (por exemplo, quando o personagem fica pronto).</li>
        <li>Prevenir fraude e abuso, inclusive filtrando conteúdo proibido (legítimo interesse).</li>
      </ul>
      <p>
        A foto do rosto pode ser considerada dado pessoal sensível (biométrico). Ela é usada <strong>só</strong> para
        criar o seu personagem, com o seu consentimento, dado na hora do envio. Não fazemos reconhecimento facial nem
        identificação de pessoas, não vendemos os seus dados e não os usamos para publicidade.
      </p>

      <h2>4. Com quem compartilhamos</h2>
      <p>Só com os serviços necessários para o Retro Avatar funcionar:</p>
      <ul>
        <li>
          <strong>OpenAI</strong> (Estados Unidos): gera o personagem e as imagens a partir da foto e dos seus textos, e
          verifica se os textos são permitidos. Conforme os termos da OpenAI para uso via API, esses dados não são usados
          para treinar os modelos dela.
        </li>
        <li>
          <strong>Mercado Pago</strong>: processa os pagamentos.
        </li>
        <li>
          <strong>Square Cloud</strong>: hospeda o site, o banco de dados e os arquivos (fotos e imagens).
        </li>
        <li>
          <strong>Cloudflare</strong>: rede que entrega o site com segurança.
        </li>
        <li>
          <strong>Perturbados</strong>: sistema de login das contas.
        </li>
        <li>
          <strong>Serviço de envio de e-mails</strong>: para os avisos sobre os pedidos.
        </li>
      </ul>
      <p>
        Alguns desses serviços ficam fora do Brasil. A transferência internacional é feita para executar o serviço que
        você contratou, com fornecedores que adotam medidas de segurança.
      </p>

      <h2>5. Por quanto tempo guardamos</h2>
      <ul>
        <li>
          <strong>Foto original:</strong> apagada automaticamente em até 7 dias depois do envio (ou em 24 horas, se o
          pedido não for pago).
        </li>
        <li>
          <strong>Personagem e imagens geradas:</strong> enquanto você usar o serviço, para você poder baixar de novo e
          gerar novas imagens. Você pode pedir a exclusão a qualquer momento.
        </li>
        <li>
          <strong>Dados de pedidos e pagamentos:</strong> pelo prazo exigido pelas leis fiscais e de defesa do
          consumidor.
        </li>
      </ul>

      <h2>6. Cookies</h2>
      <p>
        Usamos apenas o cookie de login da conta Perturbados, necessário para saber que é você. Não usamos cookies de
        publicidade nem de rastreamento.
      </p>

      <h2>7. Seus direitos</h2>
      <p>
        Você pode pedir, pelo e-mail {SELLER.email}: confirmação de que tratamos os seus dados, acesso a eles, correção,
        exclusão (inclusive do personagem e das imagens), portabilidade, informação sobre com quem compartilhamos e a
        revogação do consentimento. Respondemos em até 15 dias. Você também pode reclamar à Autoridade Nacional de
        Proteção de Dados (ANPD).
      </p>

      <h2>8. Segurança</h2>
      <p>
        Os arquivos ficam em armazenamento privado, os links de imagem são assinados e expiram, e só você acessa os seus
        pedidos. Nenhum sistema é 100% seguro: se acontecer um incidente que possa trazer risco a você, avisaremos.
      </p>

      <h2>9. Menores de idade</h2>
      <p>
        O serviço é para maiores de 18 anos. Foto de menor só pode ser enviada pelo responsável legal ou com a autorização
        dele.
      </p>

      <h2>10. Alterações</h2>
      <p>Esta política pode ser atualizada. A data da última atualização aparece no topo da página.</p>
    </LegalPage>
  );
}

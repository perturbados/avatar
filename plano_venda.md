# Plano de vendas — Retro Avatar

Objetivo: sair de "site pronto" para **vendas acontecendo toda semana**, com o site **achado no Google** e **citado por IAs** (ChatGPT, Gemini, Claude, Perplexity, Copilot).

Legenda: **[você]** só você consegue fazer (contas, painéis, gravar vídeo) · **[Claude]** posso implementar no código.

Situação em 16/12/2026 (conferido no site publicado):

| Item | Estado |
| :--- | :--- |
| Compra, Pix/cartão, reembolso, aviso de venda no Discord | pronto |
| Preço | R$ 10,00 o pacote (personagem + 3 imagens); +3 imagens R$ 10,00 |
| `robots.txt` | existe, mas o Cloudflare **bloqueia robôs de IA** (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended…) |
| `sitemap.xml` | **não existe** (404) |
| Imagem de prévia de link (WhatsApp, Instagram, X) | **não existe**: o link aparece sem imagem |
| Dados estruturados (schema.org) | **não existem** |
| `llms.txt` | **não existe** |
| Contador de visitas | **não existe** |

---

## Fase 0 — Antes de divulgar (1 dia)

Divulgar com algo quebrado queima a primeira impressão. Faça nesta ordem:

- [x] **[você]** Subir o último zip no Square Cloud e configurar `DISCORD_SALES_WEBHOOK_URL`.
- [ ] **[você]** Cloudflare → Caching → **Purge Everything** (o cache guardava versões antigas).
- [x] **[você]** Numa aba anônima, **criar uma conta nova** no login Perturbados. Se não der para se cadastrar sozinho, é o bloqueio nº 1: ninguém compra.
- [ ] **[você]** Comprar 1 pacote de R$ 10 com uma conta comum: uma vez com **Pix** e uma com **cartão**, de preferência pelo **celular**. Conferir: imagens chegam, aviso chega no Discord.
- [ ] **[você]** Testar o botão de desistir (reembolso) com essa compra, antes de gerar imagens.
- [x] **[você]** Na OpenAI: **limite mensal de gastos** + alerta por e-mail (ex.: limite de US$ 30 no começo).
- [x] **[você]** Conferir se os alertas de erro (`DISCORD_WEBHOOK_URL`) chegam.

**Conta de cada venda** (aproximada, confira as taxas no seu painel do Mercado Pago):

| | Pix | Cartão |
| :--- | ---: | ---: |
| Preço | R$ 10,00 | R$ 10,00 |
| OpenAI (~8 gerações ≈ US$ 0,40) | ≈ R$ 2,30 | ≈ R$ 2,30 |
| Mercado Pago | ≈ R$ 0,10 | ≈ R$ 0,50 |
| **Sobra** | **≈ R$ 7,60** | **≈ R$ 7,20** |

Regra para anúncio pago (Fase 5): **cada venda pode custar no máximo ~R$ 5 em anúncio**, senão você paga para vender.

---

## Fase 1 — Site pronto para Google e IAs (1–2 dias)

### 1.1 Liberar os robôs de busca e de IA no Cloudflare — [você]

Hoje o `robots.txt` publicado diz `Disallow: /` para GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot e outros. Isso vem de uma opção do Cloudflare, não do código do site.

- [ ] Cloudflare → painel do domínio → **AI Crawl Control** (ou *Security → Bots*): desligar "Block AI bots" / "Manage robots.txt" **para este subdomínio**, ou deixar permitido pelo menos:
  - **Busca** (precisam estar liberados para aparecer em respostas com link): `OAI-SearchBot` e `ChatGPT-User` (ChatGPT), `PerplexityBot`, `Claude-SearchBot` e `Claude-User` (Claude), `Bingbot` (Copilot e várias buscas de IA usam o índice do Bing), `Googlebot`.
  - **Treino** (decisão sua): `GPTBot`, `ClaudeBot`, `Google-Extended`, `Applebot-Extended`. Liberar faz os modelos "conhecerem" o Retro Avatar em versões futuras. Para um produto pequeno que quer ser recomendado, **vale liberar**.
- [ ] Depois, abrir `https://retroavatar.perturbados.com.br/robots.txt` e conferir que esses nomes não têm mais `Disallow: /`.

### 1.2 O que eu implemento no site — [Claude]

- [x] **`sitemap.xml`** com home, exemplos, criar, termos e privacidade (e as páginas novas da Fase 3).
- [x] **`robots.txt` do próprio site** apontando para o sitemap e bloqueando só o que é privado (`/pedido/`, `/pedidos`, `/api/`).
- [x] **Imagem de prévia de link** (1200×630, logo + os 3 personagens + "Sua foto vira personagem de PS2 · R$ 10"). Faz o link chamar atenção no WhatsApp, Instagram, X e Discord.
- [x] **Título e descrição** pensados para busca (ex.: *"Retro Avatar — sua foto vira personagem de PS2 | R$ 10"*), com `canonical`.
- [x] **Dados estruturados (schema.org)**: `Product` com preço em BRL, `FAQPage` com as perguntas da home, `Organization`. Ajuda o Google a mostrar preço/FAQ no resultado e ajuda IAs a extrair fatos certos.
- [x] **`llms.txt`**: resumo em texto do que é o site, preço, como funciona e links. Custa nada e algumas IAs leem.
- [x] **Contador de visitas** (Cloudflare Web Analytics: grátis, sem aviso de cookies): o site já carrega o contador quando existe a variável `CF_WEB_ANALYTICS_TOKEN`.
  - [ ] **[você]** Cloudflare → Analytics & Logs → **Web Analytics** → *Add a site* → `retroavatar.perturbados.com.br` → copiar o `token` do código que ele mostra → colocar `CF_WEB_ANALYTICS_TOKEN=<token>` no `.env` do Square Cloud e reiniciar.
- [x] **Página pública de exemplos** (`/exemplos`), com os 3 personagens da home, o que dá para fazer e o botão de criar. É o conteúdo que mais convence e que o Google indexa.
  - [ ] **[você]** Juntar mais exemplos (de preferência **antes e depois**: foto + personagem), sempre com autorização de quem aparece, e me mandar: eu coloco na galeria.
- [ ] **[você]** Depois de publicar, conferir:
  - prévia do link: colar `https://retroavatar.perturbados.com.br` numa conversa do WhatsApp/Discord (ou no *Sharing Debugger* do Facebook);
  - dados estruturados: [Rich Results Test](https://search.google.com/test/rich-results) com o endereço da home;
  - `…/sitemap.xml`, `…/robots.txt` e `…/llms.txt` abrindo no navegador.

### 1.3 Cadastrar o site nos buscadores — [você]

- [ ] **Google Search Console** (search.google.com/search-console): adicionar `https://retroavatar.perturbados.com.br`, verificar pelo DNS no Cloudflare, enviar o `sitemap.xml`, pedir indexação da home.
- [ ] **Bing Webmaster Tools** (bing.com/webmasters): dá para importar direto do Search Console. **Importante para IA**: o Copilot e outras buscas de IA usam o índice do Bing.
- [ ] Em 1–2 semanas, pesquisar `site:retroavatar.perturbados.com.br` no Google e no Bing para ver se apareceu.

> Domínio próprio (opcional, depois): um `retroavatar.com.br` (~R$ 40/ano) é mais fácil de lembrar e de ser citado do que um subdomínio. Se for mudar, mude **antes** de divulgar muito, para não perder links.

---

## Fase 2 — Primeiras 10 vendas (semanas 1–2)

Quem compra primeiro é quem já te conhece. O objetivo aqui é **prova social** (imagens reais para mostrar), não escala.

- [ ] **[você]** Gerar (grátis, com seu acesso de dono) personagens de **você e de 5–10 amigos**, em poses divertidas e em **dupla** ("eu e meu namorado no PS2"). Pedir autorização para usar as imagens na divulgação.
- [ ] **[você]** Postar nos seus perfis e status do WhatsApp com o link. Mensagem simples: *"Fiz um site que transforma sua foto em personagem de PS2. R$ 10, fica pronto em 1 minuto."*
- [ ] **[você]** Mandar em grupos de amigos/família (sem spam: uma vez, com uma imagem boa).
- [ ] **[você]** Pedir para cada amigo que gostou **postar marcando o site**. Dupla é o melhor formato: cada imagem mostra o site para os amigos das duas pessoas.
- [ ] **[você]** Anotar o que as pessoas perguntam ou travam (login? Pix? prazo?) e me passar: vira ajuste no site ou pergunta no FAQ.

Meta: **10 vendas pagas** e **10 imagens autorizadas** para usar.

---

## Fase 3 — Conteúdo que traz gente do Google (semanas 2–4)

O Google e as IAs precisam de **páginas que respondam exatamente o que a pessoa pesquisa**. Hoje só existe a home.

- [ ] **[Claude]** Páginas de entrada, cada uma com texto próprio, exemplos e botão de criar (nada de texto copiado entre elas):
  - "Foto estilo PS2" / "Transformar foto em personagem de PS2"
  - "Avatar estilo jogo antigo" / "Foto em gráfico de PlayStation 2"
  - "Presente criativo: personagem de videogame com a foto da pessoa" (Dia dos Namorados, aniversário, amigo secreto)
  - "Eu e meu amigo/namorado no PS2" (a geração em dupla)
- [ ] **[Claude]** FAQ maior na home (preço, prazo, privacidade da foto, reembolso, posso usar como foto de perfil?), com `FAQPage` no schema.
- [ ] **[você]** Datas para preparar conteúdo com antecedência: **Dia dos Namorados (12/06)**, Natal/amigo secreto, Dia dos Pais/Mães, Dia do Gamer (29/08).

---

## Fase 4 — Divulgação orgânica (contínua, 3–5 posts por semana)

O produto é **visual e mexe com nostalgia**: vídeo curto é o canal certo.

- [ ] **[você]** Criar perfil **@retroavatar** (ou parecido) em **TikTok, Instagram e YouTube Shorts**. O mesmo vídeo vai nos três.
- [ ] **[você]** Formatos que funcionam:
  - **Antes → depois**: foto real, corte seco, personagem PS2, com som de menu do PS2 ou música dos anos 2000.
  - **"Transformei meus amigos em personagem de PS2"**: sequência de 4–6.
  - **Dupla/casal**: "eu e minha namorada viramos personagem de jogo".
  - **Pedidos dos seguidores**: "manda sua foto que eu transformo" (gera comentários e alcance; faça com seu acesso de dono).
  - **Bastidor**: "fiz um site que faz isso por R$ 10".
- [ ] **[você]** Sempre: link na bio, preço no vídeo ("R$ 10"), e legenda com as palavras que as pessoas pesquisam: *personagem de PS2, foto estilo PS2, avatar retrô, PlayStation 2, nostalgia*.
- [ ] **[você]** Comunidades (participe, não só jogue o link): grupos de **nostalgia de PS2/jogos antigos** no Facebook, servidores do **Discord** de games retrô, **X/Twitter** (fios com antes/depois), **Reddit** em português (ex.: r/gamesEcultura, r/brasil em tópicos de humor/nostalgia — leia as regras de cada um sobre divulgação).
- [ ] **[você]** Mandar 5–10 personagens **grátis** para criadores pequenos de games retrô/nostalgia (5 mil–50 mil seguidores), pedindo um post marcando o site. Pequenos respondem mais e o público é certeiro.

---

## Fase 5 — Aparecer em recomendações de IA (contínua)

IAs recomendam o que **aparece em fontes que elas leem**: páginas indexadas (Google/Bing), diretórios, Reddit, YouTube, matérias. Não existe "cadastro em IA"; existe estar presente nessas fontes, com informações claras e consistentes.

- [ ] Fase 1 concluída (robôs liberados, Bing indexado, schema, `llms.txt`). Sem isso o resto rende pouco.
- [ ] **[você]** **Diretórios de ferramentas de IA** (IAs e buscadores leem muito essas listas). Cadastrar em: *There's An AI For That*, *Futurepedia*, *Toolify*, *AI Tools Directory* e similares; e no **Product Hunt** (escolha um dia, prepare imagens e um vídeo curto). Use sempre a mesma descrição curta:
  > Retro Avatar — envie uma foto e vire um personagem 3D low-poly estilo PlayStation 2. Personagem + 3 imagens com pose, fundo e roupa à sua escolha por R$ 10. Também gera imagens em dupla.
- [ ] **[você]** **Nome consistente** em todo lugar: "Retro Avatar" (não variar entre RetroAvatar / Retro-Avatar), mesmo link, mesma descrição.
- [ ] **[você]** **Reddit e fóruns**: quando alguém perguntar "como transformar foto em estilo PS2 / jogo antigo", responder mostrando o resultado e citando o site. Respostas úteis no Reddit são uma das fontes mais citadas por IAs.
- [ ] **[você]** **YouTube**: um vídeo um pouco mais longo (1–3 min) "Como transformar sua foto em personagem de PS2", com o link na descrição. Vídeos e transcrições entram em respostas de IA.
- [ ] **[você]** **Pedir menção** a blogs/perfis de games e tecnologia brasileiros (mande exemplos prontos e um personagem grátis para quem escrever).
- [ ] **[você]** A cada mês, perguntar para ChatGPT, Gemini, Perplexity e Copilot: *"site para transformar foto em personagem de PS2"*. Anote se o Retro Avatar aparece. Leva semanas a meses; o que muda o resultado são os itens acima.

---

## Fase 6 — Anúncio pago (só depois de vídeos que já funcionam no orgânico)

- [ ] **[você]** Pegar os **2–3 vídeos com mais visualizações** no orgânico e impulsionar (TikTok *Spark Ads* ou Meta/Instagram) com **R$ 20/dia por 5 dias**.
- [ ] **[você]** Medir: visitas (Cloudflare Analytics), vendas (avisos no Discord). Conta: gasto ÷ vendas. **Se passar de ~R$ 5 por venda, pare** e teste outro vídeo.
- [ ] **[Claude]** Se for anunciar, posso colocar **marcação de origem** (`?origem=tiktok`) para saber de onde veio cada venda.

---

## Fase 7 — Fazer cada venda trazer outra

- [ ] **[Claude]** **Marca discreta nas imagens** (ex.: `retroavatar.perturbados.com.br` pequeno num canto), opcional para o cliente. Quem posta divulga sem perceber.
- [ ] **[Claude]** **Botão de compartilhar** com texto pronto ("Virei personagem de PS2 🎮 faça o seu: link") — já existe compartilhar nas imagens; dá para melhorar o texto.
- [ ] **[Claude]** **E-mail depois da compra** convidando a gerar mais 3 imagens ou criar a dupla com um amigo.
- [ ] **[Claude]** **Cupom de indicação** (ex.: quem indica ganha +3 imagens quando o amigo compra). Só vale a pena depois de ter algumas dezenas de vendas.

---

## Fase 8 — Organização e impostos

- [ ] **[você]** Com vendas regulares, abrir um **MEI** (atividade ligada a serviços digitais/design) para emitir nota e pagar imposto num valor fixo por mês. Confirme o enquadramento e o código de atividade com um contador.
- [ ] **[você]** Conta do Mercado Pago ligada ao CNPJ quando abrir o MEI (os dados do rodapé e dos termos mudam junto — **[Claude]** atualizo).
- [ ] **[você]** Planilha simples por mês: vendas, reembolsos, gasto OpenAI, gasto com anúncio, sobra.

---

## Métricas para acompanhar (toda semana)

| Métrica | Onde ver | Meta inicial |
| :--- | :--- | :--- |
| Visitas | Cloudflare Web Analytics | crescer semana a semana |
| Vendas | canal de vendas no Discord | 10 nas 2 primeiras semanas; depois 3–5 por semana |
| Conversão (vendas ÷ visitas) | as duas acima | ~1–3% |
| Reembolsos | Discord (avisos ↩️) | abaixo de 1 a cada 10 |
| Falhas de geração | alertas do Discord | quase zero |
| Gasto OpenAI | painel da OpenAI | ≈ R$ 2,30 por venda |
| Páginas indexadas | Google Search Console / Bing | todas as públicas |
| Citações em IA | teste mensal (Fase 5) | aparecer em pelo menos 1 |

---

## Ordem resumida

1. **Hoje:** Fase 0 inteira + liberar robôs no Cloudflare (1.1).
2. **Esta semana:** eu faço a Fase 1.2; você cadastra no Google e no Bing (1.3) e começa a Fase 2 (amigos).
3. **Semanas 2–4:** Fase 3 (páginas de entrada) e Fase 4 (vídeos, 3–5 por semana) + diretórios de IA (Fase 5).
4. **Depois de vídeos que funcionam:** Fase 6 (anúncio pequeno, medindo custo por venda).
5. **Com vendas regulares:** Fases 7 e 8.

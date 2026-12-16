# Plano de Projeto: Gerador de Personagens 3D Retrô (PS1 / PS2 / Xbox 360)

## 1. Visão Geral do Produto
Uma plataforma web onde o usuário envia uma foto (ou descreve um personagem), escolhe a estética retrô desejada (**PS1**, **PS2** ou **Xbox 360**), realiza o pagamento e recebe automaticamente:
1. **Modelo 3D interativo** (`.glb`) pronto para visualizar no navegador ou baixar.
2. **Pacote de imagens (PNGs)** do personagem renderizado em um conjunto de **poses pré-definidas** (ex: pose de batalha, vitória, sentado, capa de jogo, retrato de menu).

---

## Status da Implementação (atualizado em 15/12/2026)
| Parte | Onde | Situação |
| :--- | :--- | :--- |
| Aplicação web (front + API, um processo) | `web/` | ✅ Pronta e testada de ponta a ponta (modo simulado + SSO + build de produção) |
| Pipeline de IA (Modal + Blender) | `pipeline/` | ✅ Código pronto; Blender testado de verdade; estágios de GPU **não testados** (precisam da conta Modal) |
| Contrato entre as duas partes | `docs/contrato-pipeline.md` | ✅ Testado com o código Python real falando com a aplicação |
| Contas e chaves (MP, Modal, R2, Supabase, Resend) | `web/.env.example` | ⏳ Com você |
| Testes com fotos reais na GPU | Fase 1 | ⏳ Depende da conta Modal |

---

## 2. Arquitetura do Sistema

O sistema opera de forma **orientada a eventos e assíncrona**. A GPU no Modal só é acionada após a confirmação real do pagamento, evitando custos ociosos (*scale-to-zero*).

### Fluxo Completo
1. **Front-end:** O usuário faz upload da foto de referência, escolhe o estilo (PS1/PS2/X360) e o pacote de poses. A imagem vai para um bucket temporário.
2. **Checkout:** O usuário paga via **Pix** ou **Cartão**.
3. **Webhook de Pagamento:** O gateway envia uma notificação assinada para o seu Back-end confirmando o pagamento.
4. **Orquestração:** O Back-end atualiza o pedido para `queued` no banco de dados e faz um `POST` para o endpoint do **Modal** (`.spawn()`).
5. **Processamento (Modal):**
   * Container GPU gera a imagem padronizada em A-Pose e a malha 3D.
   * Container CPU/GPU leve aplica o rigging, converte para o estilo retrô no Blender Headless e renderiza as poses.
   * Os arquivos finais (`.glb` e `.png`s) são enviados para o Storage definitivo.
6. **Entrega:** O Modal chama um webhook de retorno no seu Back-end marcando o pedido como `completed`. O site libera a galeria, o visualizador 3D e envia um e-mail com o link de acesso.

### Stack Tecnológica Recomendada
| Camada | Ferramenta Sugerida | Motivo |
| :--- | :--- | :--- |
| **Front-end & API** | Next.js (App Router) + Tailwind CSS | Ecossistema maduro, rotas de API integradas e ótimo SEO. |
| **Visualizador 3D** | `<model-viewer>` (Google) ou React Three Fiber | Leve, responsivo e funciona bem em celular. |
| **Banco de Dados & Auth** | Supabase (PostgreSQL) | Realtime nativo (permite barra de progresso ao vivo na tela do cliente). |
| **Storage de Arquivos** | Cloudflare R2 | Sem taxa de saída (egress) para downloads de imagens e `.glb`. |
| **Pagamentos (BR)** | Mercado Pago, AbacatePay ou Stripe | Pix com aprovação instantânea via webhook. |
| **Infraestrutura de IA** | Modal (Python) | Subida rápida de GPUs sob demanda + Volumes persistentes para modelos. |

### Requisito de Execução: Front-end e Back-end Unificados
Front-end e back-end devem rodar **juntos, como uma única aplicação**, preparada para ser empacotada depois em **um único container**:
* **Um único comando** sobe tudo: `npm run dev` em desenvolvimento e `npm run build && npm start` em produção.
* **Mesma URL e mesma porta:** as páginas ficam em `/` e a API em `/api/*` (ex: `http://localhost:3000` e `http://localhost:3000/api/orders`). Assim não há CORS nem URL de API separada no front.
* **Implementação:** usar Next.js (App Router) com as **Route Handlers** (`app/api/**/route.ts`) como back-end. Os webhooks de pagamento e o callback do Modal também são rotas dessa mesma aplicação.
* **Pronto para container:** usar `output: "standalone"` no `next.config` e configurar tudo por variáveis de ambiente (`.env`), para um `Dockerfile` simples expor uma única porta.
* **Fica fora desse processo:** apenas o pipeline de IA (Modal) e os serviços gerenciados (Supabase, R2, gateway de pagamento), acessados pela aplicação via HTTP/SDK.

---

### Requisito: Autenticação pelo SSO do admin-perturbados
* Não há tela de login própria: o botão "Entrar" redireciona para `https://admin.perturbados.com.br/?redirect=…`, que grava o cookie `perturbados_session` (JWT RS256) em `Domain=.perturbados.com.br`. Por isso o app precisa rodar num subdomínio (ex: `avatar.perturbados.com.br`).
* O servidor valida o cookie via JWKS (`alg RS256`, `iss` e `aud` conferidos) e usa `sub` como dono do pedido. Cada pessoa só vê os próprios pedidos; admin vê todos.
* Desenvolvimento local: `AUTH_MODE=dev` simula um usuário (a aplicação se recusa a subir assim em produção).

### Requisito: Admin dos Perturbados gera sem pagar (com segurança)
* Opção "Gerar sem pagamento" só aparece para `is_admin`, mas **a decisão é sempre do servidor**: JWT válido com `role=admin` **e** confirmação em tempo real no `/api/v1/auth/introspect` (admin bloqueado ou rebaixado perde o acesso na hora; erro de rede nega).
* Teto diário por admin (`ADMIN_FREE_DAILY_LIMIT`), registro de quem liberou (`granted_by`), alerta no Discord/Telegram a cada uso, checagem de `Origin` contra CSRF e nada de estorno em pedido liberado.

### Requisito: Pagamento com Mercado Pago Bricks
* O front renderiza o **Payment Brick** (Pix + cartão) com a `MP_PUBLIC_KEY`. O `formData` vai para `POST /api/orders/[id]/pay`, que cria o pagamento em `/v1/payments` com o **valor do banco** (nunca o do navegador).
* Cartão aprovado já dispara a GPU. Pix fica pendente até o webhook, que tem assinatura validada e status confirmado na API do MP.
* `PAYMENT_PROVIDER=mock` simula tudo localmente. As chaves estão no `web/.env.example`.

### Requisito: UI com shadcn/ui
* Componentes shadcn/ui (estilo base-nova, sobre Base UI) + Tailwind 4, tema escuro "retro night" e fonte pixel para os títulos.

---

## 3. Pipeline Técnico no Modal (O Coração do Produto)

Para otimizar custos e estabilidade, o pipeline deve ser dividido em etapas usando **Modal Volumes** (para armazenar os pesos das IAs sem precisar baixá-los a cada execução).

### Etapa 1: Padronização 2D em A-Pose (GPU `L4` ou `A10G`)
* **Objetivo:** Transformar a foto/prompt do usuário em uma imagem limpa de corpo inteiro, fundo branco, de frente e em **A-Pose** (braços levemente abertos em 45°), já com a estética de textura do console escolhido.
* **Ferramentas:** ~~Flux.1 + PuLID~~ → **SDXL + ControlNet OpenPose + IP-Adapter** (implementado). Motivo: PuLID e os IP-Adapters de Flux exigem o FLUX.1-dev, cuja licença **não permite uso comercial**. O ControlNet garante a A-Pose. FLUX.1-schnell (Apache 2.0) ficou como alternativa.
* **Por que isso é obrigatório:** Modelos de imagem-para-3D falham ou geram braços colados no corpo se a foto original estiver em ângulos aleatórios. A A-Pose garante que o auto-rigging funcione.

### Etapa 2: Geração da Malha 3D Base (GPU `A10G` ou `L40S`)
* **Objetivo:** Converter a imagem em A-Pose em uma malha 3D texturizada (`.glb`).
* **Ferramentas:** **Hunyuan3D 2** (implementado) ou **TRELLIS** (alternativa documentada, licença MIT). Atenção: a licença do Hunyuan3D 2 exclui UE, Reino Unido e Coreia do Sul e exige licença própria acima de 1 milhão de usuários/mês.

### Etapa 3: Auto-Rigging Humanoide (GPU `T4`/`L4` ou CPU)
* **Objetivo:** Inserir um esqueleto padrão humanoide (compatível com animações Mixamo/BVH) na malha gerada.
* **Ferramentas:** implementado no próprio Blender (esqueleto-base ajustado às proporções da malha + pesos automáticos, com fallback). **UniRig** fica como melhoria futura.

### Etapa 4: Estilização Retrô + Poses + Render (CPU no Modal com Blender Headless)
Um script Python executado via `blender --background --python processar.py` realiza automaticamente:
1. **Decimation & Texturização** conforme o estilo escolhido:

| Estilo | Contagem de Triângulos | Resolução de Textura | Filtro / Shader |
| :--- | :--- | :--- | :--- |
| **PS1** | 300 – 800 tris | 64×64 ou 128×128 px | Filtro *Closest/Nearest* (pixelado), sem normal map, iluminação simples (*flat* / *vertex*). |
| **PS2** | 1.500 – 3.500 tris | 256×256 ou 512×512 px | Filtro linear, sombras suaves, brilho especular simples. |
| **Xbox 360** | 6.000 – 12.000 tris | 512×512 ou 1024×1024 px | Bake de *Normal Map* e *Roughness/Specular* a partir da malha original da IA. |

2. **Aplicação de Poses Pré-definidas:** O script carrega sua biblioteca de arquivos de pose (`.fbx` ou `.bvh` salvos no Modal Volume), aplica cada pose no esqueleto do personagem, posiciona a câmera/iluminação temática (ex: fundo de menu retrô ou estúdio) e renderiza um `.png` por pose (usando **EEVEE** para renderização em poucos segundos).
3. **Exportação:** Salva o `.glb` final estilizado + todos os `.png`s no Cloudflare R2.

---

## 4. Modelagem de Dados (Simplificada)

```text
orders (pedidos)  (schema real: web/src/lib/db/client.ts)
├── id (uuid)
├── user_id (text: `sub` do SSO, dono do pedido)
├── email (text)
├── granted_by (text: admin que liberou sem pagamento, ou null)
├── status (pending, paid, processing, completed, failed, refunded)
├── package (basic, complete) · styles (jsonb) · poses (jsonb) · amount_cents
├── payment_provider · payment_id (único: idempotência) · payment_data (jsonb: Pix/QR)
├── input_key (foto no storage) · input_deleted_at (LGPD)
├── attempt · regen_used · result_attempt · pipeline_call_id
├── stage · stage_style · progress · stage_message (barra de progresso ao vivo)
├── outputs (jsonb: { estilo: { glb, poses[] } }; URLs são assinadas na hora da leitura)
├── failure_reason · error_log
└── created_at · updated_at · paid_at · dispatched_at · completed_at
```

---

## 5. Estimativa de Custos e Margem (Unit Economics)

Valores aproximados por personagem gerado (considerando execução otimizada com modelos em cache no Modal Volume):

| Item | Tempo / Uso Estimado | Custo Aproximado |
| :--- | :--- | :--- |
| **Modal GPU (Etapas 1 e 2)** | ~60s a 90s em L40S/A10G | US$ 0,05 – US$ 0,10 |
| **Modal CPU/GPU leve (Rig + Blender)** | ~30s a 60s | US$ 0,01 – US$ 0,02 |
| **Storage (Cloudflare R2)** | ~15 MB por pedido | Praticamente zero |
| **Taxa de Pagamento (Pix)** | ~1% a 1,5% | R$ 0,20 – R$ 0,50 |
| **Custo Total por Cliente** | — | **~R$ 0,60 a R$ 1,20** |

**Sugestão de Precificação (MVP):**
* **Pacote Básico (R$ 19,90):** 1 estilo + 4 poses em PNG + arquivo `.glb`.
* **Pacote Completo (R$ 34,90):** Os 3 estilos (PS1, PS2 e Xbox 360) do mesmo personagem + 8 poses.
* *Margem bruta estimada acima de 90%, permitindo absorver eventuais re-gerações gratuitas caso uma pose não fique perfeita.*

---

## 6. Roadmap de Desenvolvimento (4 Fases)

### Fase 1: Prova de Conceito do Pipeline (Semanas 1–2)
*Não construa o site ainda.* O foco total é validar a qualidade visual e a estabilidade do rigging.
* [ ] Criar conta no Modal e configurar o Volume com os pesos do Flux + Hunyuan3D 2 (ou TRELLIS). *(código pronto: `pipeline/modal_app.py` + função `download_weights`; **falta você criar a conta, o secret e rodar o download** (ver `pipeline/README.md`))*
* [x] Montar a biblioteca inicial com 5 poses fixas (`.fbx`/`.bvh`) e testar o auto-rigging. *(8 poses procedurais em `pipeline/blender/poses.json`, sem depender de arquivos externos; esqueleto humanoide com nomes Mixamo + heat weighting, testado no Blender 4.2)*
* [x] Escrever o script `processar.py` do Blender para aplicar os 3 presets (PS1, PS2, X360) e renderizar os PNGs. *(testado nos 3 estilos × 8 poses: PS1 600, PS2 2.800 e Xbox 360 10.000 triângulos; normal map no Xbox 360)*
* [ ] Testar com 15 fotos variadas (pessoas diferentes, roupas largas, óculos, iluminação ruim) para medir a taxa de sucesso. *(**precisa da GPU no Modal**: `modal run pipeline/modal_app.py --image foto.jpg` roda o pipeline sem a aplicação)*

### Fase 2: Back-end, Storage e Pagamento (Semana 3)
* [x] Criar o projeto Next.js único (front + API no mesmo processo e porta), com `output: "standalone"` e um `Dockerfile` básico. *(`web/`: `npm run dev` ou `npm run build && npm start`; `web/Dockerfile`)*
* [ ] Configurar projeto no Supabase e bucket no Cloudflare R2. *(código pronto: drivers `postgres` e `r2`, schema criado sozinho; **falta você criar as contas e preencher o `.env`**)*
* [x] Implementar criação de cobrança Pix e rota de webhook com validação de assinatura e idempotência (garantir que o mesmo pagamento nunca dispare duas GPUs). *(Payment Brick do Mercado Pago (Pix + cartão), webhook com `x-signature` + consulta na API, `markPaid` atômico; pagamento duplicado é estornado sozinho)*
* [x] Conectar o webhook de pagamento ao endpoint `.spawn()` do Modal e criar o callback de conclusão. *(contrato em `docs/contrato-pipeline.md`; callbacks HMAC em `/api/webhooks/pipeline`)*
* [x] Implementar envio de e-mail transacional (ex: Resend) com o link do resultado. *(Resend ou console)*

### Fase 3: Front-end e Experiência do Usuário (Semana 4)
* [ ] Criar landing page com exemplos reais (antes e depois: foto -> modelos PS1/PS2/X360 + poses). *(landing pronta com ilustrações; **trocar pelos exemplos reais** depois dos testes na GPU)*
* [x] Construir fluxo de upload com dicas visuais ("envie foto com boa luz e rosto visível").
* [x] Criar página de status em tempo real (mostrando as etapas: *Gerando modelo 3D -> Aplicando estilo PS1 -> Fotografando poses...*). *(consulta a cada 2s em `/api/orders/[id]`; não depende do Realtime do Supabase)*
* [x] Adicionar visualizador 3D interativo + botão de download do `.glb` e das imagens (com opção de compartilhar direto no Instagram/TikTok). *(`<model-viewer>` + Web Share API)*

### Fase 4: Blindagem e Lançamento (Semana 5)
* [x] Configurar `timeout` rígido e `max_containers` no Modal para proteger seu cartão contra loops ou picos inesperados. *(todos os estágios têm timeout, max_containers e retries; orquestrador com 15 min; a aplicação marca como falha os pedidos sem notícias há 20 min)*
* [x] Adicionar filtro básico de moderação na imagem de entrada (NSFW). *(estágio `moderation` no Modal; reprovação vira `failed` com estorno automático)*
* [x] Criar política de "1 re-geração grátis" caso o usuário não goste do resultado (reduz pedidos de reembolso). *(se a nova geração falhar, o resultado anterior é mantido)*
* [x] Configurar rotina automática para apagar fotos originais dos usuários após 7 dias (privacidade / LGPD). *(job interno a cada hora; pedidos nunca pagos têm a foto apagada em 24h)*

---

## 7. Principais Riscos Técnicos e Mitigações

1. **Deformação nas poses (braços/pernas tortos no rigging):**
   * *Mitigação:* Manter as poses pré-definidas sem contorcionismos extremos (evitar braços cruzados na frente do peito ou agachamentos muito fechados no MVP) e forçar rigorosamente a A-Pose na Etapa 1.
2. **Cold Start do Modal (demora para ligar a GPU):**
   * *Mitigação:* Usar **Modal Memory Snapshots** (para reduzir o tempo de inicialização) e alinhar a expectativa na interface ("Seu personagem fica pronto em cerca de 2 minutos").
3. **Falha durante a geração após o cliente pagar:**
   * *Mitigação:* Configurar `retries=2` nas funções do Modal. Se falhar definitivamente, marcar o pedido como `failed`, alertar você (via Discord/Telegram webhook) e oferecer crédito automático ou estorno.
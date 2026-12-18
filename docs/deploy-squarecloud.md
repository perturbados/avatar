# Deploy do Retro Avatar no Square Cloud — passo a passo

Guia completo: o que você precisa, **onde pegar** e **onde colocar** cada coisa.
O zip vai **já buildado**: o Square Cloud só executa `node start.js`, não compila nem instala nada.

## Visão geral

| # | Etapa | Onde |
| :- | :--- | :--- |
| 1 | Pegar a URL e o certificado do Postgres | Painel do Square Cloud → banco de dados |
| 2 | Gerar o zip (com o certificado dentro) | Sua máquina |
| 3 | Subir o zip e criar o app | Painel do Square Cloud |
| 4 | Variáveis de ambiente secretas | Painel do Square Cloud → app → Settings |
| 5 | Domínio `retroavatar.perturbados.com.br` | Square Cloud (Network) + DNS de `perturbados.com.br` |
| 6 | Liberar o domínio no SSO | `admin.perturbados.com.br` |
| 7 | Webhook do Mercado Pago | Painel do Mercado Pago |
| 8 | Testar um pagamento | Site |
| 9 | Geração das imagens | OpenAI |
| 10 | Virar a chave para produção | Mercado Pago + Square Cloud |

Arquivos envolvidos (todos na sua máquina, fora do git):

```text
avatar/deploy/
├── squarecloud/
│   ├── .env                  # configurações NÃO secretas (já preenchido)
│   └── certs/postgres.pem    # você coloca aqui (etapa 1)
└── retro-avatar-squarecloud.zip   # o que você sobe (etapa 2)
```

---

## 1. Postgres: URL e certificado

O Postgres do Square Cloud exige **senha + certificado de cliente (TLS)**. O app já sabe usar o certificado.

1. Painel do Square Cloud → **Banco de dados** → seu Postgres → aba **Conexão**.
2. Copie a **URL de conexão**. Formato:
   `postgresql://squarecloud:<SENHA>@square-cloud-db-<id>.squareweb.app:<PORTA>/squarecloud`
   → guarde para a etapa 4 (`DATABASE_URL`). **Não** coloque em arquivo.
3. Na mesma aba, **Certificado SSL/TLS** → baixe o arquivo `.pem`.
4. Salve como **`avatar/deploy/squarecloud/certs/postgres.pem`** (crie a pasta `certs`).

> O schema (tabelas) é criado sozinho na primeira conexão. O banco precisa estar **ligado**.

## 2. Gerar o zip

```bash
cd avatar/web
npm install            # só na primeira vez
./scripts/package-squarecloud.sh
```

Saída: `avatar/deploy/retro-avatar-squarecloud.zip`.
O script faz o build, monta o pacote, **preserva** `deploy/squarecloud/.env` e `deploy/squarecloud/certs/`, e avisa se faltar algum dos dois.
Rode de novo sempre que mudar o código.

## 3. Subir no Square Cloud

1. Painel → **Novo app / Upload** → envie `retro-avatar-squarecloud.zip`.
2. O `squarecloud.app` dentro do zip já define: nome *Retro Avatar*, `MAIN=start.js`, 1024 MB de RAM, subdomínio `retroavatar` (→ `retroavatar.squareweb.app`).
   - Se o subdomínio estiver ocupado ou faltar RAM no plano, edite `web/squarecloud/squarecloud.app` (`SUBDOMAIN`, `MEMORY`) e gere o zip de novo.
3. Garanta que **Publicação na Web / Web Publication** está ligada.
4. O primeiro start vai **falhar** até a etapa 4 (faltam os segredos). É esperado.

## 4. Variáveis de ambiente (segredos)

Painel → app → **Settings → Environment Variables**. Variáveis do painel **têm prioridade** sobre o `.env` do zip.

| Variável | Valor | Onde pegar |
| :--- | :--- | :--- |
| `MP_ACCESS_TOKEN` | `APP_USR-4220…` (o token de teste que você já tem) | MP → Suas integrações → *Retro avatar* → Credenciais de teste |
| `MP_WEBHOOK_SECRET` | por enquanto qualquer texto, ex. `provisorio` | o valor real vem na etapa 7 |
| `DATABASE_URL` | a URL copiada na etapa 1 | Square Cloud → banco → Conexão |
| `PIPELINE_DRIVER` | `openai` | (texto fixo) |
| `OPENAI_API_KEY` | `sk-…` | https://platform.openai.com/api-keys (veja a etapa 9) |
| `TRIPO_API_KEY` | `tsk_…` | https://platform.tripo3d.ai → API Keys (modelo 3D; sem ela o 3D fica desligado) |
| `UNSAFE_ALLOW_MOCKS_IN_PRODUCTION` | `false` | (texto fixo) |
| `STORAGE_DRIVER` | `squarecloud` | (texto fixo) |
| `ADMIN_OWNER` | seu e-mail do SSO | único admin que gera sem pagar (vários separados por vírgula) |
| — | — | **Preço fixo no código** (`web/src/lib/catalog.ts`): pacote = personagem + 3 imagens por R$ 10,00; +3 imagens para o mesmo personagem pelo mesmo valor; Perturbados Oficiais e admins pagam R$ 5,00. As antigas `PRICE_*`, `ADMIN_PRICE_*` e `POSE_PACK_SIZE` são ignoradas. |
| `SQUARECLOUD_BLOB_API_KEY` | a chave do Blob | https://squarecloud.app/account/security → chave com escopos `blob:read` e `blob:write`, **sem** restringir a aplicações (o Square recusa blob + restrição) |

Já estão no `.env` do zip (não precisa mexer): `DATABASE_CERT_PATH=./certs/postgres.pem`, `APP_URL`, `APP_SECRET`, `MP_PUBLIC_KEY`, `PAYMENT_PROVIDER=mercadopago`, SSO, preços e limites.
Variáveis antigas do Modal (`MODAL_SUBMIT_URL`, `PIPELINE_SHARED_SECRET`) não são mais usadas: pode apagar.

Depois: **Restart** no app. Confira os **Logs**: deve aparecer `Ready` e `[jobs] varredura ... ativas`.
Teste: `https://retroavatar.squareweb.app/api/health` → `{"ok":true,"db":true,"storage":true}`.
Se vier `"ok":false`, o log mostra `[health] banco indisponível: <motivo>` ou `[health] storage indisponível: <motivo>`
(chave do Blob errada, sem os escopos ou conta sem plano pago ativo).

## 5. Domínio `retroavatar.perturbados.com.br`

Domínio próprio exige plano **Standard ou superior**.

1. Square Cloud → app → **Settings → Network** → adicione `retroavatar.perturbados.com.br`.
2. No provedor de DNS de `perturbados.com.br` (onde estão os nameservers — se for Cloudflare, é lá), crie **exatamente** o que o Square mostrar:
   - `CNAME retroavatar` → `cname.squareweb.app`
   - `TXT _cf-custom-hostname.retroavatar` → valor mostrado
   - `TXT _acme-challenge.retroavatar` → valor(es) mostrado(s) (às vezes são dois: crie os dois)
   - Se usar Cloudflare, deixe o CNAME **sem proxy** (nuvem cinza) a menos que o Square indique o contrário.
3. Aguarde ficar **active** na página Network (minutos, até algumas horas). O SSL é automático.
4. Se ficar pendente por mais de 24 h, o Square desanexa: adicione de novo (os registros podem ficar).

## 6. SSO (admin.perturbados.com.br)

O login usa o cookie `perturbados_session` do domínio `perturbados.com.br`, por isso o app **só funciona logado** em `retroavatar.perturbados.com.br` (em `*.squareweb.app` o site abre, mas sem login).
Se o admin-perturbados tiver lista de origens/redirects permitidos, inclua `https://retroavatar.perturbados.com.br`.

## 7. Webhook do Mercado Pago

Só depois que o domínio estiver respondendo (o MP valida a URL).

1. https://www.mercadopago.com.br/developers/panel/app → **Retro avatar** (ID 4584098141281098) → **Webhooks → Configurar notificações**.
2. Modo **de teste** e **produtivo**: URL
   `https://retroavatar.perturbados.com.br/api/webhooks/payment`
3. Evento: **Pagamentos** (`payment`). Salvar.
4. Copie a **Assinatura secreta** gerada.
5. Square Cloud → `MP_WEBHOOK_SECRET` = essa assinatura → **Restart**.
6. Botão **Simular notificação** no painel do MP: no log do app não deve aparecer 401.

## 8. Testar um pagamento (credenciais de teste: nada é cobrado)

1. Entre em `https://retroavatar.perturbados.com.br`, faça login e crie um pedido.
2. Na tela de pagamento (Brick do MP), cartão de teste:
   - Mastercard `5031 4332 1540 6351`, CVV `123`, validade `11/30`
   - Nome do titular: **`APRO`** (aprovado) · `OTHE` (recusado) · `CONT` (pendente)
   - CPF: `12345678909`
   - E-mail do pagador: **diferente** do e-mail da conta vendedora de teste.
3. Aprovado → o pedido vai para "gerando" e em 1 a 3 minutos aparecem o personagem e as poses.
   Depois, na mesma página, teste uma **imagem** (gasta 1 crédito) e a compra de **+3 imagens**.
4. Pix com credencial de teste gera QR, mas não dá para pagar de verdade: a confirmação vem pelo webhook quando o MP simular.

## 9. Geração das imagens (OpenAI)

As imagens são geradas pela API de imagens da OpenAI direto do app (não precisa de GPU nem de Modal).

1. https://platform.openai.com/api-keys → **Create new secret key** (projeto só para o Retro Avatar, se quiser separar os custos).
2. https://platform.openai.com/settings/organization/billing → coloque crédito e, de preferência, um **limite de gasto mensal**.
3. Square Cloud → Environment Variables: `PIPELINE_DRIVER=openai` e `OPENAI_API_KEY=<a chave>` → **Restart**.
4. Custo por pedido (qualidade `high`): cerca de US$ 0,05 por geração. Pacote = ficha (personagem em T-pose recortado + cenário em volta = 2) + 3 imagens × 2 gerações (personagem recortado + fundo) = 8 gerações (~US$ 0,40); +3 imagens = 6 gerações (~US$ 0,30). Nova geração do personagem = 2.

Personagem 3D (Tripo, sem assinatura, crédito pré-pago em https://platform.tripo3d.ai/billing): opcional, R$ 5 por imagem ("Transformar em 3D"). Custo de cada um: a T-pose com a roupa da imagem (OpenAI, ~US$ 0,05; a ficha não precisa) + modelo e esqueleto ActorCore no Tripo (US$ 0,40 + US$ 0,25 ≈ US$ 0,65, ~80 s) + a pintura do modelo (a OpenAI pinta frente, costas e lados: 4 imagens, ~US$ 0,20 a 0,40, ~2 min; o encaixe na textura é feito no próprio servidor, sem GPU); as 13 animações grátis são reaproveitadas, sem custo. Cada compra de mais 2 animações (R$ 5) custa US$ 0,20 no Tripo. Coloque `TRIPO_API_KEY` nas variáveis e mantenha saldo: sem saldo, a geração falha, tenta de novo e depois estorna o cliente.

Opcionais: `OPENAI_IMAGE_QUALITY` (`low`/`medium`/`high`), `OPENAI_CONCURRENCY` (imagens ao mesmo tempo, padrão 4), `OPENAI_IMAGE_MODEL`, `OPENAI_TEXT_MODEL` (modelo pequeno que confere se o texto da roupa é mesmo roupa, padrão `gpt-5.4-nano`).

## 10. Virar para produção (dinheiro de verdade)

1. Painel do MP → *Retro avatar* → **Credenciais de produção** → ativar (pede dados do negócio).
2. Square Cloud:
   - `MP_PUBLIC_KEY` = public key de produção
   - `MP_ACCESS_TOKEN` = access token de produção
   - `MP_WEBHOOK_SECRET` = assinatura do webhook (confira se o modo produtivo está configurado)
   → **Restart**.
3. Faça uma compra real de valor baixo e estorne pelo painel do MP.

## Opcionais recomendados

| O quê | Por quê | Variáveis (no painel do Square Cloud) |
| :--- | :--- | :--- |
| Resend | Enviar e-mails de verdade (hoje só aparecem no log). | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` |
| Visitas | Contador de visitas do Cloudflare Web Analytics (sem cookies). | `CF_WEB_ANALYTICS_TOKEN` |
| Vendas | Aviso no Discord de cada pagamento aprovado e de cada reembolso, com o valor (pedidos grátis não avisam). | `DISCORD_SALES_WEBHOOK_URL` |
| Alertas | Avisos de falha/pagamento estranho. | `DISCORD_WEBHOOK_URL` ou `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` |

### Storage (Square Cloud Blob)

As fotos e imagens ficam no Blob, no bucket **privado**, na pasta `retro-avatar/` (variável `SQUARECLOUD_BLOB_PREFIX`).
Sem URL pública: o navegador recebe links assinados do próprio app (`/api/storage/...`), que expiram e ficam em cache no navegador.
- Precisa de **plano pago ativo** (sem plano o Blob recusa tudo). Inclui **1 GB**; cada personagem completo ocupa ~15 MB (com poses extras, mais). Acompanhe em *Minha conta → Uso*; ao lotar, novos uploads falham até apagar arquivos ou ligar o excedente (Standard+).
- Leituras pelo app contam na cota diária de download do Blob (zera 00:00 UTC). O cache do navegador evita baixar a mesma imagem de novo.
- As credenciais S3 são obtidas da chave na subida do app (limite de 10 consultas por hora por conta). Se quiser evitar a consulta, defina `SQUARECLOUD_S3_ACCESS_KEY_ID` e `SQUARECLOUD_S3_SECRET_ACCESS_KEY`.
- **Não use `STORAGE_DRIVER=local` em produção**: um upload novo do zip apaga os personagens e, sem a ficha, não dá para gerar poses novas.

Dica: para reenviar código novo sem perder arquivos, use **Commit** no Square Cloud (atualiza arquivos) em vez de criar um app novo. Variáveis do painel sobrevivem a commits e restarts, mas **não** a um app novo.

## Problemas comuns (veja os Logs do app)

| Mensagem no log | Causa | Solução |
| :--- | :--- | :--- |
| `Variáveis de ambiente obrigatórias ausentes: MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET` | Etapa 4 não feita | Crie as variáveis e reinicie |
| `DATABASE_CERT_PATH aponta para um arquivo que não existe` | `.pem` fora do zip | Coloque em `deploy/squarecloud/certs/postgres.pem` e gere o zip de novo |
| `connection requires a valid client certificate` | Faltou `DATABASE_CERT_PATH` | Crie a variável `./certs/postgres.pem` |
| `password authentication failed` | Senha mudou (redefinida no painel do banco) | Copie a URL nova para `DATABASE_URL` |
| `certificate` / `bad certificate` | Certificado do banco foi redefinido | Baixe o `.pem` novo e gere o zip de novo |
| Site abre mas não loga | Acessando por `*.squareweb.app` ou SSO sem liberar o domínio | Etapas 5 e 6 |
| Webhook com 401 no log | `MP_WEBHOOK_SECRET` errado/provisório | Etapa 7 |
| Pagamento recusado "Pagamento recusado pelo Mercado Pago" | Dados de teste errados ou credencial incompatível | Use o cartão da etapa 8; e-mail do pagador ≠ conta vendedora |

## Segurança

- Nunca commite `deploy/` (já está no `.gitignore`), o `.pem` nem tokens.
- Segredos (`MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `DATABASE_URL`) ficam **só** no painel do Square Cloud.
- Se algum token vazar: gere outro no painel do MP (Credenciais → renovar) e atualize a variável.

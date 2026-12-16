# Retro Avatar

Foto → personagem 3D de PS2 (ficha + poses prontas em PNG), gerado com a API de imagens da OpenAI.
Depois o cliente gera poses novas descrevendo a cena (créditos).

```text
avatar/
├── web/          # front-end + API no mesmo processo (Next.js 16, shadcn/ui)
├── experiments/  # teste_prompt.py: testa os prompts de geração fora do site
└── docs/deploy-squarecloud.md  # deploy passo a passo
```

## Rodar localmente (sem nenhuma conta)

```bash
cd web
cp .env.example .env
# para testar sem o SSO, no .env: AUTH_MODE=dev e DEV_USER_ROLE=admin (ou guest)
npm install
npm run dev            # http://localhost:3000 (páginas em /, API em /api/*)
```

Sem chaves configuradas, tudo é simulado: SQLite em `web/data/`, storage em disco, pagamento
(com botão "simular Pix") e um gerador falso que produz imagens de exemplo (sem gastar com a OpenAI).

## Produção (Square Cloud)

O deploy é um zip gerado por `web/scripts/package-squarecloud.sh`; o passo a passo está em
[`docs/deploy-squarecloud.md`](docs/deploy-squarecloud.md). Para rodar o build de produção localmente:

```bash
cd web
npm run build && npm start
```

Antes, preencha o `web/.env` (todas as variáveis estão comentadas no `.env.example`):

| O quê | Variáveis | Onde conseguir |
| :--- | :--- | :--- |
| Domínio | `APP_URL` | subdomínio de `perturbados.com.br` (necessário para receber o cookie do SSO) |
| Segredo | `APP_SECRET` | `openssl rand -hex 32` |
| Mercado Pago (Bricks) | `PAYMENT_PROVIDER=mercadopago`, `MP_PUBLIC_KEY`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` | painel do MP; webhook em `${APP_URL}/api/webhooks/payment` (evento Pagamentos) |
| Banco | `DATABASE_URL`, `DATABASE_CERT_PATH` | Postgres do Square Cloud (URL + certificado .pem). O schema é criado e migrado sozinho |
| Storage | `STORAGE_DRIVER=squarecloud`, `SQUARECLOUD_BLOB_API_KEY` | Square Cloud → Segurança (escopos blob:read e blob:write) |
| Geração das imagens | `PIPELINE_DRIVER=openai`, `OPENAI_API_KEY` | platform.openai.com → API keys |
| E-mail | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` | Resend |
| Alertas (opcional) | `DISCORD_WEBHOOK_URL` ou `TELEGRAM_*` | |

A aplicação **se recusa a subir** em produção com pagamento ou geração simulados, com `AUTH_MODE=dev` ou com segredos de desenvolvimento.

## Segurança (resumo)

- Login só pelo SSO `admin.perturbados.com.br` (cookie `perturbados_session` validado via JWKS RS256, `iss` e `aud`). Cada usuário só vê os próprios pedidos.
- **Admins pagam no mínimo R$ 2** (preços próprios por pacote). **Só o dono (`ADMIN_OWNER`) gera sem pagar**: decidido no servidor, com JWT `role=admin` **e** confirmação em tempo real no `/introspect`, teto diário, registro de quem liberou e alerta a cada uso.
- Valor cobrado sempre vem do banco. Webhook com assinatura conferida e status confirmado na API do MP. O mesmo pagamento nunca dispara duas gerações, e pagamento duplicado é estornado.
- Poses do seu jeito: texto moderado antes de gastar crédito, crédito devolvido quando a geração falha, limite de poses simultâneas e de tentativas barradas.
- Checagem de `Origin` (CSRF) nas rotas que mudam estado, tipo real da imagem conferido pelos bytes, limite de upload e anti-spam de pedidos.
- LGPD: fotos originais apagadas em 7 dias (pedidos não pagos em 24h).

## Testes

```bash
cd web && npm run typecheck && npm run lint && npm test
```

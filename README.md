# Retro Avatar

Foto → personagem low poly (ficha + poses prontas em PNG). Depois o cliente gera poses novas descrevendo a cena (créditos).
O plano completo e o status estão em [`plano_de_projeto_saas_de_personagens_3d_retr.md`](plano_de_projeto_saas_de_personagens_3d_retr.md).

```text
avatar/
├── web/        # Front-end + API no MESMO processo e porta (Next.js 16, shadcn/ui)
├── pipeline/   # OBSOLETO (Modal/SDXL/Blender) + experiments/gptimg (testes de prompt com a OpenAI)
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

## Produção: um comando, um container

```bash
cd web
npm run build && npm start          # ou:
docker build -t retro-avatar web/ && docker run -p 3000:3000 --env-file web/.env -v retro-data:/data retro-avatar
```

Antes, preencha o `web/.env` (todas as variáveis estão comentadas no `.env.example`):

| O quê | Variáveis | Onde conseguir |
| :--- | :--- | :--- |
| Domínio | `APP_URL` | subdomínio de `perturbados.com.br` (necessário para receber o cookie do SSO) |
| Segredo | `APP_SECRET` | `openssl rand -hex 32` |
| Mercado Pago (Bricks) | `PAYMENT_PROVIDER=mercadopago`, `MP_PUBLIC_KEY`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` | painel do MP; webhook em `${APP_URL}/api/webhooks/payment` (evento Pagamentos) |
| Banco | `DATABASE_URL` | Supabase → connection string do pooler (porta 6543). O schema é criado sozinho |
| Storage | `STORAGE_DRIVER=squarecloud`, `SQUARECLOUD_BLOB_API_KEY` (ou `STORAGE_DRIVER=r2`, `R2_*`) | Square Cloud → Segurança (escopos blob:read e blob:write) |
| Geração das imagens | `PIPELINE_DRIVER=openai`, `OPENAI_API_KEY` | platform.openai.com → API keys |
| E-mail | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` | Resend |
| Alertas (opcional) | `DISCORD_WEBHOOK_URL` ou `TELEGRAM_*` | |

A aplicação **se recusa a subir** em produção com pagamento ou geração simulados, com `AUTH_MODE=dev` ou com segredos de desenvolvimento.

## Segurança (resumo)

- Login só pelo SSO `admin.perturbados.com.br` (cookie `perturbados_session` validado via JWKS RS256, `iss` e `aud`). Cada usuário só vê os próprios pedidos.
- **Admin gera sem pagar**: decidido só no servidor, com JWT `role=admin` **e** confirmação em tempo real no `/introspect`, teto diário, registro de quem liberou e alerta a cada uso.
- Valor cobrado sempre vem do banco. Webhook com assinatura conferida e status confirmado na API do MP. O mesmo pagamento nunca dispara duas gerações, e pagamento duplicado é estornado.
- Poses do seu jeito: texto moderado antes de gastar crédito, crédito devolvido quando a geração falha, limite de poses simultâneas e de tentativas barradas.
- Checagem de `Origin` (CSRF) nas rotas que mudam estado, tipo real da imagem conferido pelos bytes, limite de upload e anti-spam de pedidos.
- LGPD: fotos originais apagadas em 7 dias (pedidos não pagos em 24h).

## Testes

```bash
cd web && npm run typecheck && npm run lint && npm test
```

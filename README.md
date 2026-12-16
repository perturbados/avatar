# Retro Avatar

Foto → personagem 3D retrô (PS1, PS2, Xbox 360) em `.glb` com esqueleto + pacote de poses em PNG.
O plano completo e o status estão em [`plano_de_projeto_saas_de_personagens_3d_retr.md`](plano_de_projeto_saas_de_personagens_3d_retr.md).

```text
avatar/
├── web/        # Front-end + API no MESMO processo e porta (Next.js 16, shadcn/ui)
├── pipeline/   # IA na GPU (Modal) + estilização e poses (Blender headless)
└── docs/contrato-pipeline.md   # contrato entre web/ e pipeline/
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
(com botão "simular Pix") e um pipeline falso que gera `.glb` e `.png` de exemplo seguindo o contrato real.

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
| Segredos | `APP_SECRET`, `PIPELINE_SHARED_SECRET` | `openssl rand -hex 32` |
| Mercado Pago (Bricks) | `PAYMENT_PROVIDER=mercadopago`, `MP_PUBLIC_KEY`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` | painel do MP; webhook em `${APP_URL}/api/webhooks/payment` (evento Pagamentos) |
| Banco | `DATABASE_URL` | Supabase → connection string do pooler (porta 6543). O schema é criado sozinho |
| Storage | `STORAGE_DRIVER=r2`, `R2_*` | Cloudflare R2 |
| GPU | `PIPELINE_DRIVER=modal`, `MODAL_SUBMIT_URL` | `pipeline/README.md` |
| E-mail | `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` | Resend |
| Alertas (opcional) | `DISCORD_WEBHOOK_URL` ou `TELEGRAM_*` | |

A aplicação **se recusa a subir** em produção com pagamento ou GPU simulados, com `AUTH_MODE=dev` ou com segredos de desenvolvimento.

## Segurança (resumo)

- Login só pelo SSO `admin.perturbados.com.br` (cookie `perturbados_session` validado via JWKS RS256, `iss` e `aud`). Cada usuário só vê os próprios pedidos.
- **Admin gera sem pagar**: decidido só no servidor, com JWT `role=admin` **e** confirmação em tempo real no `/introspect`, teto diário, registro de quem liberou e alerta a cada uso.
- Valor cobrado sempre vem do banco. Webhook com assinatura conferida e status confirmado na API do MP. O mesmo pagamento nunca dispara duas GPUs, e pagamento duplicado é estornado.
- Callbacks do pipeline com HMAC. O pipeline não tem credenciais de storage, só URLs pré-assinadas.
- Checagem de `Origin` (CSRF) nas rotas que mudam estado, tipo real da imagem conferido pelos bytes, limite de upload e anti-spam de pedidos.
- LGPD: fotos originais apagadas em 7 dias (pedidos não pagos em 24h).

## Testes

```bash
cd web && npm run typecheck && npm run lint && npm test
cd pipeline && python tests/test_contrato.py     # precisa de `pip install -r requirements.txt`
```

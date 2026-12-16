> **Obsoleto (dez/2026):** o app não usa mais o pipeline do Modal (SDXL + Blender). As imagens agora são geradas pela API da OpenAI dentro do próprio app (`web/src/lib/generator.ts` e `web/src/lib/pipeline.ts`). Este documento fica só como histórico.

# Contrato: Aplicação (Next.js) ⇄ Pipeline de IA (Modal)

Este documento é a fonte da verdade da integração entre `web/` (Next.js, front + API no mesmo processo)
e `pipeline/` (Modal + Blender). Qualquer mudança aqui precisa ser refletida nos dois lados.

## Princípios
- O pipeline **não tem credenciais de storage**: a aplicação gera URLs pré-assinadas de `PUT` para cada
  arquivo de saída e uma URL pré-assinada de `GET` para a foto de entrada.
- Toda chamada entre os lados é autenticada com o segredo compartilhado `PIPELINE_SHARED_SECRET`.
- O pipeline é idempotente por `(order_id, attempt)`: reenviar o mesmo job sobrescreve os mesmos arquivos.

## Estilos e poses
- `styles`: subconjunto de `["ps1", "ps2", "xbox360"]`.
- `poses`: subconjunto ordenado de
  `["battle", "victory", "game_cover", "menu_portrait", "idle", "sitting", "running", "waving"]`.
  - Pacote básico: 1 estilo + `["battle", "victory", "game_cover", "menu_portrait"]`.
  - Pacote completo: 3 estilos + as 8 poses.

## 1. Disparo do job (Aplicação → Modal)

`POST {MODAL_SUBMIT_URL}`

Headers:
```
Authorization: Bearer {PIPELINE_SHARED_SECRET}
Content-Type: application/json
```

Corpo:
```json
{
  "order_id": "6f1c…",
  "attempt": 1,
  "input_image_url": "https://…/inputs/6f1c…/original.jpg?assinatura (GET, válida por 2h)",
  "styles": ["ps1"],
  "poses": ["battle", "victory", "game_cover", "menu_portrait"],
  "callback_url": "https://app.exemplo.com/api/webhooks/pipeline",
  "uploads": {
    "ps1": {
      "glb": "https://…/outputs/6f1c…/a1/ps1/model.glb?assinatura (PUT, 2h)",
      "poses": {
        "battle": "https://…/outputs/6f1c…/a1/ps1/poses/battle.png?assinatura (PUT, 2h)",
        "victory": "…"
      }
    }
  }
}
```

Os `PUT` devem enviar `Content-Type: model/gltf-binary` para `.glb` e `image/png` para `.png`.

Resposta (`200`):
```json
{ "call_id": "fc-01J…" }
```
`401` se o token for inválido; `422` se o corpo for inválido.

## 2. Callbacks (Modal → Aplicação)

`POST {callback_url}`

Headers:
```
Content-Type: application/json
X-Signature: sha256=<hex(HMAC_SHA256(PIPELINE_SHARED_SECRET, corpo_bruto))>
```

Todo evento carrega `order_id`, `attempt` e `event`. Callbacks de um `attempt` diferente do atual do pedido
são ignorados pela aplicação.

### `progress`
```json
{ "order_id": "…", "attempt": 1, "event": "progress",
  "stage": "moderation | standardize | mesh | rig | stylize | render | upload",
  "style": "ps1",            // opcional, nas etapas por estilo
  "progress": 0.42,          // 0..1, monotônico
  "message": "Aplicando estilo PS1" }
```

### `completed`
Enviado só depois de todos os `PUT` terem retornado 2xx.
```json
{ "order_id": "…", "attempt": 1, "event": "completed",
  "outputs": {
    "ps1": { "glb": true, "poses": ["battle", "victory", "game_cover", "menu_portrait"] }
  },
  "timings": { "standardize": 31.2, "mesh": 48.0, "rig": 6.1, "blender": 22.4 } }
```

### `failed`
```json
{ "order_id": "…", "attempt": 1, "event": "failed",
  "reason": "moderation | invalid_input | internal",
  "error": "texto técnico curto" }
```
`moderation` = imagem reprovada no filtro NSFW (sem retry). `internal` = falhou após os retries do Modal.

A aplicação responde `200` a callbacks válidos (inclusive repetidos) e `401` a assinaturas inválidas.
O pipeline deve tentar o callback até 3 vezes com backoff em caso de erro de rede ou 5xx.

## Chaves no storage
```
inputs/{order_id}/original.{jpg|png|webp}
outputs/{order_id}/a{attempt}/{style}/model.glb
outputs/{order_id}/a{attempt}/{style}/poses/{pose}.png
```

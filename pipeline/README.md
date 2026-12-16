> **Obsoleto (dez/2026):** o app não usa mais o pipeline do Modal (SDXL + Blender). As imagens agora são geradas pela API da OpenAI dentro do próprio app (`web/src/lib/generator.ts` e `web/src/lib/pipeline.ts`). Este documento fica só como histórico.

# Pipeline de IA (Modal + Blender)

Transforma uma foto em personagem 3D retrô (PS1 / PS2 / Xbox 360), com `.glb` e PNGs de poses.
A integração com a aplicação segue **[docs/contrato-pipeline.md](../docs/contrato-pipeline.md)**.

```
submit (POST, Bearer) ──► run_pipeline (CPU, 15 min)
                            1. moderation   Moderator           CPU    NSFW (Falconsai/nsfw_image_detection)
                            2. standardize  StandardizerSDXL    L4     foto → personagem em A-Pose, fundo branco
                            3. mesh         MeshGenerator       L40S   Hunyuan3D-2 (forma + textura) → .glb
                            4. rig/stylize/render               T4     Blender headless, 1 container por estilo
                            5. upload       PUT pré-assinado → callback "completed"
```

| Arquivo | O que é |
| :--- | :--- |
| `modal_app.py` | App Modal `retro-avatar`: imagens, estágios, orquestrador, endpoint `submit`, `download_weights`, teste via `modal run`. |
| `blender/processar.py` | Estágio Blender: normaliza, ajusta o esqueleto, decima, estiliza, rigging, exporta `.glb`, renderiza as poses. |
| `blender/poses.json` | As 8 poses do contrato, definidas como rotações de ossos (não precisa de `.bvh`/`.fbx`). |
| `blender/make_test_mesh.py` | Gera um humanoide de teste parecido com a saída do Hunyuan3D-2. |
| `local_test.py` | Roda o estágio Blender localmente (sem GPU, sem Modal). |
| `tests/test_contrato.py` | Testes do contrato: validação do job, `submit` 401/422/200, HMAC, retries, PUT, orquestrador. |

## Testar localmente (sem GPU)

```bash
pip install -r pipeline/requirements.txt
python pipeline/tests/test_contrato.py                       # contrato e orquestrador (estágios de IA simulados)

# Blender 4.2 LTS: https://download.blender.org/release/Blender4.2/
python pipeline/local_test.py --blender /caminho/blender      # 3 estilos × 8 poses na malha de teste
python pipeline/local_test.py --blender blender --input malha.glb --styles ps1 --poses battle,idle --scale 1
```

## Deploy no Modal

1. **Conta e token**: `pip install modal && modal token new`.
2. **Secret** com o segredo compartilhado com a aplicação (o mesmo `PIPELINE_SHARED_SECRET` do `.env` do `web/`) e o token do Hugging Face:
   ```bash
   modal secret create retro-avatar-secrets \
     PIPELINE_SHARED_SECRET="$(openssl rand -hex 32)" \
     HF_TOKEN=hf_xxx
   ```
   O `HF_TOKEN` precisa de acesso aos repositórios usados (no Hugging Face, aceite os termos de `tencent/Hunyuan3D-2`).
3. **Pesos no Volume** `retro-avatar-weights` (uma vez, cerca de 30 GB):
   ```bash
   modal run pipeline/modal_app.py::download_weights                          # SDXL + Hunyuan3D-2
   modal run pipeline/modal_app.py::download_weights --backend flux_schnell   # alternativa FLUX
   ```
4. **Teste ponta a ponta** com uma foto, sem a aplicação (Fase 1 do roadmap):
   ```bash
   modal run pipeline/modal_app.py --image foto.jpg --style ps1,ps2,xbox360 --poses battle,victory,game_cover,menu_portrait
   # saídas em ./saida/<foto>/<estilo>/
   ```
5. **Publicar**: `modal deploy pipeline/modal_app.py`. O comando mostra a URL do endpoint `submit`,
   algo como `https://<workspace>--retro-avatar-submit.modal.run`. **Essa URL vai em `MODAL_SUBMIT_URL`** no `.env` da aplicação.

Variáveis opcionais (definidas no ambiente do deploy):
- `STANDARDIZE_BACKEND=sdxl|flux_schnell` (padrão `sdxl`).
- `BLENDER_ENGINE=cycles|eevee` (padrão `cycles`, na GPU via CUDA/OptiX).

## Proteção de custos
Toda função tem `timeout`, `max_containers` e `scaledown_window`. Os estágios de GPU têm `retries=2` com backoff.
O orquestrador nunca lança exceção: uma falha definitiva vira o callback `failed` (`moderation`, `invalid_input` ou `internal`).
O orquestrador tem timeout de 15 min. **Se o Modal matar o container (timeout ou queda), nenhum callback é enviado.**
Por isso a aplicação deve marcar como `failed` os pedidos que ficarem em `processing` por mais de ~20 min.

## Decisões e diferenças em relação ao plano
- **Padronização em A-Pose**: o padrão é **SDXL + ControlNet OpenPose + IP-Adapter Plus**, e não Flux + PuLID.
  O PuLID-FLUX, o Redux e os IP-Adapters de FLUX dependem do **FLUX.1-dev**, cuja licença não permite uso comercial
  sem contrato com a Black Forest Labs. O ControlNet com um esqueleto em A-Pose fixo *garante* a pose, que é o pré-requisito
  do rigging. O FLUX.1-schnell (Apache-2.0) ficou como alternativa via `STANDARDIZE_BACKEND=flux_schnell`, mas sem
  condicionamento de pose. A identidade do rosto com o IP-Adapter Plus é aproximada (roupa, cores e cabelo ficam fiéis).
  Para rosto mais fiel com licença comercial, o próximo passo seria o IP-Adapter FaceID / InstantID sobre SDXL.
- **Malha**: Hunyuan3D-2 (`hy3dgen`, forma + textura). Alternativa: **TRELLIS** (`microsoft/TRELLIS-image-large`, MIT),
  que entraria como outra classe com o mesmo `run(image_png, seed) -> glb`.
- **Rigging**: sem assets externos. Um esqueleto humanoide (nomes no padrão Mixamo: `Hips`, `Spine`…`LeftHand`, `LeftUpLeg`…)
  é ajustado às proporções da malha (pescoço, virilha, ombros e direção real dos braços) e ligado com *heat weighting*,
  com fallback automático para pesos por proximidade. Se mesmo assim falhar, o estágio renderiza o modelo sem pose e
  registra `rig: failed` no report (não derruba o pedido). Melhoria futura: **UniRig**.
- **Render**: Cycles na GPU (T4). O EEVEE é mais rápido, mas precisa de OpenGL/EGL, que nem sempre existe em
  container headless. Ele fica disponível com `BLENDER_ENGINE=eevee` depois de validado no Modal.
- **Estilos** (tabela do plano): PS1 com 600 tris, textura 128 px em cor de 15 bits, filtro nearest, flat shading, render em
  1/4 da resolução ampliado com nearest, dithering ordenado e sem anti-aliasing. PS2 com 2.800 tris, 512 px, linear,
  shading suave e render em 1/2 com upscale linear. Xbox 360 com 10.000 tris, 1024 px e bake de normal map da malha original.

## Licenças a revisar antes do lançamento
- **Hunyuan3D-2**: *Tencent Hunyuan 3D 2.0 Community License*. **Não vale na União Europeia, no Reino Unido nem na Coreia do Sul**,
  e acima de 1 milhão de usuários ativos por mês exige licença da Tencent. TRELLIS (MIT) é a alternativa sem essas restrições.
- **SDXL**: CreativeML Open RAIL++-M (uso comercial permitido, com restrições de uso). **ControlNet OpenPose (xinsir)** e
  **IP-Adapter (h94)**: Apache-2.0. **FLUX.1-schnell**: Apache-2.0. **FLUX.1-dev**: não comercial.
- **Blender**: GPL (só executamos o binário; os scripts não precisam ser publicados por isso).

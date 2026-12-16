"""
modal_app.py: pipeline de IA do Gerador de Personagens 3D Retrô (app Modal "retro-avatar").

Contrato com a aplicação: docs/contrato-pipeline.md (fonte da verdade).

Fluxo de um job:
    submit (web endpoint) -> run_pipeline (orquestrador, CPU)
        1. moderation   Moderator.check            (CPU)   filtro NSFW (reprova sem retry)
        2. standardize  Standardizer*.run          (L4)    foto -> personagem de corpo inteiro em A-Pose, fundo branco
        3. mesh         MeshGenerator.run          (L40S)  imagem -> malha texturizada (.glb) com Hunyuan3D-2
        4. rig/stylize/render  stylize_and_render  (T4)    Blender headless (pipeline/blender/processar.py), 1 container por estilo
        5. upload       PUT nas URLs pré-assinadas e callback "completed"

Comandos:
    modal run modal_app.py::download_weights           # popula o Volume (uma vez)
    modal run modal_app.py --image foto.jpg --style ps1 # teste ponta a ponta sem callbacks (salva em ./saida)
    modal deploy modal_app.py                           # publica; a URL de `submit` vai em MODAL_SUBMIT_URL
"""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import os
import re
import subprocess
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable, Literal

import modal
from fastapi import Header, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator

APP_NAME = "retro-avatar"
app = modal.App(APP_NAME)

weights_volume = modal.Volume.from_name("retro-avatar-weights", create_if_missing=True)
# Secret com PIPELINE_SHARED_SECRET (obrigatório) e HF_TOKEN (para baixar pesos).
secrets = modal.Secret.from_name("retro-avatar-secrets")
WEIGHTS = Path("/weights")
VOLUMES = {str(WEIGHTS): weights_volume}

# "sdxl" (padrão): SDXL + ControlNet OpenPose (A-Pose garantida) + IP-Adapter (aparência), licenças comerciais.
# "flux_schnell": FLUX.1-schnell img2img (Apache-2.0), sem condicionamento de pose: A-Pose menos confiável.
STANDARDIZE_BACKEND = os.environ.get("STANDARDIZE_BACKEND", "sdxl")
# Render do Blender: "cycles" na GPU (CUDA/OptiX) é o caminho confiável em container sem display.
BLENDER_ENGINE = os.environ.get("BLENDER_ENGINE", "cycles")
# template (padrão): personagem low-poly montado no Blender a partir da leitura da foto.
# generative: SDXL + Hunyuan3D-2 (malha gerada por IA); ficou como alternativa experimental.
PIPELINE_MODE = os.environ.get("PIPELINE_MODE", "template")
NSFW_THRESHOLD = 0.70
MAX_INPUT_BYTES = 20 * 1024 * 1024

STYLES = ("ps1", "ps2", "xbox360")
POSES = ("battle", "victory", "game_cover", "menu_portrait", "idle", "sitting", "running", "waving")
STYLE_LABELS = {"ps1": "PS1", "ps2": "PS2", "xbox360": "Xbox 360"}

GPU_RETRIES = modal.Retries(max_retries=2, initial_delay=5.0, backoff_coefficient=2.0)

# --------------------------------------------------------------------------------------
# Imagens (este módulo é importado em todos os containers: todas precisam de fastapi e pydantic)
# --------------------------------------------------------------------------------------

base_image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]==0.115.6",
    "pydantic==2.10.4",
    "requests==2.32.3",
    "pillow==11.0.0",
)

moderation_image = base_image.pip_install(
    "torch==2.5.1", index_url="https://download.pytorch.org/whl/cpu"
).pip_install("transformers==4.47.1")

diffusion_image = (
    base_image.pip_install(
        "torch==2.5.1",
        "diffusers==0.32.1",
        "transformers==4.47.1",
        "accelerate==1.2.1",
        "safetensors==0.4.5",
        "huggingface_hub[hf_transfer]==0.27.0",
        "sentencepiece==0.2.0",
        "protobuf==5.29.2",
    )
    .env({"HF_HUB_ENABLE_HF_TRANSFER": "1"})
)

# Leitura da foto (modo template): Qwen2-VL + detector de rosto do OpenCV (Haar; o OpenCV 5 o removeu).
analyzer_image = diffusion_image.pip_install("opencv-python-headless==4.10.0.84", "numpy<2.2")

# Hunyuan3D-2 compila extensões CUDA (rasterizador e renderizador diferenciável) na imagem.
# Fixe HUNYUAN_REF num commit testado antes de ir para produção.
HUNYUAN_REF = "main"
hunyuan_image = (
    modal.Image.from_registry("nvidia/cuda:12.4.1-devel-ubuntu22.04", add_python="3.11")
    # clang: o Python do add_python (python-build-standalone) linka extensões com clang++
    # libopengl0: plugins do pymeshlab (limpeza da malha) carregam libOpenGL.so.0
    .apt_install("git", "build-essential", "clang", "ninja-build", "libgl1", "libopengl0", "libglib2.0-0", "libsm6", "libxrender1")
    .env(
        {
            "TORCH_CUDA_ARCH_LIST": "8.0;8.6;8.9",  # A100, A10G, L4/L40S
            "HY3DGEN_MODELS": "/weights/hy3dgen",
            "U2NET_HOME": "/weights/u2net",
        }
    )
    # torch >= 2.6: o transformers atual (puxado pelo requirements do Hunyuan) desliga o PyTorch abaixo disso
    .pip_install("torch==2.6.0", "torchvision==0.21.0", index_url="https://download.pytorch.org/whl/cu124")
    .run_commands(
        f"git clone https://github.com/Tencent/Hunyuan3D-2.git /opt/Hunyuan3D-2 && cd /opt/Hunyuan3D-2 && git checkout {HUNYUAN_REF}",
        # O requirements do Hunyuan não fixa versões: o transformers 5 renomeia as camadas do DINOv2 e os pesos
        # não carregam. Fixamos versões da época do lançamento e tiramos o que é só da demo (gradio, uvicorn).
        "cd /opt/Hunyuan3D-2 && grep -vE '^(gradio|uvicorn)' requirements.txt > /tmp/req.txt"
        " && pip install -r /tmp/req.txt 'transformers==4.49.0' 'diffusers==0.32.2' 'huggingface_hub==0.29.3'"
        " 'accelerate==1.4.0' 'numpy<2.3' && pip install -e . --no-deps",
        "cd /opt/Hunyuan3D-2/hy3dgen/texgen/custom_rasterizer && python setup.py install",
        "cd /opt/Hunyuan3D-2/hy3dgen/texgen/differentiable_renderer && python setup.py install",
    )
    .pip_install("requests", "pillow", "fastapi", "pydantic>=2")  # sem pin: não brigar com o requirements do Hunyuan
)

BLENDER_VERSION = "4.2.9"  # LTS
blender_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(
        "wget", "xz-utils", "libx11-6", "libxi6", "libxxf86vm1", "libxfixes3", "libxrender1",
        "libxkbcommon0", "libsm6", "libice6", "libgl1", "libegl1", "libglu1-mesa",
    )
    .run_commands(
        f"wget -q https://download.blender.org/release/Blender4.2/blender-{BLENDER_VERSION}-linux-x64.tar.xz -O /tmp/blender.tar.xz",
        "mkdir -p /opt/blender && tar -xf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 && rm /tmp/blender.tar.xz",
    )
    .pip_install("fastapi[standard]==0.115.6", "pydantic==2.10.4", "requests==2.32.3", "pillow==11.0.0")
    .add_local_dir(Path(__file__).parent / "blender", "/root/blender_scripts")
)
BLENDER_BIN = "/opt/blender/blender"
BLENDER_SCRIPT = "/root/blender_scripts/processar.py"
MONTAR_SCRIPT = "/root/blender_scripts/montar.py"

# --------------------------------------------------------------------------------------
# Contrato: corpo do job
# --------------------------------------------------------------------------------------

Style = Literal["ps1", "ps2", "xbox360"]
Pose = Literal["battle", "victory", "game_cover", "menu_portrait", "idle", "sitting", "running", "waving"]


def _http_url(v: str) -> str:
    # URLs pré-assinadas são repassadas byte a byte (normalizar a query quebraria a assinatura).
    if not isinstance(v, str) or not v.startswith(("https://", "http://")) or len(v) > 4096:
        raise ValueError("URL http(s) inválida")
    return v


class StyleUploads(BaseModel):
    glb: str
    poses: dict[Pose, str]

    @field_validator("glb")
    @classmethod
    def _v_glb(cls, v: str) -> str:
        return _http_url(v)

    @field_validator("poses")
    @classmethod
    def _v_poses(cls, v: dict[str, str]) -> dict[str, str]:
        return {k: _http_url(u) for k, u in v.items()}


class Job(BaseModel):
    order_id: str = Field(min_length=1, max_length=128)
    attempt: int = Field(ge=1, le=100)
    input_image_url: str
    styles: list[Style] = Field(min_length=1, max_length=3)
    poses: list[Pose] = Field(min_length=1, max_length=8)
    callback_url: str
    uploads: dict[Style, StyleUploads]

    @field_validator("input_image_url", "callback_url")
    @classmethod
    def _v_urls(cls, v: str) -> str:
        return _http_url(v)

    @model_validator(mode="after")
    def _consistent(self) -> "Job":
        if len(set(self.styles)) != len(self.styles):
            raise ValueError("styles com itens repetidos")
        if len(set(self.poses)) != len(self.poses):
            raise ValueError("poses com itens repetidos")
        if set(self.uploads) != set(self.styles):
            raise ValueError("uploads deve ter exatamente uma entrada por estilo")
        for style, up in self.uploads.items():
            if set(up.poses) != set(self.poses):
                raise ValueError(f"uploads.{style}.poses deve ter uma URL para cada pose")
        return self


# --------------------------------------------------------------------------------------
# Callbacks e uploads
# --------------------------------------------------------------------------------------


class PipelineFailure(Exception):
    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason
        self.message = message


def sign(body: bytes, secret: str) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def post_callback(url: str, payload: dict, secret: str, tries: int = 3) -> bool:
    import requests

    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
    headers = {"Content-Type": "application/json", "X-Signature": sign(body, secret)}
    for i in range(tries):
        try:
            r = requests.post(url, data=body, headers=headers, timeout=15)
            if r.status_code < 300:
                return True
            print(f"[callback] {payload.get('event')} -> HTTP {r.status_code}: {r.text[:200]}")
            if r.status_code < 500 and r.status_code != 429:
                return False  # 4xx não melhora com retry
        except requests.RequestException as e:
            print(f"[callback] {payload.get('event')} erro de rede: {e}")
        if i < tries - 1:
            time.sleep(2 ** i)
    return False


class Reporter:
    """Envia eventos do contrato para a aplicação, com progresso monotônico."""

    def __init__(self, job: dict, secret: str):
        self.job = job
        self.secret = secret
        self.last = 0.0

    def _send(self, payload: dict) -> bool:
        base = {"order_id": self.job["order_id"], "attempt": self.job["attempt"]}
        return post_callback(self.job["callback_url"], {**base, **payload}, self.secret)

    def progress(self, stage: str, progress: float, message: str, style: str | None = None) -> None:
        self.last = max(self.last, min(progress, 0.99))
        payload = {"event": "progress", "stage": stage, "progress": round(self.last, 3), "message": message}
        if style:
            payload["style"] = style
        self._send(payload)

    def completed(self, outputs: dict, timings: dict) -> bool:
        return self._send({"event": "completed", "outputs": outputs, "timings": timings})

    def failed(self, reason: str, error: str) -> bool:
        return self._send({"event": "failed", "reason": reason, "error": error[:500]})


def put_file(url: str, data: bytes, content_type: str, tries: int = 3) -> None:
    import requests

    last = None
    for i in range(tries):
        try:
            r = requests.put(url, data=data, headers={"Content-Type": content_type}, timeout=120)
            if r.status_code < 300:
                return
            last = f"HTTP {r.status_code}: {r.text[:200]}"
            if r.status_code < 500 and r.status_code not in (408, 429):
                break
        except requests.RequestException as e:
            last = str(e)
        time.sleep(2 ** i)
    raise RuntimeError(f"upload falhou ({content_type}): {last}")


def download_input(url: str) -> bytes:
    """Baixa e valida a foto; devolve PNG RGB com no máximo 2048 px no maior lado."""
    import requests
    from PIL import Image, UnidentifiedImageError

    try:
        with requests.get(url, stream=True, timeout=60) as r:
            if r.status_code != 200:
                raise PipelineFailure("invalid_input", f"download da imagem retornou HTTP {r.status_code}")
            buf = io.BytesIO()
            for chunk in r.iter_content(1 << 16):
                buf.write(chunk)
                if buf.tell() > MAX_INPUT_BYTES:
                    raise PipelineFailure("invalid_input", "imagem maior que 20 MB")
    except requests.RequestException as e:
        raise PipelineFailure("invalid_input", f"falha ao baixar a imagem: {e}") from e

    try:
        img = Image.open(io.BytesIO(buf.getvalue()))
        img.load()
    except (UnidentifiedImageError, OSError) as e:
        raise PipelineFailure("invalid_input", f"arquivo não é uma imagem válida: {e}") from e
    if min(img.size) < 256:
        raise PipelineFailure("invalid_input", f"imagem muito pequena ({img.size[0]}x{img.size[1]})")
    img = img.convert("RGB")
    img.thumbnail((2048, 2048))
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


def job_seed(order_id: str, attempt: int) -> int:
    return int(hashlib.sha256(f"{order_id}:{attempt}".encode()).hexdigest()[:8], 16)


# --------------------------------------------------------------------------------------
# Estágio 1: moderação
# --------------------------------------------------------------------------------------


@app.cls(
    image=moderation_image,
    cpu=2.0,
    memory=4096,
    volumes=VOLUMES,
    timeout=120,
    retries=GPU_RETRIES,
    max_containers=3,
    scaledown_window=120,
    enable_memory_snapshot=True,
)
class Moderator:
    @modal.enter(snap=True)
    def load(self):
        from transformers import pipeline

        self.clf = pipeline("image-classification", model=str(WEIGHTS / "nsfw"), device=-1)

    @modal.method()
    def check(self, image_png: bytes) -> dict:
        from PIL import Image

        img = Image.open(io.BytesIO(image_png)).convert("RGB")
        scores = {r["label"].lower(): float(r["score"]) for r in self.clf(img)}
        return {"flagged": scores.get("nsfw", 0.0) >= NSFW_THRESHOLD, "scores": scores}


# --------------------------------------------------------------------------------------
# Estágio 2: padronização 2D em A-Pose
# --------------------------------------------------------------------------------------

# O CLIP do SDXL lê só 77 tokens por prompt. Por isso a descrição da pessoa vai no `prompt` (CLIP-L) e a
# pose/enquadramento no `prompt_2` (OpenCLIP-G); a A-Pose em si é garantida pelo ControlNet.
POSE_PROMPT = (
    "full body 3D video game character standing in A-pose, arms straight away from the body, legs slightly "
    "apart, front view, whole body visible from head to feet, fully clothed, plain white background, "
    "soft even studio lighting"
)
CLOTHED_PROMPT = "fully clothed, wearing pants or skirt and shoes"
STYLE_PROMPTS = {
    None: "stylized 3D game character render, clean readable shapes and colors",
    "ps1": "low-poly PlayStation 1 era 3D game character, chunky simple shapes, flat bold colors",
    "ps2": "PlayStation 2 era 3D game character, clean smooth textures",
    "xbox360": "Xbox 360 era 3D game character, detailed realistic textures and materials",
}
NEGATIVE_PROMPT = (
    "nude, naked, bare legs, underwear, swimsuit, bikini, lingerie, topless, cropped, cut off feet, cut off head, "
    "multiple people, extra limbs, extra fingers, crossed arms, hands in pockets, holding objects, bag, side view, "
    "back view, dark background, cast shadow, scenery, text, watermark, nsfw"
)
CANVAS = (768, 1024)


def standardize_prompt(style: str | None, description: str = "") -> str:
    """Prompt único (FLUX, que usa T5 e aceita texto longo)."""
    parts = [description, POSE_PROMPT, CLOTHED_PROMPT, STYLE_PROMPTS.get(style, STYLE_PROMPTS[None])]
    return ", ".join(p for p in parts if p)


def sdxl_prompts(style: str | None, description: str) -> tuple[str, str]:
    """(prompt, prompt_2): pessoa + roupa + estilo no CLIP-L; pose + enquadramento no OpenCLIP-G."""
    look = ", ".join(p for p in [description, CLOTHED_PROMPT, STYLE_PROMPTS.get(style, STYLE_PROMPTS[None])] if p)
    return look, POSE_PROMPT


# Descrição automática da foto (Qwen2-VL-2B-Instruct, Apache-2.0): a roupa vira texto no prompt.
DESCRIBE_QUESTION = (
    "Describe the main person in this photo for a 3D character artist, as one short comma-separated list in "
    "English, at most 30 words: gender presentation, hair, headwear, top, bottoms, shoes, accessories, main "
    "colors. If the bottoms or shoes are not visible, invent plain ones that match the outfit. Do not mention "
    "the background, other people, the pose or the expression."
)
_BLOCKED_WORDS = re.compile(r"\b(nude|naked|topless|underwear|lingerie|bikini|nsfw|sexy)\b", re.I)


def clean_description(text: str, max_words: int = 30) -> str:
    """Normaliza a saída do VLM: uma linha, sem palavras que puxem nudez, no máximo `max_words` palavras."""
    text = re.sub(r"[^A-Za-z0-9,.'\- ]+", " ", text.replace("\n", ", "))
    text = _BLOCKED_WORDS.sub("", text)
    words = text.split()[:max_words]
    return re.sub(r"\s*,\s*(,\s*)*", ", ", " ".join(words)).strip(" ,.")


# --------------------------------------------------------------------------------------
# Modo "template": a IA só lê a foto; o personagem é montado no Blender (blender/montar.py)
# --------------------------------------------------------------------------------------

# Paleta (sRGB 0..1) com cores vivas no espírito dos jogos da época.
PALETTE = {
    "black": (0.09, 0.09, 0.11), "white": (0.92, 0.92, 0.90), "gray": (0.50, 0.50, 0.53),
    "dark gray": (0.27, 0.27, 0.30),
    "red": (0.80, 0.13, 0.12), "dark red": (0.46, 0.07, 0.09), "pink": (0.95, 0.56, 0.70),
    "orange": (0.95, 0.50, 0.13), "yellow": (0.95, 0.84, 0.22), "beige": (0.85, 0.75, 0.58),
    "brown": (0.40, 0.25, 0.14), "dark brown": (0.22, 0.13, 0.08), "green": (0.22, 0.62, 0.26),
    "dark green": (0.11, 0.32, 0.16), "blue": (0.16, 0.36, 0.85), "navy": (0.09, 0.13, 0.36),
    "light blue": (0.52, 0.75, 0.95), "purple": (0.50, 0.22, 0.66), "blonde": (0.90, 0.77, 0.45),
}
SPEC_CHOICES = {
    "body": ("female", "male"),
    "hair_style": ("short", "buzz", "bob", "long", "ponytail", "curly", "bald"),
    "headwear": ("none", "beanie", "cap", "headband", "hat"),
    "top": ("tshirt", "longsleeve", "jacket", "tanktop", "dress"),
    "bottom": ("pants", "shorts", "skirt"),
}
SPEC_DEFAULTS = {
    "body": "male", "hair_style": "short", "bangs": False, "hair_color": "dark brown", "headwear": "none",
    "headwear_color": "black", "top": "tshirt", "top_color": "white", "bottom": "pants", "bottom_color": "blue",
    "shoes_color": "black", "glasses": False,
}
_COLOR_LIST = ", ".join(PALETTE)
SPEC_QUESTION = (
    "Look at the main person in the photo and fill this JSON to build a low-poly video game character of them. "
    "Use only the listed values.\n"
    '{"body": "female|male", "hair_style": "short|buzz|bob|long|ponytail|curly|bald", "bangs": true|false, '
    '"hair_color": COLOR, "headwear": "none|beanie|cap|headband|hat", "headwear_color": COLOR, '
    '"top": "tshirt|longsleeve|jacket|tanktop|dress", "top_color": COLOR, "bottom": "pants|shorts|skirt", '
    '"bottom_color": COLOR, "shoes_color": COLOR, "glasses": true|false}\n'
    f"COLOR is one of: {_COLOR_LIST}.\n"
    "A knitted hat is a beanie. If the bottom or the shoes are not visible, guess plain ones that match the "
    "outfit. Answer with the JSON only."
)


def _pick(value, choices, default):
    v = str(value or "").strip().lower().replace("-", "").replace("_", "").replace(" ", "")
    for c in choices:
        if v == c.replace(" ", ""):
            return c
    for c in choices:  # aceita "t-shirt", "long sleeve shirt", "knit beanie"...
        if c.replace(" ", "") in v:
            return c
    return default


def _color(value, default):
    v = str(value or "").strip().lower()
    if v in PALETTE:
        return v
    for name in sorted(PALETTE, key=len, reverse=True):  # "dark red" antes de "red"
        if name in v:
            return name
    return default


def parse_spec(text: str) -> dict:
    """Resposta do VLM -> ficha validada (valores fora da lista viram o padrão). Nunca levanta exceção."""
    raw: dict = {}
    m = re.search(r"\{.*\}", text or "", re.S)
    if m:
        try:
            raw = json.loads(m.group(0))
        except ValueError:
            raw = {}
    if not raw:  # JSON quebrado: pega "chave": valor um a um
        for k, v in re.findall(r'"(\w+)"\s*:\s*"?([^",}\n]+)"?', text or ""):
            raw[k] = v
    d = SPEC_DEFAULTS
    out = {k: _pick(raw.get(k), SPEC_CHOICES[k], d[k]) for k in SPEC_CHOICES}
    for k in ("hair_color", "headwear_color", "top_color", "bottom_color", "shoes_color"):
        out[k] = _color(raw.get(k), d[k])
    for k in ("bangs", "glasses"):
        out[k] = str(raw.get(k, d[k])).strip().lower() in ("true", "yes", "1")
    return out


# Uma pergunta curta por item: o VLM pequeno erra bem menos do que preenchendo um JSON inteiro.
_HAIR_COLORS = "black, dark brown, brown, blonde, red, gray, white, pink, blue, purple, green"
QUESTIONS = {
    "body": "Is the main person in the photo a woman or a man? Answer with one word: woman or man.",
    "hair_style": "What is the main person's hairstyle? Answer with one of: short, buzz, bob, long, ponytail, "
                  "curly, bald.",
    "hair_color": f"What color is the main person's hair? Answer with one of: {_HAIR_COLORS}.",
    "bangs": "Does the main person have bangs (a fringe of hair over the forehead)? Answer yes or no.",
    "headwear": "What is the main person wearing on the head? Answer with one of: nothing, beanie, cap, "
                "headband, hat. A knitted hat is a beanie.",
    "headwear_color": f"What color is the main person's hat or headwear? Answer with one of: {_COLOR_LIST}.",
    "top": "What is the main person wearing on the upper body? Answer with one of: tshirt, longsleeve, jacket, "
           "tanktop, dress.",
    "top_color": f"What is the main color of the main person's shirt or top? Answer with one of: {_COLOR_LIST}.",
    "bottom": "What is the main person wearing on the legs? Answer with one of: pants, shorts, skirt. "
              "If the legs are not visible, guess what matches the outfit.",
    "bottom_color": "What color are the main person's pants, shorts or skirt? If not visible, guess a color that "
                    f"matches the outfit. Answer with one of: {_COLOR_LIST}.",
    "shoes_color": "What color are the main person's shoes? If not visible, guess a color that matches the "
                   f"outfit. Answer with one of: {_COLOR_LIST}.",
    "glasses": "Is the main person wearing glasses? Answer yes or no.",
}


def parse_answers(answers: dict) -> dict:
    """Respostas curtas (uma por item) -> ficha validada. Nunca levanta exceção."""
    d = SPEC_DEFAULTS
    a = {k: str(v or "").strip().lower() for k, v in answers.items()}
    body = a.get("body", "")
    out = {"body": "female" if ("woman" in body or "female" in body or "girl" in body)
           else ("male" if ("man" in body or "male" in body or "boy" in body) else d["body"])}
    head = a.get("headwear", "")
    out["headwear"] = "none" if any(w in head for w in ("nothing", "none", "no ")) or head in ("no", "") else \
        _pick(head, SPEC_CHOICES["headwear"], d["headwear"])
    for k in ("hair_style", "top", "bottom"):
        out[k] = _pick(a.get(k), SPEC_CHOICES[k], d[k])
    for k in ("hair_color", "headwear_color", "top_color", "bottom_color", "shoes_color"):
        out[k] = _color(a.get(k), d[k])
    for k in ("bangs", "glasses"):
        out[k] = a.get(k, "").startswith("yes")
    return out


def nearest_palette(rgb) -> str:
    """Cor medida na foto (sRGB 0..1) -> nome da cor mais próxima da paleta (com peso maior no brilho)."""
    r, g, b = rgb
    best, name = 1e9, "gray"
    for n, (pr, pg, pb) in PALETTE.items():
        if n == "blonde":
            continue
        dl = (0.3 * (r - pr) + 0.59 * (g - pg) + 0.11 * (b - pb)) * 2.0
        dist = dl * dl + (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2
        if dist < best:
            best, name = dist, n
    return name


def build_spec(fields: dict, skin: tuple | None) -> dict:
    """Ficha do VLM + cor de pele medida no rosto -> spec do montar.py (cores em sRGB)."""
    c = lambda name: list(PALETTE[name])  # noqa: E731
    return {
        "body": fields["body"],
        "skin": list(skin) if skin else [0.87, 0.68, 0.55],
        "hair": {"style": fields["hair_style"], "color": c(fields["hair_color"]), "bangs": fields["bangs"]},
        "headwear": {"type": fields["headwear"], "color": c(fields["headwear_color"])},
        "top": {"type": fields["top"], "color": c(fields["top_color"])},
        "bottom": {"type": fields["bottom"], "color": c(fields["bottom_color"])},
        "shoes": {"color": c(fields["shoes_color"])},
        "glasses": fields["glasses"],
        "fields": fields,
    }


def extract_face(rgb, cascade) -> tuple[bytes | None, tuple | None, tuple | None]:
    """Acha o maior rosto (tentando a foto inclinada). Devolve (recorte reto em PNG, cor da pele, cor do peito).

    `rgb` é um array numpy HxWx3 (uint8). Itens que não der para medir voltam como None.
    """
    import cv2
    import numpy as np

    h0, w0 = rgb.shape[:2]
    scale = 900 / max(h0, w0) if max(h0, w0) > 900 else 1.0
    small = cv2.resize(rgb, (round(w0 * scale), round(h0 * scale))) if scale != 1.0 else rgb
    best = None
    for angle in (0, -15, 15, -30, 30):
        h, w = small.shape[:2]
        M = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
        rot = cv2.warpAffine(small, M, (w, h), borderMode=cv2.BORDER_REPLICATE) if angle else small
        gray = cv2.equalizeHist(cv2.cvtColor(rot, cv2.COLOR_RGB2GRAY))
        found = cascade.detectMultiScale(gray, scaleFactor=1.08, minNeighbors=6, minSize=(48, 48))
        for (x, y, fw, fh) in found:
            if best is None or fw * fh > best[0]:
                best = (fw * fh, angle, (x, y, fw, fh), rot)
        if best is not None and angle == 0:
            break  # rosto reto achado: não precisa girar
    if best is None:
        return None, None, None
    _, _, (x, y, fw, fh), rot = best
    # recorte um pouco maior que a caixa do detector (testa e queixo)
    x0, x1 = int(x - 0.12 * fw), int(x + 1.12 * fw)
    y0, y1 = int(y - 0.10 * fh), int(y + 1.14 * fh)
    H, W = rot.shape[:2]
    crop = rot[max(0, y0):min(H, y1), max(0, x0):min(W, x1)]
    if crop.size == 0:
        return None, None, None
    crop = cv2.resize(crop, (160, 176), interpolation=cv2.INTER_AREA)
    # pele: mediana das bochechas (abaixo dos olhos, longe da boca)
    cheeks = np.concatenate([crop[95:125, 25:55].reshape(-1, 3), crop[95:125, 105:135].reshape(-1, 3)])
    skin = tuple(float(v) / 255 for v in np.median(cheeks, axis=0))
    # peito: logo abaixo do queixo, na largura do rosto (só se a região estiver dentro da foto)
    cy0, cy1 = int(y + 1.45 * fh), int(y + 2.3 * fh)
    cx0, cx1 = int(x + 0.15 * fw), int(x + 0.85 * fw)
    chest = None
    if cy1 <= H and cx0 >= 0 and cx1 <= W:
        region = rot[cy0:cy1, cx0:cx1].reshape(-1, 3)
        if len(region):
            chest = tuple(float(v) / 255 for v in np.median(region, axis=0))
    ok, buf = cv2.imencode(".png", cv2.cvtColor(crop, cv2.COLOR_RGB2BGR))
    return (buf.tobytes() if ok else None), skin, chest


def a_pose_openpose_image():
    """Esqueleto OpenPose (COCO-18) em A-Pose, no formato que o ControlNet OpenPose espera."""
    from PIL import Image, ImageDraw

    # (x, y) em 768x1024; o lado direito do personagem fica à esquerda da imagem.
    k = {
        0: (384, 150), 1: (384, 232),
        2: (316, 234), 3: (238, 312), 4: (168, 382),
        5: (452, 234), 6: (530, 312), 7: (600, 382),
        8: (346, 500), 9: (338, 690), 10: (332, 880),
        11: (422, 500), 12: (430, 690), 13: (436, 880),
        14: (368, 134), 15: (400, 134), 16: (350, 144), 17: (418, 144),
    }
    limbs = [(1, 2), (1, 5), (2, 3), (3, 4), (5, 6), (6, 7), (1, 8), (8, 9), (9, 10), (1, 11), (11, 12),
             (12, 13), (1, 0), (0, 14), (14, 16), (0, 15), (15, 17)]
    colors = [(255, 0, 0), (255, 85, 0), (255, 170, 0), (255, 255, 0), (170, 255, 0), (85, 255, 0),
              (0, 255, 0), (0, 255, 85), (0, 255, 170), (0, 255, 255), (0, 170, 255), (0, 85, 255),
              (0, 0, 255), (85, 0, 255), (170, 0, 255), (255, 0, 255), (255, 0, 170), (255, 0, 85)]
    img = Image.new("RGB", CANVAS, (0, 0, 0))
    d = ImageDraw.Draw(img)
    for i, (a, b) in enumerate(limbs):
        c = tuple(int(v * 0.6) for v in colors[i])
        d.line([k[a], k[b]], fill=c, width=10)
    for i, p in k.items():
        d.ellipse([p[0] - 5, p[1] - 5, p[0] + 5, p[1] + 5], fill=colors[i])
    return img


def fit_on_white(image_png: bytes):
    """Centraliza a referência numa tela branca 3:4 (entrada do img2img)."""
    from PIL import Image

    ref = Image.open(io.BytesIO(image_png)).convert("RGB")
    ref.thumbnail(CANVAS)
    canvas = Image.new("RGB", CANVAS, (255, 255, 255))
    canvas.paste(ref, ((CANVAS[0] - ref.width) // 2, (CANVAS[1] - ref.height) // 2))
    return canvas


def png_bytes(img) -> bytes:
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


@app.cls(
    image=analyzer_image,
    gpu="T4",
    volumes=VOLUMES,
    timeout=180,
    retries=GPU_RETRIES,
    max_containers=3,
    scaledown_window=60,
    enable_memory_snapshot=True,
)
class Analyzer:
    """Lê a foto: ficha do personagem (Qwen2-VL-2B) + recorte do rosto e cor da pele (OpenCV)."""

    @modal.enter(snap=True)
    def load(self):
        import cv2
        import torch
        from transformers import AutoProcessor, Qwen2VLForConditionalGeneration

        # T4 não tem bfloat16: float16
        self.vlm = Qwen2VLForConditionalGeneration.from_pretrained(WEIGHTS / "qwen2-vl-2b", torch_dtype=torch.float16)
        self.proc = AutoProcessor.from_pretrained(WEIGHTS / "qwen2-vl-2b", max_pixels=512 * 512)
        self.cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")

    @modal.enter(snap=False)
    def to_gpu(self):
        self.vlm.to("cuda")

    def ask_all(self, img, questions: dict[str, str], max_new_tokens: int = 8) -> dict[str, str]:
        """Uma pergunta por vez (em lote, o codificador de imagem junta todas as cópias e estoura a memória).

        Cada resposta tem poucas palavras; uma falha isolada vira resposta vazia (e o padrão daquele item).
        """
        import torch

        out = {}
        for key, question in questions.items():
            try:
                messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": question}]}]
                text = self.proc.apply_chat_template(messages, add_generation_prompt=True)
                inputs = self.proc(text=[text], images=[img], return_tensors="pt").to("cuda")
                with torch.inference_mode():
                    ids = self.vlm.generate(**inputs, max_new_tokens=max_new_tokens, do_sample=False)
                out[key] = self.proc.batch_decode(ids[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0]
            except Exception as e:  # noqa: BLE001
                print(f"[analyze] AVISO: pergunta '{key}' falhou ({type(e).__name__}: {str(e)[:120]})")
                out[key] = ""
        return out

    @modal.method()
    def run(self, image_png: bytes) -> dict:
        import numpy as np
        from PIL import Image

        img = Image.open(io.BytesIO(image_png)).convert("RGB")
        try:
            answers = self.ask_all(img, QUESTIONS)
        except Exception as e:  # noqa: BLE001 (sem ficha, segue com o padrão)
            print(f"[analyze] AVISO: VLM falhou ({type(e).__name__}: {e})")
            answers = {}
        fields = parse_answers(answers)
        face_png, skin, chest = extract_face(np.asarray(img), self.cascade)
        if chest is not None:  # cor visível da blusa: medida na foto vale mais que o palpite do VLM
            fields["top_color"] = nearest_palette(chest)
        print(f"[analyze] respostas: {answers}")
        print(f"[analyze] ficha: {fields} | rosto: {'sim' if face_png else 'não'} | pele: {skin} | peito: {chest}")
        return {"spec": build_spec(fields, skin), "face_png": face_png, "raw": json.dumps(answers, ensure_ascii=False)}


@app.cls(
    image=diffusion_image,
    gpu="L4",
    volumes=VOLUMES,
    timeout=300,
    retries=GPU_RETRIES,
    max_containers=3,
    scaledown_window=60,
    enable_memory_snapshot=True,
)
class StandardizerSDXL:
    """SDXL + ControlNet OpenPose (A-Pose fixa) + IP-Adapter Plus (roupa, cores, cabelo da foto)."""

    @modal.enter(snap=True)
    def load(self):
        import torch
        from diffusers import AutoencoderKL, ControlNetModel, StableDiffusionXLControlNetPipeline

        controlnet = ControlNetModel.from_pretrained(WEIGHTS / "controlnet-openpose-sdxl", torch_dtype=torch.float16)
        vae = AutoencoderKL.from_pretrained(WEIGHTS / "sdxl-vae-fp16-fix", torch_dtype=torch.float16)
        self.pipe = StableDiffusionXLControlNetPipeline.from_pretrained(
            WEIGHTS / "sdxl-base", controlnet=controlnet, vae=vae, torch_dtype=torch.float16, variant="fp16"
        )
        self.pipe.load_ip_adapter(
            str(WEIGHTS / "ip-adapter"),
            subfolder="sdxl_models",
            weight_name="ip-adapter-plus_sdxl_vit-h.safetensors",
            image_encoder_folder="models/image_encoder",
        )
        self.pipe.set_ip_adapter_scale(0.7)
        self.pose = a_pose_openpose_image()

        from transformers import AutoProcessor, Qwen2VLForConditionalGeneration

        self.vlm = Qwen2VLForConditionalGeneration.from_pretrained(WEIGHTS / "qwen2-vl-2b", torch_dtype=torch.bfloat16)
        # imagem limitada a ~600x600 px: menos tokens visuais, resposta em poucos segundos
        self.vlm_proc = AutoProcessor.from_pretrained(WEIGHTS / "qwen2-vl-2b", max_pixels=600 * 600)

    @modal.enter(snap=False)
    def to_gpu(self):
        self.pipe.to("cuda")
        self.vlm.to("cuda")

    def describe(self, ref) -> str:
        """Descrição curta da pessoa (roupa, cabelo, cores). Falha aqui não derruba o pedido: segue sem ela."""
        import torch

        try:
            messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": DESCRIBE_QUESTION}]}]
            text = self.vlm_proc.apply_chat_template(messages, add_generation_prompt=True)
            inputs = self.vlm_proc(text=[text], images=[ref], return_tensors="pt").to("cuda")
            with torch.inference_mode():
                ids = self.vlm.generate(**inputs, max_new_tokens=60, do_sample=False)
            answer = self.vlm_proc.batch_decode(ids[:, inputs["input_ids"].shape[1]:], skip_special_tokens=True)[0]
            return clean_description(answer)
        except Exception as e:  # noqa: BLE001
            print(f"[standardize] AVISO: descrição automática falhou ({type(e).__name__}: {e}); seguindo sem ela")
            return ""

    @modal.method()
    def run(self, image_png: bytes, style: str | None, seed: int) -> dict:
        import torch
        from PIL import Image

        ref = Image.open(io.BytesIO(image_png)).convert("RGB")
        description = self.describe(ref)
        print(f"[standardize] descrição: {description or '(nenhuma)'}")
        prompt, prompt_2 = sdxl_prompts(style, description)
        out = self.pipe(
            prompt=prompt,
            prompt_2=prompt_2,
            negative_prompt=NEGATIVE_PROMPT,
            image=self.pose,
            ip_adapter_image=ref,
            controlnet_conditioning_scale=0.9,
            num_inference_steps=28,
            guidance_scale=6.0,
            width=CANVAS[0],
            height=CANVAS[1],
            generator=torch.Generator("cuda").manual_seed(seed),
        ).images[0]
        return {"png": png_bytes(out), "description": description}


@app.cls(
    image=diffusion_image,
    gpu="L4",
    volumes=VOLUMES,
    timeout=300,
    retries=GPU_RETRIES,
    max_containers=3,
    scaledown_window=60,
    enable_memory_snapshot=True,
)
class StandardizerFlux:
    """FLUX.1-schnell img2img (Apache-2.0). Mais simples, mas não garante a A-Pose."""

    @modal.enter(snap=True)
    def load(self):
        import torch
        from diffusers import FluxImg2ImgPipeline

        self.pipe = FluxImg2ImgPipeline.from_pretrained(WEIGHTS / "flux-schnell", torch_dtype=torch.bfloat16)

    @modal.enter(snap=False)
    def to_gpu(self):
        # ~33 GB em bf16 não cabem nos 24 GB da L4: offload por módulo
        self.pipe.enable_model_cpu_offload()

    @modal.method()
    def run(self, image_png: bytes, style: str | None, seed: int) -> bytes:
        import torch

        out = self.pipe(
            prompt=standardize_prompt(style),
            image=fit_on_white(image_png),
            strength=0.85,
            num_inference_steps=8,
            guidance_scale=0.0,
            width=CANVAS[0],
            height=CANVAS[1],
            generator=torch.Generator("cpu").manual_seed(seed),
        ).images[0]
        return {"png": png_bytes(out), "description": ""}


def get_standardizer():
    return StandardizerFlux() if STANDARDIZE_BACKEND == "flux_schnell" else StandardizerSDXL()


# --------------------------------------------------------------------------------------
# Estágio 3: malha 3D (Hunyuan3D-2)
# --------------------------------------------------------------------------------------


@app.cls(
    image=hunyuan_image,
    gpu="L40S",
    volumes=VOLUMES,
    timeout=600,
    retries=GPU_RETRIES,
    max_containers=3,
    scaledown_window=60,
    # Sem memory snapshot: o hy3dgen carrega direto na GPU e usa extensões CUDA próprias.
)
class MeshGenerator:
    @modal.enter()
    def load(self):
        from hy3dgen.rembg import BackgroundRemover
        from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline
        from hy3dgen.texgen import Hunyuan3DPaintPipeline

        self.rembg = BackgroundRemover()
        self.shape = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained("tencent/Hunyuan3D-2")
        self.paint = Hunyuan3DPaintPipeline.from_pretrained("tencent/Hunyuan3D-2")

    @modal.method()
    def run(self, image_png: bytes, seed: int) -> bytes:
        import torch
        from hy3dgen.shapegen import DegenerateFaceRemover, FaceReducer, FloaterRemover
        from PIL import Image

        image = self.rembg(Image.open(io.BytesIO(image_png)).convert("RGB"))
        mesh = self.shape(
            image=image,
            num_inference_steps=30,
            octree_resolution=380,
            num_chunks=20000,
            generator=torch.manual_seed(seed),
            output_type="trimesh",
        )[0]
        mesh = FloaterRemover()(mesh)
        mesh = DegenerateFaceRemover()(mesh)
        mesh = FaceReducer()(mesh, max_facenum=40000)
        mesh = self.paint(mesh, image=image)
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "mesh.glb")
            mesh.export(path)
            return Path(path).read_bytes()


# --------------------------------------------------------------------------------------
# Estágio 4: Blender (rig + estilo + poses + render)
# --------------------------------------------------------------------------------------


@app.function(
    image=blender_image,
    gpu="T4",
    cpu=4.0,
    memory=8192,
    timeout=900,
    retries=GPU_RETRIES,
    max_containers=6,
    scaledown_window=60,
)
def stylize_and_render(glb: bytes, style: str, poses: list[str]) -> dict:
    with tempfile.TemporaryDirectory() as d:
        inp, out = os.path.join(d, "input.glb"), os.path.join(d, "out")
        Path(inp).write_bytes(glb)
        cmd = [
            BLENDER_BIN, "--background", "--factory-startup", "--python", BLENDER_SCRIPT, "--",
            "--input", inp, "--style", style, "--poses", ",".join(poses), "--out", out,
            "--engine", BLENDER_ENGINE, "--device", "gpu",
        ]
        t = time.time()
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=840)
        log_lines = [l for l in proc.stdout.splitlines() if l.startswith("[processar]")]
        print("\n".join(log_lines[-40:]))
        report_path = Path(out, "report.json")
        report = json.loads(report_path.read_text()) if report_path.exists() else {}
        if proc.returncode != 0 or not report.get("ok"):
            tail = (proc.stderr or proc.stdout)[-1500:]
            raise RuntimeError(f"Blender falhou ({style}): {report.get('error') or tail}")
        missing = [p for p in poses if not Path(out, "poses", f"{p}.png").exists()]
        if missing or not Path(out, "model.glb").exists():
            raise RuntimeError(f"Blender não gerou todas as saídas ({style}): faltando {missing or 'model.glb'}")
        if report.get("rig") in ("failed", "none"):
            print(f"[stylize_and_render] AVISO: rig '{report.get('rig')}' em {style}; poses sem esqueleto")
        return {
            "style": style,
            "glb": Path(out, "model.glb").read_bytes(),
            "poses": {p: Path(out, "poses", f"{p}.png").read_bytes() for p in poses},
            "report": report,
            "seconds": round(time.time() - t, 2),
        }


@app.function(
    image=blender_image,
    gpu="T4",
    cpu=4.0,
    memory=4096,
    timeout=600,
    retries=GPU_RETRIES,
    max_containers=6,
    scaledown_window=60,
)
def build_and_render(spec: dict, face_png: bytes | None, style: str, poses: list[str]) -> dict:
    """Modo template: monta o personagem low-poly no Blender a partir da ficha e renderiza as poses."""
    with tempfile.TemporaryDirectory() as d:
        spec_path, face_path, out = os.path.join(d, "spec.json"), os.path.join(d, "face.png"), os.path.join(d, "out")
        Path(spec_path).write_text(json.dumps(spec))
        cmd = [BLENDER_BIN, "--background", "--factory-startup", "--python", MONTAR_SCRIPT, "--",
               "--spec", spec_path, "--style", style, "--poses", ",".join(poses), "--out", out,
               "--engine", BLENDER_ENGINE, "--device", "gpu"]
        if face_png:
            Path(face_path).write_bytes(face_png)
            cmd[cmd.index("--style"):cmd.index("--style")] = ["--face", face_path]
        t = time.time()
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=540)
        print("\n".join([l for l in proc.stdout.splitlines() if l.startswith("[processar]")][-40:]))
        report_path = Path(out, "report.json")
        report = json.loads(report_path.read_text()) if report_path.exists() else {}
        if proc.returncode != 0 or not report.get("ok"):
            raise RuntimeError(f"Blender falhou ({style}): {report.get('error') or (proc.stderr or proc.stdout)[-1500:]}")
        missing = [p for p in poses if not Path(out, "poses", f"{p}.png").exists()]
        if missing or not Path(out, "model.glb").exists():
            raise RuntimeError(f"Blender não gerou todas as saídas ({style}): faltando {missing or 'model.glb'}")
        return {
            "style": style,
            "glb": Path(out, "model.glb").read_bytes(),
            "poses": {p: Path(out, "poses", f"{p}.png").read_bytes() for p in poses},
            "report": report,
            "seconds": round(time.time() - t, 2),
        }


# --------------------------------------------------------------------------------------
# Execução dos estágios (compartilhada entre o orquestrador e o teste local)
# --------------------------------------------------------------------------------------


def execute(image_png: bytes, styles: list[str], poses: list[str], seed: int,
            progress: Callable[..., None], debug: dict | None = None) -> tuple[dict, dict]:
    """`debug`, se passado, recebe as saídas intermediárias (A-Pose, descrição e malha crua) para inspeção."""
    timings: dict[str, float] = {}

    progress("moderation", 0.03, "Verificando a imagem")
    t = time.time()
    verdict = Moderator().check.remote(image_png)
    timings["moderation"] = round(time.time() - t, 2)
    if verdict["flagged"]:
        raise PipelineFailure("moderation", f"imagem reprovada no filtro NSFW ({verdict['scores']})")

    if PIPELINE_MODE == "template":
        return execute_template(image_png, styles, poses, progress, timings, debug)

    progress("standardize", 0.08, "Preparando o personagem em A-Pose")
    t = time.time()
    style_hint = styles[0] if len(styles) == 1 else None
    std = get_standardizer().run.remote(image_png, style_hint, seed)
    apose_png = std["png"]
    timings["standardize"] = round(time.time() - t, 2)
    if debug is not None:
        debug.update(apose_png=apose_png, description=std["description"])

    progress("mesh", 0.30, "Gerando o modelo 3D")
    t = time.time()
    mesh_glb = MeshGenerator().run.remote(apose_png, seed)
    timings["mesh"] = round(time.time() - t, 2)
    if debug is not None:
        debug["mesh_glb"] = mesh_glb

    progress("rig", 0.55, "Montando o esqueleto")
    for i, style in enumerate(styles):
        progress("stylize", 0.58 + 0.01 * i, f"Aplicando estilo {STYLE_LABELS[style]}", style)

    t = time.time()
    results: dict[str, dict] = {}
    for res in stylize_and_render.starmap([(mesh_glb, s, poses) for s in styles], order_outputs=False):
        results[res["style"]] = res
        progress("render", 0.62 + 0.28 * len(results) / len(styles),
                 f"Poses do estilo {STYLE_LABELS[res['style']]} prontas", res["style"])
    timings["blender"] = round(time.time() - t, 2)
    return results, timings


def execute_template(image_png: bytes, styles: list[str], poses: list[str], progress: Callable[..., None],
                     timings: dict, debug: dict | None) -> tuple[dict, dict]:
    progress("standardize", 0.10, "Analisando a foto")
    t = time.time()
    analysis = Analyzer().run.remote(image_png)
    timings["analyze"] = round(time.time() - t, 2)
    if debug is not None:
        debug.update(spec=analysis["spec"], face_png=analysis["face_png"], raw=analysis["raw"])

    progress("mesh", 0.35, "Montando o personagem")
    progress("rig", 0.45, "Colocando o esqueleto")
    for i, style in enumerate(styles):
        progress("stylize", 0.50 + 0.01 * i, f"Aplicando estilo {STYLE_LABELS[style]}", style)
    t = time.time()
    results: dict[str, dict] = {}
    calls = [(analysis["spec"], analysis["face_png"], s, poses) for s in styles]
    for res in build_and_render.starmap(calls, order_outputs=False):
        results[res["style"]] = res
        progress("render", 0.55 + 0.35 * len(results) / len(styles),
                 f"Poses do estilo {STYLE_LABELS[res['style']]} prontas", res["style"])
    timings["blender"] = round(time.time() - t, 2)
    return results, timings


# --------------------------------------------------------------------------------------
# Orquestrador
# --------------------------------------------------------------------------------------


@app.function(image=base_image, secrets=[secrets], timeout=15 * 60, max_containers=20)
def run_pipeline(job: dict) -> dict:
    return orchestrate(job)


def orchestrate(job: dict) -> dict:
    """Nunca levanta exceção: toda falha definitiva vira um callback `failed`."""
    reporter = Reporter(job, os.environ["PIPELINE_SHARED_SECRET"])
    started = time.time()
    try:
        image_png = download_input(job["input_image_url"])
        results, timings = execute(
            image_png, job["styles"], job["poses"], job_seed(job["order_id"], job["attempt"]), reporter.progress
        )

        reporter.progress("upload", 0.92, "Enviando os arquivos")
        t = time.time()
        tasks = []
        for style in job["styles"]:
            up = job["uploads"][style]
            tasks.append((up["glb"], results[style]["glb"], "model/gltf-binary"))
            for pose in job["poses"]:
                tasks.append((up["poses"][pose], results[style]["poses"][pose], "image/png"))
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda a: put_file(*a), tasks))  # propaga a primeira falha
        timings["upload"] = round(time.time() - t, 2)
        timings["total"] = round(time.time() - started, 2)

        outputs = {s: {"glb": True, "poses": list(job["poses"])} for s in job["styles"]}
        if not reporter.completed(outputs, timings):
            print("[run_pipeline] AVISO: callback 'completed' não foi aceito pela aplicação")
        return {"ok": True, "timings": timings,
                "rig": {s: results[s]["report"].get("rig") for s in results}}
    except PipelineFailure as e:
        print(f"[run_pipeline] falha ({e.reason}): {e.message}")
        reporter.failed(e.reason, e.message)
        return {"ok": False, "reason": e.reason, "error": e.message}
    except Exception as e:  # noqa: BLE001 (falha definitiva após os retries dos estágios)
        msg = f"{type(e).__name__}: {e}"
        print(f"[run_pipeline] falha interna: {msg}")
        reporter.failed("internal", msg)
        return {"ok": False, "reason": "internal", "error": msg}


# --------------------------------------------------------------------------------------
# Endpoint público
# --------------------------------------------------------------------------------------


@app.function(image=base_image, secrets=[secrets], max_containers=5)
@modal.fastapi_endpoint(method="POST", docs=False)
def submit(job: Job, authorization: str | None = Header(default=None)) -> dict:
    return handle_submit(job, authorization)


def handle_submit(job: Job, authorization: str | None) -> dict:
    expected = f"Bearer {os.environ['PIPELINE_SHARED_SECRET']}"
    if not authorization or not hmac.compare_digest(authorization.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="unauthorized")
    call = run_pipeline.spawn(job.model_dump(mode="json"))
    return {"call_id": call.object_id}


# --------------------------------------------------------------------------------------
# Pesos
# --------------------------------------------------------------------------------------


@app.function(image=diffusion_image, volumes=VOLUMES, secrets=[secrets], timeout=3 * 60 * 60, cpu=4.0)
def download_weights(backend: str = "sdxl", mesh: bool = True) -> None:
    """Baixa os pesos para o Volume. Rode uma vez (e de novo ao trocar de modelo)."""
    import requests
    from huggingface_hub import snapshot_download

    token = os.environ.get("HF_TOKEN") or None

    def get(repo: str, dest: str, **kw):
        print(f"[download_weights] {repo} -> {dest}")
        snapshot_download(repo, local_dir=WEIGHTS / dest, token=token, **kw)

    get("Falconsai/nsfw_image_detection", "nsfw", allow_patterns=["*.json", "*.safetensors", "*.txt"])

    if backend == "sdxl":
        get("stabilityai/stable-diffusion-xl-base-1.0", "sdxl-base", allow_patterns=[
            "model_index.json", "scheduler/*", "tokenizer/*", "tokenizer_2/*",
            "text_encoder/config.json", "text_encoder/model.fp16.safetensors",
            "text_encoder_2/config.json", "text_encoder_2/model.fp16.safetensors",
            "unet/config.json", "unet/diffusion_pytorch_model.fp16.safetensors",
            "vae/config.json", "vae/diffusion_pytorch_model.fp16.safetensors",
        ])
        get("madebyollin/sdxl-vae-fp16-fix", "sdxl-vae-fp16-fix",
            allow_patterns=["config.json", "diffusion_pytorch_model.safetensors"])
        get("xinsir/controlnet-openpose-sdxl-1.0", "controlnet-openpose-sdxl",
            allow_patterns=["config.json", "diffusion_pytorch_model.safetensors"])
        get("h94/IP-Adapter", "ip-adapter",
            allow_patterns=["sdxl_models/ip-adapter-plus_sdxl_vit-h.safetensors", "models/image_encoder/*"])
        get("Qwen/Qwen2-VL-2B-Instruct", "qwen2-vl-2b",
            allow_patterns=["*.json", "*.safetensors", "*.txt", "*.model", "*.jinja"])
    elif backend == "flux_schnell":
        get("black-forest-labs/FLUX.1-schnell", "flux-schnell",
            ignore_patterns=["flux1-schnell.safetensors", "*.md", "*.png", "*.jpg"])
    else:
        raise ValueError(f"backend desconhecido: {backend}")

    if mesh:
        get("tencent/Hunyuan3D-2", "hy3dgen/tencent/Hunyuan3D-2",
            allow_patterns=["hunyuan3d-dit-v2-0/*", "hunyuan3d-paint-v2-0/*", "hunyuan3d-delight-v2-0/*"])
        u2net = WEIGHTS / "u2net" / "u2net.onnx"
        if not u2net.exists():
            u2net.parent.mkdir(parents=True, exist_ok=True)
            print("[download_weights] u2net.onnx (remoção de fundo)")
            r = requests.get("https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx", timeout=600)
            r.raise_for_status()
            u2net.write_bytes(r.content)

    weights_volume.commit()
    print("[download_weights] concluído")


# --------------------------------------------------------------------------------------
# Teste ponta a ponta sem a aplicação (Fase 1 do roadmap)
# --------------------------------------------------------------------------------------


@app.local_entrypoint()
def main(image: str, style: str = "ps1", poses: str = "battle,victory,game_cover,menu_portrait",
         out: str = "saida", seed: int = 42):
    """modal run modal_app.py --image foto.jpg --style ps1,ps2 --poses battle,idle"""
    from PIL import Image

    styles = [s.strip() for s in style.split(",") if s.strip()]
    pose_list = [p.strip() for p in poses.split(",") if p.strip()]
    assert all(s in STYLES for s in styles), f"estilos válidos: {STYLES}"
    assert all(p in POSES for p in pose_list), f"poses válidas: {POSES}"

    img = Image.open(image).convert("RGB")
    img.thumbnail((2048, 2048))
    image_png = png_bytes(img)

    def progress(stage, value, message, style=None):
        print(f"[{value:4.0%}] {stage}{f' ({style})' if style else ''}: {message}")

    t = time.time()
    debug: dict = {}
    base = Path(out) / Path(image).stem
    try:
        results, timings = execute(image_png, styles, pose_list, seed, progress, debug)
    except PipelineFailure as e:
        print(f"FALHA ({e.reason}): {e.message}")
        return
    finally:
        # intermediárias para diagnóstico: o que o SDXL gerou e a malha antes do Blender
        base.mkdir(parents=True, exist_ok=True)
        if "apose_png" in debug:
            (base / "1_apose.png").write_bytes(debug["apose_png"])
            (base / "1_descricao.txt").write_text(debug.get("description", "") + "\n")
        if "mesh_glb" in debug:
            (base / "2_malha_crua.glb").write_bytes(debug["mesh_glb"])
        if "spec" in debug:
            (base / "1_ficha.json").write_text(json.dumps(debug["spec"], indent=2, ensure_ascii=False))
            (base / "1_resposta_vlm.txt").write_text(debug.get("raw", "") + "\n")
            if debug.get("face_png"):
                (base / "1_rosto.png").write_bytes(debug["face_png"])
    for s, res in results.items():
        d = base / s
        (d / "poses").mkdir(parents=True, exist_ok=True)
        (d / "model.glb").write_bytes(res["glb"])
        for p, data in res["poses"].items():
            (d / "poses" / f"{p}.png").write_bytes(data)
        (d / "report.json").write_text(json.dumps(res["report"], indent=2, ensure_ascii=False))
    print(f"pronto em {time.time() - t:.0f}s -> {base} | tempos: {timings}")

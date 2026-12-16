"""Teste v2: personagem com cara de jogo de PS1/PS2 de verdade (não ilustração moderna).

O prompt descreve as limitações técnicas do hardware em vez de um "estilo", e um pós-processamento
imita a saída de vídeo do console (baixa resolução, cor de 15 bits com dithering, sem suavização).

Uso:
    python teste_v2_console.py ficha            # ficha PS1 e PS2 a partir da foto
    python teste_v2_console.py poses [ps1|ps2]  # poses a partir da ficha
    python teste_v2_console.py pos              # só refaz o pós-processamento
"""
import base64
import json
import os
import sys
import time

import requests
from PIL import Image

KEY = open(os.path.expanduser("~/.config/retro-avatar-openai.key")).read().strip()
MODEL = "gpt-image-2.6-sunburst"
HERE = os.path.dirname(os.path.abspath(__file__))
FOTO = os.path.join(HERE, "entrada", "foto.jpg")
OUT = os.path.join(HERE, "saida", "v2")
os.makedirs(OUT, exist_ok=True)

NEGATIVE = (
    "This must NOT look like a modern render, a stylized illustration, concept art, clay, Pixar, anime art "
    "or a toy figure: no big painted anime eyes, no subsurface skin, no soft shadows, no ambient occlusion, "
    "no depth of field, no detailed cloth folds, no high-resolution textures, no smooth curved silhouettes."
)

CONSOLE = {
    "ps1": {
        "res": (320, 240),
        "look": (
            "An authentic in-game screenshot of a 3D PlayStation 1 game from 1998. The character is a real-time "
            "3D model of about 500 triangles: faceted angular limbs and torso, hands as simple mitten shapes, "
            "hair built from a few large flat polygons with a painted hair texture, the face painted onto a tiny "
            "low-resolution texture (eyes, eyebrows, nose and mouth drawn with only a few pixels each). Gouraud "
            "vertex lighting, flat colors, blurry low-resolution textures with visible texels and slight affine "
            "texture warping, jagged aliased edges, no anti-aliasing, limited color depth. Realistic human "
            "proportions, like a late-90s action-adventure or RPG game character. "
        ),
    },
    "ps2": {
        "res": (640, 480),
        "look": (
            "An authentic in-game screenshot of a 3D PlayStation 2 game from 2003. The character is a real-time "
            "3D model of about 4000 triangles: mostly smooth silhouette but still visibly angular at shoulders, "
            "elbows, knees and fingers; hair made of layered textured polygon strips with hard alpha edges; "
            "the face is a simple low-polygon head with a HAND-PAINTED 128x128 texture: game-art eyes, "
            "eyebrows and lips painted by a 2003 texture artist, soft and slightly blurry, NOT a photograph "
            "and NOT photorealistic skin (no real-person face photo pasted on the model, no pores, no "
            "realistic eyelashes); the face must have the same level of detail as the clothes; "
            "low-resolution textures with lighting baked into them; simple per-vertex lighting with one "
            "light source, slight bloom glow, mild aliasing on edges, slightly washed-out colors. Realistic "
            "human proportions, like an early-2000s action or RPG game character. "
        ),
    },
}

usage_total = {"input": 0, "output": 0}


def edit(name, images, prompt, size="1024x1536", quality="high"):
    t = time.time()
    files = [("image[]", (os.path.basename(p), open(p, "rb"), "image/png" if p.endswith(".png") else "image/jpeg"))
             for p in images]
    r = requests.post(
        "https://api.openai.com/v1/images/edits",
        headers={"Authorization": f"Bearer {KEY}"},
        data={"model": MODEL, "prompt": prompt, "size": size, "quality": quality, "n": "1"},
        files=files,
        timeout=300,
    )
    if r.status_code != 200:
        print(f"[{name}] ERRO {r.status_code}: {r.text[:800]}", flush=True)
        return None
    d = r.json()
    path = os.path.join(OUT, f"{name}.png")
    open(path, "wb").write(base64.b64decode(d["data"][0]["b64_json"]))
    u = d.get("usage", {})
    usage_total["input"] += u.get("input_tokens", 0)
    usage_total["output"] += u.get("output_tokens", 0)
    print(f"[{name}] ok em {time.time() - t:.0f}s | usage: {json.dumps(u)}", flush=True)
    console_pass(path, name.split("_")[0])
    return path


def console_pass(path, console):
    """Imita a saída de vídeo: reduz à resolução do console, 15 bits com dithering, amplia sem suavizar."""
    w, h = CONSOLE.get(console, CONSOLE["ps1"])["res"]
    img = Image.open(path).convert("RGB")
    # mantém a proporção da imagem: a altura do console manda
    small = img.resize((round(img.width * h / img.height), h), Image.Resampling.BILINEAR)
    if console == "ps1":
        # 5 bits por canal (15 bits) com dithering ordenado leve
        px = small.load()
        bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
        for y in range(small.height):
            for x in range(small.width):
                d = (bayer[y % 4][x % 4] / 16 - 0.5) * 8
                px[x, y] = tuple(max(0, min(255, int(c + d))) >> 3 << 3 for c in px[x, y])
    out = small.resize((small.width * 3, small.height * 3), Image.Resampling.NEAREST)
    out.save(path.replace(".png", "_tela.png"))


def sheet_prompt(console):
    return (
        CONSOLE[console]["look"]
        + "The character is the person from the photo, faithfully adapted: same hair color, length and bangs, "
        "the red knit beanie, the black top, the choker and the red lipstick; invent matching pants and shoes "
        "in the same dark style. Shown in the game's character model viewer: full body from head to feet, "
        "front view, standing in a neutral idle pose with arms slightly away from the body, plain flat grey "
        "background, no text, no UI. " + NEGATIVE
    )


def pose_prompt(console, scene):
    return (
        "The SAME game character from the image, with the identical model, textures, colors and proportions. "
        + CONSOLE[console]["look"]
        + scene + " Keep the character exactly the same low-poly game model. No text, no UI. " + NEGATIVE
    )


POSES = {
    "skate": "Gameplay screenshot: the character sits on a skateboard on a low-poly city sidewalk at sunset, "
             "holding a coffee cup, third-person camera.",
    "vitoria": "Victory screen after a battle: the character does a victory pose with one fist raised, in a "
               "low-poly arena with simple textured floor, low camera angle.",
}

step = sys.argv[1] if len(sys.argv) > 1 else "ficha"

if step == "ficha":
    for c in sys.argv[2:] or ("ps1", "ps2"):
        edit(f"{c}_ficha", [FOTO], sheet_prompt(c))

elif step == "poses":
    consoles = sys.argv[2:] or ["ps1"]
    for c in consoles:
        sheet = os.path.join(OUT, f"{c}_ficha.png")
        for k, scene in POSES.items():
            edit(f"{c}_pose_{k}", [sheet], pose_prompt(c, scene))

elif step == "remaster":
    # PS2 a partir da ficha PS1: o rosto já é estilizado, então não há foto para o modelo copiar.
    edit("ps2_remaster_ficha", [os.path.join(OUT, "ps1_ficha.png")], (
        "This is a character model from a 1998 PlayStation 1 game. Show the SAME character as she would appear "
        "in the 2003 PlayStation 2 sequel: same design, outfit, colors, hair and face, upgraded to the PS2 "
        "generation. " + CONSOLE["ps2"]["look"] + "Keep the face stylized as game art, derived from the PS1 "
        "face texture, just with more resolution. Same character model viewer framing: full body from head to "
        "feet, front view, neutral idle pose, plain flat grey background, no text, no UI. " + NEGATIVE
    ))

elif step == "pos":
    for f in sorted(os.listdir(OUT)):
        if f.endswith(".png") and not f.endswith("_tela.png"):
            console_pass(os.path.join(OUT, f), f.split("_")[0])

inp, out = usage_total["input"], usage_total["output"]
if inp or out:
    print(f"tokens: entrada {inp}, saída {out} | custo estimado ~US$ {inp * 8e-6 + out * 30e-6:.3f}")

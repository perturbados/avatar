"""Teste v3: um estilo só, personagem low poly nítido, clean e bonitinho (sem console, sem filtro de tela).

Uso:
    python teste_v3_lowpoly.py ficha [FOTO] [NOME]   # ficha a partir da foto
    python teste_v3_lowpoly.py poses [NOME]          # poses a partir da ficha
    python teste_v3_lowpoly.py tudo FOTO NOME        # ficha e poses
"""
import base64
import json
import os
import sys
import time

import requests

KEY = open(os.path.expanduser("~/.config/retro-avatar-openai.key")).read().strip()
MODEL = "gpt-image-2.6-sunburst"
HERE = os.path.dirname(os.path.abspath(__file__))
step = sys.argv[1] if len(sys.argv) > 1 else "ficha"
if step == "poses":
    NOME = sys.argv[2] if len(sys.argv) > 2 else ""
else:
    NOME = sys.argv[3] if len(sys.argv) > 3 else ""
OUT = os.path.join(HERE, "saida", "v3", NOME)
os.makedirs(OUT, exist_ok=True)

STYLE = (
    "A clean low-poly 3D character model, rendered crisp and sharp. Clearly visible flat polygon facets on "
    "the body, clothes, hair and shoes, with simple geometric shapes: hair made of a few chunky faceted "
    "locks, hands as simple low-poly shapes, boots as faceted blocks. Clean solid colors with subtle "
    "flat-shaded facets, soft even studio lighting, high resolution, sharp clean edges, no noise, no grain, "
    "no blur, no dithering, no pixelation. The face is a simple low-poly head with a cute, clean painted "
    "face texture: simple stylized eyes, eyebrows and lips, friendly and charming, NOT a photograph, NOT "
    "photorealistic skin, no pores. Slightly cute proportions (head a little bigger than real), but still a "
    "person, not a chibi. "
)

NEGATIVE = (
    "It must NOT look like a smooth modern render, clay, Pixar, a toy figure, anime art, concept art or an "
    "illustration: no smooth curved surfaces, no subsurface skin, no detailed cloth folds, no realistic "
    "textures, no big painted anime eyes, no photographic face."
)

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
    return path


POSES = {
    "skate": "sitting on a skateboard on a city sidewalk at sunset, holding a coffee cup, smiling",
    "vitoria": "doing an energetic victory pose with one fist raised, low camera angle, in a sunny park",
}

sheet = os.path.join(OUT, "ficha.png")

if step in ("ficha", "tudo"):
    foto = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "entrada", "foto.jpg")
    edit("ficha", [foto], (
        STYLE + "The character is the person from the photo, faithfully adapted and clearly recognizable. "
        "LIKENESS: same gender, same face shape, skin tone, exact hair color (do not lighten or darken it), "
        "hairstyle and length, facial hair, eyebrows and expression. Keep the person's real apparent AGE: do "
        "not make them look younger; for a middle-aged or older person keep a few simple painted lines for "
        "wrinkles, eye bags or nasolabial folds, and their real face proportions. Keep distinctive marks such "
        "as moles. "
        "ACCESSORIES: keep only what the person is actually wearing as style: glasses, earrings, piercings, "
        "necklaces, hats. IGNORE earbuds, headphones, phones, cups and any object they are holding: the "
        "character has none of them. "
        "TATTOOS: draw a tattoo ONLY where the photo clearly shows one, in the same place; every skin area "
        "that is not visible in the photo has NO tattoos. Never invent tattoos. "
        "OUTFIT: same top as in the photo, with its color and type. If the photo does not show the whole "
        "body, invent the rest of the outfit to fit this specific person and top; do NOT default to black "
        "cargo pants and combat boots. Pick what suits them, for example jeans, chinos, joggers, shorts, a "
        "skirt or dress pants, with sneakers, loafers, sandals or boots, in colors that go with the top. "
        "Character model sheet: full body from head to feet, front view, standing in a relaxed neutral pose "
        "with arms slightly away from the body, plain light grey background, no text. " + NEGATIVE
    ))

if step in ("poses", "tudo"):
    for k, scene in POSES.items():
        edit(f"pose_{k}", [sheet], (
            "The SAME low-poly character from the image, with the identical model, face, hair, clothes, colors "
            "and proportions, now " + scene + ". The background is also clean low-poly 3D, with simple faceted "
            "shapes and solid colors, matching the character. " + STYLE + "Keep the character exactly the "
            "same. No text. " + NEGATIVE
        ))

inp, out = usage_total["input"], usage_total["output"]
if inp or out:
    print(f"tokens: entrada {inp}, saída {out} | custo estimado ~US$ {inp * 8e-6 + out * 30e-6:.3f}")

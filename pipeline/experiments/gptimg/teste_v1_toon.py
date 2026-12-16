"""Teste do fluxo com gpt-image: ficha do personagem, poses livres e troca de roupa."""
import base64
import json
import os
import sys
import time

import requests

KEY = open(os.path.expanduser("~/.config/retro-avatar-openai.key")).read().strip()
MODEL = "gpt-image-2.6-sunburst"
OUT = os.path.dirname(os.path.abspath(__file__))
FOTO = "/tmp/claude-1000/s/715302656217/scratchpad/foto/teste.jpg"
REF = "/tmp/claude-1000/s/715302656217/scratchpad/ref/ref1.jpg"

STYLE = (
    "Stylized 3D character render in a Y2K toon style: soft clay-like shading, smooth pale stylized skin, "
    "big expressive anime eyes painted on the face, chunky sculpted hair strands with exaggerated volume, "
    "slightly oversized clothes with soft folds, oversized chunky sneakers, slim legs, cute stylized proportions."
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
        print(f"[{name}] ERRO {r.status_code}: {r.text[:800]}")
        sys.exit(1)
    d = r.json()
    path = os.path.join(OUT, f"{name}.png")
    open(path, "wb").write(base64.b64decode(d["data"][0]["b64_json"]))
    u = d.get("usage", {})
    usage_total["input"] += u.get("input_tokens", 0)
    usage_total["output"] += u.get("output_tokens", 0)
    print(f"[{name}] ok em {time.time() - t:.0f}s | usage: {json.dumps(u)}", flush=True)
    return path


step = sys.argv[1] if len(sys.argv) > 1 else "all"

sheet = os.path.join(OUT, "1_ficha.png")
if step in ("all", "ficha"):
    edit("1_ficha", [FOTO, REF], (
        "Create a character design sheet of the person in the FIRST image, turned into an original stylized 3D "
        "game character. Use the SECOND image only as a reference for the rendering style (do not copy that "
        "character's design). " + STYLE + " Keep the person's recognizable traits: hair color, hair length and "
        "bangs, the red knit beanie, the black top, the makeup and red lipstick, the choker. Invent the rest of "
        "the outfit (pants and shoes) so it matches. Full body, front view, standing relaxed with arms slightly "
        "away from the body, whole body visible from head to feet, plain white background, no text."
    ))

if step in ("all", "poses"):
    edit("2_pose_skate", [sheet], (
        "The SAME character from the image, with the identical design (face, hair, beanie, clothes, colors, "
        "proportions and render style), now sitting on a skateboard on a city sidewalk at sunset, holding a "
        "coffee cup and smiling. Y2K style background. Keep the character exactly the same."
    ))
    edit("3_pose_vitoria", [sheet], (
        "The SAME character from the image, with the identical design (face, hair, beanie, clothes, colors, "
        "proportions and render style), doing an energetic victory jump with one fist up, low camera angle, "
        "on a retro video game character-select screen background with pixel graphics and chrome spheres. "
        "Keep the character exactly the same."
    ))

if step in ("all", "roupa"):
    edit("4_roupa_nova", [sheet], (
        "Edit this character design sheet: change ONLY the outfit to a bright yellow raincoat, light blue "
        "shorts and green rain boots. Keep EVERYTHING else identical: face, eyes, hair, the red beanie, skin, "
        "proportions, pose, render style and the plain white background."
    ))

inp, out = usage_total["input"], usage_total["output"]
print(f"tokens: entrada {inp}, saída {out} | custo estimado ~US$ {inp * 8e-6 + out * 30e-6:.3f} "
      "(imagem de entrada a $8/M e saída a $30/M; texto de entrada é mais barato)")

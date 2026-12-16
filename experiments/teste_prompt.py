"""Testa os prompts de geração fora do site (mesmo texto de web/src/lib/generator.ts).

Fotos de entrada em experiments/entrada/ e resultados em experiments/saida/ (os dois ficam fora do git).
A chave da OpenAI é lida de ~/.config/retro-avatar-openai.key. Cada imagem custa cerca de US$ 0,05.

Uso:
    python teste_prompt.py ficha FOTO NOME     # ficha do personagem a partir da foto
    python teste_prompt.py pose NOME POSE      # uma pose a partir de saida/NOME/ficha.png (POSE: skate | vitoria)

Ao mudar um prompt aqui, leve a mesma mudança para generator.ts (sheetPrompt e scenePrompt).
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

STYLE = (
    "Turn this photo into a PS2-era 3D character model in the style of Fatal Frame. Low-poly model with "
    "clearly visible textures and old-game shaders, retro PS2 render, low-poly graphics. Strong film grain, light "
    "vignette, desaturated cold tones, no scratches, no dust, no lines over the image. Only the character model "
    "follows that game's style: the mood is NOT horror. No ghosts, no creepy, eerie or threatening atmosphere, no "
    "abandoned or haunted places, no darkness; a calm, pleasant everyday atmosphere with soft natural light, "
    "keeping the desaturated cold color palette. "
)
SHEET = STYLE + (
    "The face must look like an early PS2 game character, NOT a photo: a VERY low-polygon head, blocky and "
    "angular, built from only a few large flat faces; a squared jaw and chin, the nose a simple wedge, ears as "
    "flat shapes, hair made of a few big chunky textured planes. Almost all facial detail (eyes, brows, lips, "
    "beard) comes from a blurry low-resolution painted texture, not from the geometry; simplified features, "
    "flat baked lighting, slightly soft texture, no realistic skin, no pores, no photographic detail. "
    "The body follows the same logic as the face: a VERY low-polygon body, blocky and angular, built from "
    "only a few large flat faces with visible hard edges. Arms, legs and torso are simple faceted segments "
    "(like boxes and prisms), hands are simple mitten-like blocks with barely separated fingers, shoes are "
    "chunky blocks. Clothes are simple rigid shapes with no real 3D folds: wrinkles, seams, prints and "
    "fabric detail are only painted in a blurry low-resolution texture, not modeled. "
    "Realistic adult proportions: the head is normal size for the body (about one seventh of the full "
    "height), NOT big-headed, not chibi, with a proper neck and shoulders as wide as a real adult's. The head "
    "stays as simple as described, well shaped and good looking, not a cube. "
    "Keep the person clearly recognizable: same gender, face shape, skin tone, exact hair color, hairstyle, "
    "facial hair, glasses and real apparent age. Keep earrings, piercings, necklaces and hats they wear. "
    "Ignore earbuds, headphones, phones and held objects: the character has none. Draw tattoos only where the "
    "photo clearly shows one; never invent tattoos. Same top as in the photo; if the photo does not show the "
    "whole body, complete the outfit in a way that suits the person. "
    "Show the full body from head to feet in a strict T-pose, like a 3D character reference for rigging: "
    "standing straight and facing the camera directly (front view), both arms stretched straight out to "
    "the sides, horizontal at shoulder height, palms facing down, fingers straight and together, legs "
    "straight and slightly apart, feet pointing forward, neutral relaxed face, nothing in the hands. Eye-"
    "level camera at a medium distance, the whole figure including both hands fully inside the frame, in "
    "a "
    "PS2-era low-poly environment inspired by the photo's setting. No text."
)
SCENE = (
    "The SAME PS2-era low-poly character from the image, with the identical model, face, hair, clothes and "
    "proportions, the same very low-poly blocky body and face, now {scene}. The scene is also a PS2-era "
    "low-poly 3D environment. " + STYLE + "Keep the character exactly the same. No text."
)
POSES = {
    "skate": "sitting on a skateboard on a city sidewalk at sunset, holding a coffee cup, smiling",
    "vitoria": "doing an energetic victory pose with one fist raised, low camera angle, in a sunny park",
}


def edit(path, image, prompt):
    t = time.time()
    mime = "image/png" if image.endswith(".png") else "image/jpeg"
    r = requests.post(
        "https://api.openai.com/v1/images/edits",
        headers={"Authorization": f"Bearer {KEY}"},
        data={"model": MODEL, "prompt": prompt, "size": "1024x1536", "quality": "high", "n": "1"},
        files=[("image[]", (os.path.basename(image), open(image, "rb"), mime))],
        timeout=300,
    )
    if r.status_code != 200:
        sys.exit(f"ERRO {r.status_code}: {r.text[:500]}")
    open(path, "wb").write(base64.b64decode(r.json()["data"][0]["b64_json"]))
    print(f"[{os.path.relpath(path, HERE)}] ok em {time.time() - t:.0f}s | {json.dumps(r.json().get('usage', {}))}")


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "ficha":
        out = os.path.join(HERE, "saida", sys.argv[3])
        os.makedirs(out, exist_ok=True)
        edit(os.path.join(out, "ficha.png"), sys.argv[2], SHEET)
    elif len(sys.argv) == 4 and sys.argv[1] == "pose" and sys.argv[3] in POSES:
        out = os.path.join(HERE, "saida", sys.argv[2])
        edit(os.path.join(out, f"pose_{sys.argv[3]}.png"), os.path.join(out, "ficha.png"), SCENE.format(scene=POSES[sys.argv[3]]))
    else:
        sys.exit(__doc__)

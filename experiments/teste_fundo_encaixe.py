"""
Teste isolado (não mexe no site): o fundo é gerado JÁ COM o personagem posicionado, preenchendo só a
área transparente (máscara), e depois o PNG original do personagem é colado de novo por cima.

Mede se a OpenAI desenha algo "vazando" do contorno do personagem (fantasma/borda).

Uso:
  python teste_fundo_encaixe.py PERSONAGEM.png "descrição do fundo" NOME [portrait|square|landscape]   (1 geração)
  python teste_fundo_encaixe.py pose FICHA.png "pose" NOME [formato] ["fundo"]                         (2 gerações)
    -> gera o personagem na pose (mesmo texto do site, fundo transparente) e depois o fundo encaixado.
"""
import io
import json
import os
import sys
import time

import requests
from PIL import Image, ImageChops, ImageFilter

SIZES = {"portrait": (1024, 1536), "square": (1024, 1024), "landscape": (1536, 1024)}
FRAMING = {"portrait": "vertical", "square": "square", "landscape": "wide horizontal"}
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "saida", "encaixe")


def alpha_clean(im):
    a = im.getchannel("A").point(lambda v: 255 if v >= 250 else (0 if v <= 6 else v))
    im.putalpha(a)
    return im


def place(char, size):
    """Mesma regra do site (compose.ts): corpo inteiro ~86% da altura, centralizado, perto da base."""
    W, H = size
    char = alpha_clean(char.convert("RGBA"))
    box = char.getchannel("A").point(lambda v: 255 if v > 0 else 0).getbbox()
    char = char.crop(box)
    s = min(H * 0.86 / char.height, W * 0.9 / char.width)
    char = char.resize((round(char.width * s), round(char.height * s)), Image.BILINEAR)
    canvas = Image.new("RGBA", size, (0, 0, 0, 0))
    canvas.paste(char, ((W - char.width) // 2, max(0, round(H - H * 0.04 - char.height))), char)
    return canvas


def prompt(place_text, aspect):
    return (
        "Fill ONLY the transparent area of this image with a PS2-era low-poly 3D video game environment with clearly "
        "visible textures and old-game shaders, retro PS2 render. A character is already standing in the image: keep "
        "it exactly as it is and do NOT draw any person, character, body part, clothing or hair anywhere else. Build "
        "the scene around the character: the floor meets their feet, perspective and eye-level camera match them, the "
        "light direction matches their shading, with a soft contact shadow under the feet. "
        f"A {FRAMING[aspect]} shot. The place: «{place_text}». No other people, no text. Strong film grain, light "
        "vignette, desaturated cold tones, a calm pleasant everyday atmosphere with soft natural light, not horror."
    )


KEY = open(os.path.expanduser("~/.config/retro-avatar-openai.key")).read().strip()


def cutout_prompt(pose):
    """Igual ao cutoutPrompt do site (web/src/lib/generator.ts), com "Roupa atual" e um personagem só."""
    return (
        "The SAME PS2-era low-poly character from the image, with the identical model, face, hair and proportions, "
        "the same very low-poly blocky body and face. "
        "Keep exactly the same clothes, shoes and accessories as in the reference image. "
        "Pose described by the customer (it may be in Portuguese; use it for the pose, action, expression, props and "
        "camera framing): «" + pose + "». Framing: follow the customer's description. If they ask for a closer shot "
        "(for example waist up, \"da barriga pra cima\", \"da cintura pra cima\", chest up, bust, close-up or face), "
        "show exactly that crop, with the body cut off at the bottom edge of the image. Only if they say nothing about "
        "framing, show the full body from head to feet. Camera at eye level. Only the character, isolated on a "
        "transparent background: no background, no floor, no ground shadow, no scenery, no furniture, no other people, "
        "no text. Clean edges. Retro PS2 render, low-poly graphics, clearly visible textures, soft natural light, "
        "desaturated cold tones."
    )


def gen_cutout(sheet_path, pose, name):
    t0 = time.time()
    r = requests.post(
        "https://api.openai.com/v1/images/edits",
        headers={"Authorization": f"Bearer {KEY}"},
        data={"model": "gpt-image-2.6-sunburst", "prompt": cutout_prompt(pose), "size": "1024x1536", "quality": "high",
              "n": "1", "background": "transparent", "output_format": "png"},
        files=[("image[]", ("ficha.png", open(sheet_path, "rb").read(), "image/png"))],
        timeout=300,
    )
    print(f"personagem: HTTP {r.status_code} em {time.time() - t0:.0f}s")
    data = r.json()
    if r.status_code != 200:
        print(json.dumps(data)[:600])
        sys.exit(1)
    import base64

    path = f"{OUT}/{name}_personagem.png"
    open(path, "wb").write(base64.b64decode(data["data"][0]["b64_json"]))
    return path


def main():
    os.makedirs(OUT, exist_ok=True)
    if sys.argv[1] == "pose":
        sheet, pose, name = sys.argv[2], sys.argv[3], sys.argv[4]
        aspect = sys.argv[5] if len(sys.argv) > 5 else "portrait"
        place_text = sys.argv[6] if len(sys.argv) > 6 else f"a calm everyday place that fits this pose: {pose}"
        char_path = gen_cutout(sheet, pose, name)
    else:
        char_path, place_text, name = sys.argv[1], sys.argv[2], sys.argv[3]
        aspect = sys.argv[4] if len(sys.argv) > 4 else "portrait"
    size = SIZES[aspect]
    canvas = place(Image.open(char_path), size)
    buf = io.BytesIO()
    canvas.save(buf, "PNG")
    key = KEY

    t0 = time.time()
    r = requests.post(
        "https://api.openai.com/v1/images/edits",
        headers={"Authorization": f"Bearer {key}"},
        data={"model": "gpt-image-2.6-sunburst", "prompt": prompt(place_text, aspect), "size": f"{size[0]}x{size[1]}",
              "quality": "high", "n": "1"},
        files=[("image[]", ("cena.png", buf.getvalue(), "image/png")), ("mask", ("mascara.png", buf.getvalue(), "image/png"))],
        timeout=300,
    )
    print(f"fundo: HTTP {r.status_code} em {time.time() - t0:.0f}s")
    data = r.json()
    if r.status_code != 200:
        print(json.dumps(data)[:600])
        sys.exit(1)
    print("uso:", json.dumps(data.get("usage")))
    import base64

    gen = Image.open(io.BytesIO(base64.b64decode(data["data"][0]["b64_json"]))).convert("RGB").resize(size)
    gen.save(f"{OUT}/{name}_bruto.png")
    final = gen.copy()
    final.paste(canvas, (0, 0), canvas)
    final.save(f"{OUT}/{name}_final.png")

    # faixa de 3 a 25 px em volta do contorno: onde um "fantasma" apareceria
    a = canvas.getchannel("A").point(lambda v: 255 if v > 0 else 0)
    ring = ImageChops.subtract(a.filter(ImageFilter.MaxFilter(51)), a.filter(ImageFilter.MaxFilter(7)))
    # dentro do contorno: quanto o bruto mudou o personagem (só para saber se ele respeitou a máscara)
    inside = ImageChops.difference(gen, canvas.convert("RGB")).convert("L")
    px = [v for v, m in zip(inside.getdata(), a.getdata()) if m]
    print(f"mudança média dentro do personagem no bruto: {sum(px) / len(px):.1f} (0 = idêntico)")

    # painel: bruto | final | faixa em vermelho | zoom no rosto do final
    red = Image.new("RGB", size, (255, 0, 0))
    over = Image.composite(red, final, ring.point(lambda v: 110 if v else 0))
    bx = a.getbbox()
    face = final.crop((bx[0], bx[1], bx[2], bx[1] + (bx[2] - bx[0]))).resize((400, 400))
    h = 600
    ims = [i.resize((round(i.width * h / i.height), h)) for i in (gen, final, over)] + [face.resize((h, h))]
    panel = Image.new("RGB", (sum(i.width for i in ims) + 30, h), "white")
    x = 0
    for i in ims:
        panel.paste(i, (x, 0))
        x += i.width + 10
    panel.save(f"{OUT}/{name}_painel.jpg", quality=85)
    print("painel:", f"{OUT}/{name}_painel.jpg")


if __name__ == "__main__":
    main()

"""Teste v4: prompt do usuário (PS2 estilo Fatal Frame, grão de filme, tons frios).

Uso:
    python teste_v4_fatalframe.py ficha FOTO NOME VARIANTE   # VARIANTE: a (prompt puro) | b (prompt + regras)
    python teste_v4_fatalframe.py poses NOME VARIANTE POSE    # uma pose a partir de saida/v4/NOME/ficha_VARIANTE.png
"""
import base64, json, os, sys, time
import requests

KEY = open(os.path.expanduser("~/.config/retro-avatar-openai.key")).read().strip()
MODEL = "gpt-image-2.6-sunburst"
HERE = os.path.dirname(os.path.abspath(__file__))

USER_PROMPT = (
    "Turn this photo into a PS2-era 3D character model in the style of Fatal Frame. Low-poly model with "
    "clearly visible textures and old-game shaders, retro PS2 render, low-poly graphics. Strong film grain, "
    "film scratches, vignette, desaturated cold tones."
)
RULES = (
    " The character is the person from the photo, clearly recognizable: same gender, face shape, skin tone, "
    "exact hair color, hairstyle, facial hair and real apparent age. Keep glasses, earrings, piercings and hats "
    "they wear; ignore earbuds, headphones, phones and held objects. Draw tattoos only where the photo clearly "
    "shows one; never invent tattoos. Same top as in the photo; if the body is not visible, complete the outfit "
    "in a way that suits the person. Full body from head to feet, front view, standing in a relaxed neutral "
    "pose, plain dark background, no text."
)
# C: corpo inteiro sem perder o rosto de PS2 (na B o rosto saiu realista)
RULES_C = (
    " The face must look like a PS2 game character, NOT a photo: a low-poly head with visible polygon edges on "
    "the jaw, cheekbones, nose and chin, and a low-resolution painted face texture with simplified features, "
    "flat baked lighting, slightly soft texture, no realistic skin, no pores, no photographic detail. Keep the "
    "person clearly recognizable: same gender, face shape, skin tone, exact hair color, hairstyle, facial hair, "
    "glasses and real apparent age. Ignore earbuds, headphones, phones and held objects: the character has none. "
    "Draw tattoos only where the photo clearly shows one. Same top as in the photo; complete the outfit in a way "
    "that suits the person. Show the full body from head to feet, standing in a relaxed pose, camera at a "
    "medium distance, in a PS2-era low-poly environment inspired by the photo's setting. No text."
)
# D: como a C, com bem menos polígonos no rosto (pedido do dono: "muito polígono pra rosto")
RULES_D = RULES_C.replace(
    "The face must look like a PS2 game character, NOT a photo: a low-poly head with visible polygon edges on "
    "the jaw, cheekbones, nose and chin, and a low-resolution painted face texture with simplified features, ",
    "The face must look like an early PS2 game character, NOT a photo: a VERY low-polygon head, blocky and "
    "angular, built from only a few large flat faces; a squared jaw and chin, the nose a simple wedge, ears as "
    "flat shapes, hair made of a few big chunky textured planes. Almost all facial detail (eyes, brows, lips, "
    "beard) comes from a blurry low-resolution painted texture, not from the geometry; simplified features, ",
)
# E: a mesma lógica do rosto no corpo inteiro
BODY_E = (
    " The body follows the same logic as the face: a VERY low-polygon body, blocky and angular, built from "
    "only a few large flat faces with visible hard edges. Arms, legs and torso are simple faceted segments "
    "(like boxes and prisms), hands are simple mitten-like blocks with barely separated fingers, shoes are "
    "chunky blocks. Clothes are simple rigid shapes with no real 3D folds: wrinkles, seams, prints and "
    "fabric detail are only painted in a blurry low-resolution texture, not modeled."
)
RULES_E = RULES_D.replace(" Keep the person clearly recognizable", BODY_E + " Keep the person clearly recognizable")
# F: corpo em bloco da E, cabeça da D, proporção de adulto (na E a cabeça ficou grande e feia)
PROP_F = (
    " Realistic adult proportions: the head is normal size for the body (about one seventh of the full height), "
    "NOT big-headed, not chibi, with a proper neck and shoulders as wide as a real adult's. The head stays as "
    "simple as described, well shaped and good looking, not a cube."
)
RULES_F = RULES_E.replace(" Keep the person clearly recognizable", PROP_F + " Keep the person clearly recognizable")
SCENE = (
    "The SAME PS2-era low-poly character from the image, with the identical model, face, hair, clothes and "
    "proportions, now {scene}. The scene is also a PS2-era low-poly 3D environment. " + USER_PROMPT +
    " Keep the character exactly the same. No text."
)
SCENE_E = SCENE.replace("proportions, now", "proportions, the same very low-poly blocky body and face, now")
POSES = {
    "skate": "sitting on a skateboard on a city sidewalk at sunset, holding a coffee cup",
    "vitoria": "doing an energetic victory pose with one fist raised, low camera angle, in a park",
}

def edit(path, images, prompt):
    t = time.time()
    files = [("image[]", (os.path.basename(p), open(p, "rb"), "image/png" if p.endswith(".png") else "image/jpeg")) for p in images]
    r = requests.post("https://api.openai.com/v1/images/edits", headers={"Authorization": f"Bearer {KEY}"},
                      data={"model": MODEL, "prompt": prompt, "size": "1024x1536", "quality": "high", "n": "1"},
                      files=files, timeout=300)
    if r.status_code != 200:
        print(f"[{path}] ERRO {r.status_code}: {r.text[:500]}", flush=True); return
    open(path, "wb").write(base64.b64decode(r.json()["data"][0]["b64_json"]))
    print(f"[{os.path.relpath(path, HERE)}] ok em {time.time() - t:.0f}s | {json.dumps(r.json().get('usage', {}))}", flush=True)

step = sys.argv[1]
if step == "ficha":
    foto, nome, var = sys.argv[2], sys.argv[3], sys.argv[4]
    out = os.path.join(HERE, "saida", "v4", nome); os.makedirs(out, exist_ok=True)
    edit(os.path.join(out, f"ficha_{var}.png"), [foto], USER_PROMPT + {"a": "", "b": RULES, "c": RULES_C, "d": RULES_D, "e": RULES_E, "f": RULES_F}[var])
else:
    out = os.path.join(HERE, "saida", "v4", sys.argv[2]); var = sys.argv[3] if len(sys.argv) > 3 else "b"
    k = sys.argv[4]
    edit(os.path.join(out, f"pose_{k}_{var}.png"), [os.path.join(out, f"ficha_{var}.png")], (SCENE_E if var in ('e', 'f') else SCENE).format(scene=POSES[k]))

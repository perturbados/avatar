"""
montar.py: monta um personagem low-poly a partir de uma ficha (spec) e renderiza as poses.

Em vez de gerar a malha com IA, o corpo é construído por peças rígidas presas aos ossos, como nos
personagens de PS1. A IA só lê a foto (tipo de corpo, cabelo, chapéu, roupa, cores e o rosto);
o esqueleto e as poses são sempre os mesmos, então nunca falham.

Uso:
    blender --background --factory-startup --python montar.py -- \
        --spec spec.json [--face face.png] --style ps1 --poses battle,victory --out DIR \
        [--engine cycles|eevee] [--device cpu|gpu] [--scale 1.0]

spec.json (cores em sRGB 0..1):
    {"body": "female", "skin": [0.9, 0.7, 0.6],
     "hair": {"style": "long", "color": [...], "bangs": true},
     "headwear": {"type": "beanie", "color": [...]},
     "top": {"type": "longsleeve", "color": [...]},
     "bottom": {"type": "pants", "color": [...]},
     "shoes": {"color": [...]}, "glasses": false}

Saídas em DIR: model.glb (A-Pose, com esqueleto), poses/<pose>.png, report.json.
"""

import argparse
import json
import math
import os
import sys
import time
import traceback

import bmesh
import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import processar as P  # noqa: E402  (reaproveita render, cena, poses e estilos)

# Resolução da geometria por estilo: segmentos das peças e tamanho da textura do rosto.
DETAIL = {
    "ps1": {"limb": 6, "torso": 8, "head": (10, 8), "face_tex": 48, "smooth": False},
    "ps2": {"limb": 10, "torso": 14, "head": (16, 12), "face_tex": 128, "smooth": True},
    "xbox360": {"limb": 16, "torso": 22, "head": (28, 20), "face_tex": 256, "smooth": True},
}

# Proporções levemente estilizadas (cabeça maior que a real), altura total ~1,8 m.
BODY = {
    "female": {"hip_z": 0.88, "shoulder_z": 1.34, "neck_top": 1.41, "sx": 0.175, "lx": 0.095, "arm": 0.58,
               "chest": (0.165, 0.115), "waist": (0.128, 0.095), "hips": (0.172, 0.11), "bust": 0.022,
               "head": (0.118, 0.128, 0.158), "limb": 1.3},
    "male": {"hip_z": 0.90, "shoulder_z": 1.37, "neck_top": 1.44, "sx": 0.205, "lx": 0.10, "arm": 0.62,
             "chest": (0.195, 0.12), "waist": (0.158, 0.105), "hips": (0.162, 0.105), "bust": 0.0,
             "head": (0.12, 0.13, 0.158), "limb": 1.42},
}


def srgb_to_linear(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0, 1)
    return tuple(np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4))


# --------------------------------------------------------------------------------------
# Construção da malha
# --------------------------------------------------------------------------------------


class Builder:
    """Acumula peças (vértices, faces, osso de cada vértice, material e UV de cada face)."""

    def __init__(self):
        self.verts, self.faces, self.bones, self.mats, self.uvs = [], [], [], [], []
        self.mat_names = []

    def mat(self, name):
        if name not in self.mat_names:
            self.mat_names.append(name)
        return self.mat_names.index(name)

    def add(self, verts, faces, bone, material, uv=None):
        """`bone` é um nome ou uma função vértice -> nome. `uv` é uma função vértice -> (u, v)."""
        base = len(self.verts)
        mi = self.mat(material)
        for v in verts:
            self.verts.append(tuple(v))
            self.bones.append(bone(v) if callable(bone) else bone)
        for f in faces:
            self.faces.append(tuple(base + i for i in f))
            self.mats.append(mi)
            self.uvs.append([uv(verts[i]) for i in f] if uv else None)

    def tube(self, a, b, sections, n, bone, material, cap_a=True, cap_b=True, phase=None):
        """Tubo de `a` até `b`; sections = [(t, rx, ry)] com t em 0..1 (rx: lado, ry: frente)."""
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        ref = Vector((0, -1, 0)) if abs(d.dot(Vector((0, -1, 0)))) < 0.9 else Vector((0, 0, 1))
        fwd = (ref - d * ref.dot(d)).normalized()
        side = d.cross(fwd)
        ph = math.pi / n if phase is None else phase
        verts, faces = [], []
        for t, rx, ry in sections:
            c = a + (b - a) * t
            for i in range(n):
                th = 2 * math.pi * i / n + ph
                verts.append(c + side * (math.cos(th) * rx) + fwd * (math.sin(th) * ry))
        for r in range(len(sections) - 1):
            for i in range(n):
                j = (i + 1) % n
                faces.append((r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i))
        if cap_a:
            faces.append(tuple(reversed(range(n))))
        if cap_b:
            last = (len(sections) - 1) * n
            faces.append(tuple(last + i for i in range(n)))
        self.add(verts, faces, bone, material)

    def ellipsoid(self, center, radii, seg, rings, bone, material, keep=None, uv=None):
        """Elipsoide UV. `keep(v_rel)` filtra faces pelo centro relativo (x, y, z em unidades de raio)."""
        cx, cy, cz = center
        rx, ry, rz = radii
        verts = [(cx, cy, cz + rz)]
        for r in range(1, rings):
            phi = math.pi * r / rings
            for s in range(seg):
                th = 2 * math.pi * s / seg + math.pi / seg
                verts.append((cx + rx * math.sin(phi) * math.cos(th),
                              cy + ry * math.sin(phi) * math.sin(th),
                              cz + rz * math.cos(phi)))
        verts.append((cx, cy, cz - rz))
        bottom = len(verts) - 1

        def ring(r, s):
            return 1 + (r - 1) * seg + (s % seg)

        faces = []
        for s in range(seg):
            faces.append((0, ring(1, s + 1), ring(1, s)))
        for r in range(1, rings - 1):
            for s in range(seg):
                faces.append((ring(r, s), ring(r, s + 1), ring(r + 1, s + 1), ring(r + 1, s)))
        for s in range(seg):
            faces.append((ring(rings - 1, s), ring(rings - 1, s + 1), bottom))
        if keep:
            def rel(f):
                p = np.mean([verts[i] for i in f], axis=0)
                return ((p[0] - cx) / rx, (p[1] - cy) / ry, (p[2] - cz) / rz)

            faces = [f for f in faces if keep(rel(f))]
        used = sorted({i for f in faces for i in f})
        remap = {o: n for n, o in enumerate(used)}
        self.add([verts[i] for i in used], [tuple(remap[i] for i in f) for f in faces], bone, material, uv)

    def box(self, center, size, bone, material):
        cx, cy, cz = center
        hx, hy, hz = (s / 2 for s in size)
        v = [(cx + sx * hx, cy + sy * hy, cz + sz * hz) for sz in (-1, 1) for sy in (-1, 1) for sx in (-1, 1)]
        f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
        self.add(v, f, bone, material)


def skeleton(body):
    """[(nome, cabeça, cauda, pai)] em A-Pose (braços a 45°), frente para -Y, pés em z=0."""
    B = BODY[body]
    hip, sh, neck = B["hip_z"], B["shoulder_z"], B["neck_top"]
    head_top = neck + 2 * B["head"][2] * 0.92
    s0 = hip + 0.08
    step = (sh - s0) / 3
    bones = [
        ("Hips", (0, 0, hip), (0, 0, s0), None),
        ("Spine", (0, 0, s0), (0, 0, s0 + step), "Hips"),
        ("Spine1", (0, 0, s0 + step), (0, 0, s0 + 2 * step), "Spine"),
        ("Spine2", (0, 0, s0 + 2 * step), (0, 0, sh), "Spine1"),
        ("Neck", (0, 0, sh), (0, 0, neck), "Spine2"),
        ("Head", (0, 0, neck), (0, 0, head_top), "Neck"),
    ]
    for side, s in (("Left", 1.0), ("Right", -1.0)):
        joint = Vector((s * B["sx"], 0, sh - 0.025))
        d = Vector((s * math.cos(math.radians(45)), 0, -math.sin(math.radians(45))))
        L = B["arm"]
        bones += [
            (f"{side}Shoulder", (s * 0.03, 0, sh), tuple(joint), "Spine2"),
            (f"{side}Arm", tuple(joint), tuple(joint + d * L * 0.45), f"{side}Shoulder"),
            (f"{side}ForeArm", tuple(joint + d * L * 0.45), tuple(joint + d * L * 0.82), f"{side}Arm"),
            (f"{side}Hand", tuple(joint + d * L * 0.82), tuple(joint + d * L), f"{side}ForeArm"),
        ]
        lx = s * B["lx"]
        knee, ankle = (lx, -0.01, 0.50), (lx, 0.02, 0.085)
        bones += [
            (f"{side}UpLeg", (lx, 0, hip - 0.02), knee, "Hips"),
            (f"{side}Leg", knee, ankle, f"{side}UpLeg"),
            (f"{side}Foot", ankle, (lx, -0.09, 0.03), f"{side}Leg"),
            (f"{side}ToeBase", (lx, -0.09, 0.03), (lx, -0.16, 0.03), f"{side}Foot"),
        ]
    return bones


def build_character(spec, style):
    D = DETAIL[style]
    body = spec.get("body") if spec.get("body") in BODY else "male"
    B = BODY[body]
    bones = skeleton(body)
    pos = {name: (Vector(h), Vector(t)) for name, h, t, _ in bones}
    n, nt = D["limb"], D["torso"]
    k = B["limb"]
    top_t, bottom_t = spec["top"]["type"], spec["bottom"]["type"]
    dress = top_t == "dress"
    g = Builder()

    hip, sh = B["hip_z"], B["shoulder_z"]
    s1, s2 = pos["Spine1"][0].z, pos["Spine2"][0].z

    def spine_bone(v):
        z = v[2]
        return "Spine" if z < s1 else ("Spine1" if z < s2 else "Spine2")

    # tronco (peito, cintura) e quadril
    (cw, cd), (ww, wd), (hw, hd) = B["chest"], B["waist"], B["hips"]
    bust = B["bust"]
    torso_secs = [(0.0, ww, wd), (0.35, ww * 0.98, wd), (0.62, cw * 0.97, cd + bust * 0.6),
                  (0.8, cw, cd + bust), (1.0, cw * 0.78, cd * 0.8)]
    if top_t == "jacket":
        torso_secs = [(t, rx * 1.07, ry * 1.08) for t, rx, ry in torso_secs]
    g.tube((0, 0, hip + 0.03), (0, 0, sh + 0.05), torso_secs, nt, spine_bone, "Top")
    pelvis_mat = "Top" if dress else "Bottom"
    g.tube((0, 0, hip + 0.07), (0, 0, hip - 0.11), [(0, ww, wd), (0.45, hw, hd), (1.0, hw * 0.8, hd * 0.8)],
           nt, "Hips", pelvis_mat)
    if top_t == "jacket":  # gola
        g.tube((0, 0, sh + 0.0), (0, 0, sh + 0.07), [(0, 0.075, 0.07), (1, 0.07, 0.065)], nt, "Spine2", "Top",
               cap_a=False, cap_b=False)

    # pescoço e cabeça
    hx, hy, hz = B["head"]
    neck_top = B["neck_top"]
    g.tube((0, 0.005, sh - 0.03), (0, 0.005, neck_top + 0.04), [(0, 0.048 * k, 0.045), (1, 0.042 * k, 0.04)],
           n, "Neck", "Skin")
    hc = (0.0, 0.0, neck_top + hz * 0.82)
    seg, rings = D["head"]

    def face_uv(v):
        # projeção frontal (x, z) para a frente da cabeça; parte de trás aponta para um pixel de pele
        if v[1] > hc[1] + hy * 0.25:
            return (0.01, 0.01)
        return (0.5 + (v[0] - hc[0]) / (2 * hx), 0.5 + (v[2] - hc[2]) / (2 * hz))

    g.ellipsoid(hc, (hx, hy, hz), seg, rings, "Head", "Face", uv=face_uv)

    # cabelo
    hair = spec.get("hair", {})
    style_h = hair.get("style", "short")
    fringe = 0.40 if hair.get("bangs") else 0.62
    cuts = {"buzz": 0.15, "short": -0.05, "ponytail": 0.0, "bob": -0.70, "long": -0.80, "curly": -0.25}
    scale = {"buzz": 1.03, "curly": 1.22}.get(style_h, 1.08)
    if style_h != "bald":
        cut = cuts.get(style_h, -0.05)

        def keep_hair(r, cut=cut):
            x, y, z = r
            face_zone = y < -0.45 and abs(x) < 0.78
            if face_zone:
                return z > fringe
            if y < -0.2 and style_h in ("short", "buzz", "ponytail", "curly"):
                return z > max(cut, 0.15)  # costeletas curtas na frente das orelhas
            return z > cut

        g.ellipsoid((hc[0], hc[1] + 0.008, hc[2] + 0.012), (hx * scale, hy * scale, hz * 1.06 * (scale ** 0.5)),
                    seg, rings, "Head", "Hair", keep=keep_hair)
        if style_h == "long":  # mecha nas costas até as escápulas
            g.tube((0, hc[1] + hy * 0.55, hc[2] - hz * 0.2), (0, hc[1] + hy * 0.75, sh - 0.14),
                   [(0, hx * 0.95, 0.035), (1, hx * 1.05, 0.03)], max(4, n), "Head", "Hair")
        if style_h == "ponytail":
            g.tube((0, hc[1] + hy * 0.95, hc[2] + hz * 0.25), (0, hc[1] + hy * 1.55, hc[2] - hz * 1.3),
                   [(0, 0.045, 0.045), (0.6, 0.038, 0.038), (1, 0.015, 0.015)], max(4, n - 2), "Head", "Hair")

    # chapéu / gorro / boné / faixa
    hw_t = spec.get("headwear", {}).get("type", "none")
    if hw_t == "beanie":
        g.ellipsoid((hc[0], hc[1] + 0.005, hc[2] + 0.02), (hx * 1.14, hy * 1.14, hz * 1.12), seg, rings, "Head",
                    "Hat", keep=lambda r: r[2] > (0.38 if r[1] < -0.3 else 0.18))
        band_z = hc[2] + hz * 0.36
        g.tube((0, hc[1], band_z - 0.012), (0, hc[1], band_z + 0.035), [(0, hx * 1.17, hy * 1.17), (1, hx * 1.15, hy * 1.15)],
               seg, "Head", "Hat", cap_a=False, cap_b=False)
    elif hw_t == "cap":
        g.ellipsoid((hc[0], hc[1] + 0.005, hc[2] + 0.02), (hx * 1.12, hy * 1.12, hz * 1.08), seg, rings, "Head",
                    "Hat", keep=lambda r: r[2] > 0.3)
        g.box((0, hc[1] - hy * 1.25, hc[2] + hz * 0.42), (hx * 1.7, hy * 0.9, 0.012), "Head", "Hat")
    elif hw_t == "headband":
        z = hc[2] + hz * 0.48
        g.tube((0, hc[1], z - 0.018), (0, hc[1], z + 0.018), [(0, hx * 1.06, hy * 1.06), (1, hx * 1.04, hy * 1.04)],
               seg, "Head", "Hat", cap_a=False, cap_b=False)
    elif hw_t == "hat":
        top = hc[2] + hz * 1.25
        g.tube((0, hc[1], hc[2] + hz * 0.45), (0, hc[1], top), [(0, hx * 1.1, hy * 1.1), (1, hx * 0.98, hy * 0.98)],
               seg, "Head", "Hat", cap_a=False)
        g.tube((0, hc[1], hc[2] + hz * 0.42), (0, hc[1], hc[2] + hz * 0.47), [(0, hx * 1.9, hy * 1.9), (1, hx * 1.9, hy * 1.9)],
               seg, "Head", "Hat")

    if spec.get("glasses"):
        for s in (1, -1):
            g.box((s * hx * 0.42, hc[1] - hy * 1.0, hc[2] + hz * 0.12), (hx * 0.55, 0.012, hz * 0.28), "Head", "Glasses")
        g.box((0, hc[1] - hy * 1.02, hc[2] + hz * 0.16), (hx * 0.3, 0.01, 0.012), "Head", "Glasses")

    # braços e mãos
    sleeve_up = "Skin" if top_t in ("tanktop", "dress") else "Top"
    sleeve_fore = "Top" if top_t in ("longsleeve", "jacket") else "Skin"
    bulk = 1.1 if top_t == "jacket" else 1.0
    for side in ("Left", "Right"):
        j, e = pos[f"{side}Arm"]
        w = pos[f"{side}ForeArm"][1]
        tip = pos[f"{side}Hand"][1]
        d = (e - j).normalized()
        start = j - d * 0.03
        # ombro arredondado: liga o braço ao tronco
        g.ellipsoid(tuple(j - d * 0.005 + Vector((0, 0, -0.005))), (0.055 * k * bulk,) * 3, max(6, n),
                    max(4, n // 2 + 2), f"{side}Arm", sleeve_up)
        # cotovelo: esfera que esconde a emenda entre braço e antebraço
        elbow_mat = "Skin" if top_t == "tshirt" else sleeve_fore
        g.ellipsoid(tuple(e), (0.045 * k * bulk,) * 3, max(6, n), max(4, n // 2 + 1), f"{side}ForeArm", elbow_mat)
        if top_t == "tshirt":  # manga curta: metade de cima na cor da blusa
            mid = j + (e - j) * 0.55
            g.tube(start, mid, [(0, 0.06 * k * bulk, 0.058 * k), (1, 0.054 * k, 0.052 * k)], n, f"{side}Arm", "Top")
            g.tube(mid, e, [(0, 0.046 * k, 0.045 * k), (1, 0.043 * k, 0.042 * k)], n, f"{side}Arm", "Skin")
        else:
            g.tube(start, e, [(0, 0.056 * k * bulk, 0.055 * k * bulk), (1, 0.045 * k * bulk, 0.044 * k * bulk)], n,
                   f"{side}Arm", sleeve_up)
        g.tube(e - d * 0.01, w, [(0, 0.044 * k * bulk, 0.043 * k * bulk), (1, 0.036 * k * bulk, 0.035 * k * bulk)], n,
               f"{side}ForeArm", sleeve_fore)
        g.tube(w - d * 0.01, tip, [(0, 0.026 * k, 0.044 * k), (0.5, 0.03 * k, 0.054 * k), (1, 0.02 * k, 0.036 * k)],
               max(4, n - 2), f"{side}Hand", "Skin")

    # pernas, saia e sapatos
    leg_mat = "Bottom" if bottom_t == "pants" and not dress else "Skin"
    for side in ("Left", "Right"):
        hj, knee = pos[f"{side}UpLeg"]
        ankle = pos[f"{side}Leg"][1]
        top_leg = hj + Vector((0, 0, 0.05))
        if bottom_t == "shorts" and not dress:
            mid = top_leg + (knee - top_leg) * 0.5
            g.tube(top_leg, mid, [(0, 0.095 * k, 0.092 * k), (1, 0.085 * k, 0.082 * k)], n, f"{side}UpLeg", "Bottom")
            g.tube(mid, knee, [(0, 0.075 * k, 0.072 * k), (1, 0.062 * k, 0.064 * k)], n, f"{side}UpLeg", "Skin")
        else:
            g.tube(top_leg, knee, [(0, 0.088 * k, 0.086 * k), (1, 0.063 * k, 0.066 * k)], n, f"{side}UpLeg", leg_mat)
        g.ellipsoid(tuple(knee), (0.064 * k,) * 3, max(6, n), max(4, n // 2 + 1), f"{side}Leg", leg_mat)
        g.tube(knee + Vector((0, 0, 0.01)), ankle, [(0, 0.062 * k, 0.065 * k), (0.55, 0.056 * k, 0.06 * k), (1, 0.043 * k, 0.046 * k)],
               n, f"{side}Leg", leg_mat)
        x = ankle.x
        foot_bone = (lambda v, side=side: f"{side}Foot" if v[1] > -0.085 else f"{side}ToeBase")
        g.tube((x, 0.06, 0.055), (x, -0.20, 0.045), [(0, 0.06, 0.055), (0.55, 0.07, 0.05), (1, 0.058, 0.032)],
               max(4, n), foot_bone, "Shoes")

    if bottom_t == "skirt" or dress:
        length = 0.42 if dress else 0.30
        mat = "Top" if dress else "Bottom"
        g.tube((0, 0, hip + 0.06), (0, 0, hip - length), [(0, ww * 1.02, wd * 1.05), (0.3, hw * 1.08, hd * 1.15),
               (1, hw * 1.55, hd * 1.6)], nt, "Hips", mat, cap_a=False, cap_b=False)

    return g, bones


# --------------------------------------------------------------------------------------
# Materiais e textura do rosto
# --------------------------------------------------------------------------------------


def face_texture(spec, face_path, size, bits):
    """Textura do rosto: pele lisa + recorte do rosto da foto com borda suavizada (ou rosto genérico)."""
    skin = np.array(spec["skin"], dtype=np.float32)
    canvas = np.ones((size, size, 4), dtype=np.float32)
    canvas[..., :3] = skin
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) + 0.5
    u, v = xx / size, yy / size  # v cresce para cima (linhas do Blender vão de baixo para cima)

    # região do rosto no espaço UV da projeção frontal
    u0, u1, v0, v1 = 0.17, 0.83, 0.06, 0.74
    if face_path and os.path.exists(face_path):
        img = bpy.data.images.load(face_path, check_existing=False)
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        crop = px.reshape(h, w, 4)[..., :3]  # linha 0 = base da imagem
        inside = (u >= u0) & (u < u1) & (v >= v0) & (v < v1)
        cu = np.clip(((u - u0) / (u1 - u0) * w).astype(int), 0, w - 1)
        cv = np.clip(((v - v0) / (v1 - v0) * h).astype(int), 0, h - 1)
        sampled = crop[cv, cu]
        # elipse com borda suave: o rosto se funde na pele
        r = np.sqrt(((u - (u0 + u1) / 2) / ((u1 - u0) / 2)) ** 2 + ((v - (v0 + v1) / 2) / ((v1 - v0) / 2)) ** 2)
        m = np.clip((1.0 - r) / 0.22, 0, 1)[..., None] * inside[..., None]
        canvas[..., :3] = sampled * m + skin * (1 - m)
    else:
        # rosto genérico em poucos pixels: olhos, sobrancelhas e boca
        dark = skin * 0.25
        for cx in (0.38, 0.62):
            canvas[(abs(u - cx) < 0.045) & (abs(v - 0.50) < 0.045), :3] = dark
            canvas[(abs(u - cx) < 0.06) & (abs(v - 0.60) < 0.015), :3] = dark * 1.4
        canvas[(abs(u - 0.5) < 0.08) & (abs(v - 0.28) < 0.018), :3] = skin * np.array([0.65, 0.35, 0.35])
    if bits:
        levels = 2 ** bits - 1
        canvas[..., :3] = np.floor(canvas[..., :3] * levels + 0.5) / levels
    img = bpy.data.images.new("FaceTex", size, size, alpha=False)
    img.pixels.foreach_set(np.ascontiguousarray(canvas).ravel())
    img.pack()
    return img


def make_material(name, color_srgb, cfg, image=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = P.find_principled(nt)
    lin = srgb_to_linear(color_srgb)
    bsdf.inputs["Base Color"].default_value = (*lin, 1.0)
    bsdf.inputs["Roughness"].default_value = cfg["roughness"]
    for key in ("Specular IOR Level", "Specular"):
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = cfg["specular"]
            break
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        tex.interpolation = cfg["interpolation"]
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if cfg["emission"] > 0:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    elif cfg["emission"] > 0:
        bsdf.inputs["Emission Color"].default_value = (*lin, 1.0)
    if cfg["emission"] > 0:
        bsdf.inputs["Emission Strength"].default_value = cfg["emission"]
    return mat


def to_object(g, spec, style, face_path):
    cfg = P.STYLES[style]
    me = bpy.data.meshes.new("Character")
    me.from_pydata(g.verts, [], g.faces)
    me.polygons.foreach_set("material_index", g.mats)
    uv = me.uv_layers.new(name="UVMap")
    for poly, puv in zip(me.polygons, g.uvs):
        for li, loop in enumerate(poly.loop_indices):
            uv.data[loop].uv = puv[li] if puv else (0.01, 0.01)
    me.update()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()

    obj = bpy.data.objects.new("Character", me)
    bpy.context.scene.collection.objects.link(obj)

    colors = {
        "Skin": spec["skin"], "Top": spec["top"]["color"], "Bottom": spec["bottom"]["color"],
        "Shoes": spec["shoes"]["color"], "Hair": spec.get("hair", {}).get("color", (0.1, 0.08, 0.06)),
        "Hat": spec.get("headwear", {}).get("color", (0.5, 0.5, 0.5)), "Glasses": (0.05, 0.05, 0.06),
        "Face": spec["skin"],
    }
    for name in g.mat_names:
        image = None
        if name == "Face":
            image = face_texture(spec, face_path, DETAIL[style]["face_tex"], cfg["texture_bits"])
        me.materials.append(make_material(name, colors[name], cfg, image))

    # pesos rígidos: cada vértice inteiro em um osso (como no PS1)
    groups = {}
    for i, b in enumerate(g.bones):
        groups.setdefault(b, []).append(i)
    # remove_doubles pode ter mudado índices: recalcula pelo vértice mais próximo
    if len(me.vertices) != len(g.verts):
        from mathutils.kdtree import KDTree

        kd = KDTree(len(g.verts))
        for i, v in enumerate(g.verts):
            kd.insert(v, i)
        kd.balance()
        groups = {}
        for v in me.vertices:
            _, idx, _ = kd.find(v.co)
            groups.setdefault(g.bones[idx], []).append(v.index)
    for b, idxs in groups.items():
        obj.vertex_groups.new(name=b).add(idxs, 1.0, "REPLACE")

    if DETAIL[style]["smooth"]:
        P.select_only([obj], obj)
        try:
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(50))
        except Exception:  # noqa: BLE001
            bpy.ops.object.shade_smooth()
    return obj


# --------------------------------------------------------------------------------------
# Execução
# --------------------------------------------------------------------------------------


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Monta o personagem low-poly e renderiza as poses")
    p.add_argument("--spec", required=True)
    p.add_argument("--face", default=None)
    p.add_argument("--style", required=True, choices=sorted(P.STYLES))
    p.add_argument("--poses", default="battle,victory,game_cover,menu_portrait")
    p.add_argument("--out", required=True)
    p.add_argument("--engine", default="cycles", choices=["cycles", "eevee"])
    p.add_argument("--device", default="cpu", choices=["cpu", "gpu"])
    p.add_argument("--scale", type=float, default=1.0)
    return p.parse_args(argv)


def run(args, report):
    spec = json.load(open(args.spec))
    cfg, theme = P.STYLES[args.style], P.THEMES[args.style]
    poses_lib = json.load(open(os.path.join(HERE, "poses.json")))["poses"]
    poses = [p.strip() for p in args.poses.split(",") if p.strip()]
    unknown = [p for p in poses if p not in poses_lib]
    if unknown:
        raise ValueError(f"poses desconhecidas: {unknown}")
    out_dir = os.path.abspath(args.out)
    os.makedirs(os.path.join(out_dir, "poses"), exist_ok=True)
    t0 = time.time()

    bpy.ops.wm.read_factory_settings(use_empty=True)
    g, bones = build_character(spec, args.style)
    low = to_object(g, spec, args.style, args.face)
    arm = P.build_armature(bones)
    low.parent = arm
    mod = low.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    report.update(rig="template", tris=P.tri_count(low.data), face=bool(args.face and os.path.exists(args.face)))
    P.log(f"personagem montado: {report['tris']} triângulos, {len(g.mat_names)} materiais")

    glb_path = os.path.join(out_dir, "model.glb")
    P.select_only([low, arm], arm)
    bpy.ops.export_scene.gltf(filepath=glb_path, export_format="GLB", use_selection=True, export_yup=True,
                              export_apply=False, export_animations=False)
    report["glb"] = "model.glb"

    P.setup_render(args.engine, cfg, args.device)
    stage = P.Stage()
    report["poses"] = {}
    for name in poses:
        t = time.time()
        pose = poses_lib[name]
        stage.clear()
        P.apply_pose(arm, pose.get("rotations", {}))
        co = P.evaluated_world_coords(low)
        arm.location.z -= float(co[:, 2].min())
        bpy.context.view_layer.update()
        if "seat" in pose.get("props", []):
            P.add_seat(stage, arm, theme)
        co = P.evaluated_world_coords(low)
        cam_cfg = pose.get("camera", {})
        out_w, out_h = P.OUTPUT_SIZES.get(tuple(cam_cfg.get("aspect", [3, 4])), (960, 1280))
        out_w, out_h = max(64, round(out_w * args.scale)), max(64, round(out_h * args.scale))
        center, view, dist, tan_v, tan_h, depth = P.frame_camera(stage, co, cam_cfg, out_w, out_h)
        P.build_scene(stage, theme, pose.get("background", "studio"), center, view, dist, tan_v, tan_h, depth)
        png = os.path.join(out_dir, "poses", f"{name}.png")
        P.render_to(png, out_w, out_h, cfg, out_dir)
        report["poses"][name] = f"poses/{name}.png"
        P.log(f"pose '{name}' renderizada em {time.time() - t:.1f}s")
    tmp = os.path.join(out_dir, "_render.png")
    if os.path.exists(tmp):
        os.remove(tmp)
    report["seconds"] = round(time.time() - t0, 2)


def main():
    args = parse_args()
    os.makedirs(args.out, exist_ok=True)
    report = {"style": args.style, "engine": args.engine, "mode": "template", "ok": False}
    code = 0
    try:
        run(args, report)
        report["ok"] = True
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        report["error"] = f"{type(e).__name__}: {e}"
        code = 1
    report["warnings"] = P.WARNINGS
    with open(os.path.join(args.out, "report.json"), "w") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    P.log(f"report: {json.dumps(report, ensure_ascii=False)}")
    sys.stdout.flush()
    os._exit(code)


if __name__ == "__main__":
    main()

"""
processar.py: estágio Blender do pipeline retrô (estilização, rigging, poses e render).

Uso:
    blender --background --factory-startup --python processar.py -- \
        --input mesh.glb --style ps1 --poses battle,victory --out DIR \
        [--engine cycles|eevee] [--device cpu|gpu] [--scale 1.0] [--front-axis -Y] [--skip-rig]

Saídas em DIR:
    model.glb            modelo estilizado e com esqueleto, em A-Pose (rest)
    poses/<pose>.png     um render por pose
    report.json          métricas, avisos e método de rigging usado

Etapas:
    1. Importa o .glb, junta as malhas e normaliza (1,8 m de altura, pés em z=0, frente para -Y).
    2. Ajusta um esqueleto humanoide (nomes no padrão Mixamo) às proporções da malha original.
    3. Decima até a contagem de triângulos do estilo, reduz a textura e aplica o shader do console.
    4. Xbox 360: faz o bake do normal map da malha original (alta) para a decimada.
    5. Rigging: pesos automáticos (heat) com fallback para pesos por proximidade.
    6. Exporta o .glb em A-Pose e renderiza cada pose de poses.json.

Se o rigging falhar, o script não aborta: renderiza o modelo sem pose e registra um aviso no report.
O orquestrador (modal_app.py) decide o que fazer.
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
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TARGET_HEIGHT = 1.8

# Presets de estilo (tabela da seção 3 do plano).
STYLES = {
    "ps1": {
        "target_tris": 600,  # faixa do plano: 300 a 800
        "texture": 128,  # 64 ou 128 px
        "interpolation": "Closest",  # filtro nearest: textura pixelada
        "texture_bits": 5,  # cor de 15 bits (5 bits por canal), como no PS1
        "smooth": False,  # flat shading
        "roughness": 1.0,
        "specular": 0.0,
        "emission": 0.2,  # aproxima a iluminação por vértice "chapada" do PS1
        "normal_map": False,
        "internal_scale": 0.25,  # render em baixa resolução...
        "upscale": "nearest",  # ...e ampliação sem suavizar
        "dither": True,  # dithering ordenado e cor de 15 bits no render
        "samples": 12,
        "filter_width": 0.01,  # sem anti-aliasing: serrilhado autêntico
    },
    "ps2": {
        "target_tris": 2800,  # faixa do plano: 1.500 a 3.500
        "texture": 512,
        "interpolation": "Linear",
        "texture_bits": None,
        "smooth": True,
        "roughness": 0.55,
        "specular": 0.35,
        "emission": 0.0,
        "normal_map": False,
        "internal_scale": 0.5,
        "upscale": "linear",
        "dither": False,
        "samples": 16,
        "filter_width": 1.0,
    },
    "xbox360": {
        "target_tris": 10000,  # faixa do plano: 6.000 a 12.000
        "texture": 1024,
        "interpolation": "Linear",
        "texture_bits": None,
        "smooth": True,
        "roughness": 0.45,
        "specular": 0.5,
        "emission": 0.0,
        "normal_map": True,  # bake da malha original da IA
        "internal_scale": 1.0,
        "upscale": None,
        "dither": False,
        "samples": 24,
        "filter_width": 1.5,
    },
}

# Cores temáticas de fundo e luz de recorte por console.
THEMES = {
    "ps1": {"bg1": (0.03, 0.02, 0.10), "bg2": (0.30, 0.08, 0.42), "accent": (1.0, 0.45, 0.2), "floor": (0.12, 0.10, 0.16)},
    "ps2": {"bg1": (0.01, 0.03, 0.09), "bg2": (0.08, 0.30, 0.60), "accent": (0.35, 0.7, 1.0), "floor": (0.10, 0.12, 0.16)},
    "xbox360": {"bg1": (0.01, 0.05, 0.01), "bg2": (0.25, 0.70, 0.12), "accent": (0.8, 1.0, 0.6), "floor": (0.12, 0.14, 0.12)},
}

OUTPUT_SIZES = {(3, 4): (960, 1280), (1, 1): (1024, 1024)}

WARNINGS = []


def log(msg):
    print(f"[processar] {msg}", flush=True)


def warn(msg):
    WARNINGS.append(msg)
    log(f"AVISO: {msg}")


# --------------------------------------------------------------------------------------
# Utilidades
# --------------------------------------------------------------------------------------


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Estágio Blender do pipeline retrô")
    p.add_argument("--input", required=True)
    p.add_argument("--style", required=True, choices=sorted(STYLES))
    p.add_argument("--poses", default="battle,victory,game_cover,menu_portrait")
    p.add_argument("--out", required=True)
    p.add_argument("--engine", default="cycles", choices=["cycles", "eevee"])
    p.add_argument("--device", default="cpu", choices=["cpu", "gpu"], help="dispositivo do Cycles")
    p.add_argument("--scale", type=float, default=1.0, help="multiplica a resolução de saída (testes rápidos)")
    p.add_argument("--front-axis", default="-Y", choices=["-Y", "+Y", "+X", "-X"])
    p.add_argument("--skip-rig", action="store_true")
    p.add_argument("--rig-method", default="auto", choices=["auto", "proximity"],
                   help="auto = heat weighting com fallback; proximity = força pesos por proximidade")
    return p.parse_args(argv)


def mesh_coords(me):
    a = np.empty(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def tri_count(me):
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def select_only(objs, active=None):
    bpy.context.view_layer.update()
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or (objs[0] if objs else None)


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def evaluated_world_coords(obj):
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    co = mesh_coords(me)
    ev.to_mesh_clear()
    mw = np.array(obj.matrix_world, dtype=np.float32)
    return co @ mw[:3, :3].T + mw[:3, 3]


# --------------------------------------------------------------------------------------
# 1. Importação e normalização
# --------------------------------------------------------------------------------------


def import_mesh(path, front_axis):
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError("o .glb de entrada não contém malhas")

    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
        for m in list(o.modifiers):
            o.modifiers.remove(m)
        if o.data.shape_keys:
            o.shape_key_clear()
        if o.data.users > 1:
            o.data = o.data.copy()
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix.Identity(4)

    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    if len(meshes) > 1:
        select_only(meshes, meshes[0])
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active or meshes[0]
    obj.name = "Character"

    # O glTF duplica vértices nas costuras de UV/normal: a malha vira ilhas soltas e a decimação
    # destrói braços e cabeça. Fundir vértices coincidentes reconecta a topologia (UV é por loop e
    # é preservado).
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    n0 = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5 * max(obj.dimensions))
    bm.to_mesh(obj.data)
    log(f"vértices fundidos: {n0} -> {len(bm.verts)}")
    bm.free()

    # Normais customizadas do glTF atrapalham o shading depois da decimação.
    try:
        select_only([obj])
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    except RuntimeError:
        pass

    rot = {"-Y": 0.0, "+Y": 180.0, "+X": -90.0, "-X": 90.0}[front_axis]
    if rot:
        obj.data.transform(Matrix.Rotation(math.radians(rot), 4, "Z"))

    co = mesh_coords(obj.data)
    mn, mx = co.min(0), co.max(0)
    height = float(mx[2] - mn[2])
    if height <= 1e-6:
        raise RuntimeError("malha sem altura (degenerada)")
    s = TARGET_HEIGHT / height
    obj.data.transform(
        Matrix.Scale(s, 4)
        @ Matrix.Translation((-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2]))
    )
    obj.data.update()
    return obj


# --------------------------------------------------------------------------------------
# 2. Ajuste do esqueleto às proporções da malha
# --------------------------------------------------------------------------------------


def fit_skeleton(co):
    """Retorna [(nome, cabeça, cauda, pai)] em ordem hierárquica, em A-Pose, ajustado à malha."""
    H = float(co[:, 2].max())

    def band(z0, z1, max_abs_x=None):
        m = (co[:, 2] >= z0 * H) & (co[:, 2] < z1 * H)
        if max_abs_x is not None:
            m &= np.abs(co[:, 0]) < max_abs_x * H
        return co[m]

    torso = band(0.45, 0.80, 0.15)
    cy = float(np.median(torso[:, 1])) if len(torso) else 0.0

    # Pescoço: ponto mais estreito entre o peito e a cabeça.
    best = None
    for z0 in np.linspace(0.74, 0.93, 20):
        b = band(z0, z0 + 0.012, 0.18)
        if len(b) < 5:
            continue
        w = float(np.percentile(np.abs(b[:, 0]), 95))
        if best is None or w < best[0]:
            best = (w, z0 + 0.006)
    neck_z = float(np.clip((best[1] if best else 0.86) * H, 0.72 * H, 0.93 * H))

    # Virilha: primeiro vão entre as pernas (sem vértices perto de x=0) subindo a partir das canelas.
    crotch, gap = None, False
    for z0 in np.arange(0.10, 0.65, 0.01):
        b = band(z0, z0 + 0.01)
        if len(b) == 0:
            continue
        center = b[np.abs(b[:, 0]) < 0.012 * H]
        if len(center) == 0:
            crotch, gap = z0 + 0.01, True
        elif gap:
            break
    hip_z = float(np.clip(((crotch if crotch else 0.44) + 0.035) * H, 0.30 * H, 0.62 * H))
    shoulder_z = max(neck_z - 0.05 * H, hip_z + 0.15 * H)

    waist = band((hip_z / H) + 0.05, (hip_z / H) + 0.12, 0.25)
    w_waist = float(np.percentile(np.abs(waist[:, 0]), 95)) if len(waist) else 0.08 * H
    sx = float(np.clip(1.35 * w_waist, 0.07 * H, 0.15 * H))

    bones = []
    spine0 = hip_z + 0.05 * H
    step = (shoulder_z - spine0) / 3.0
    bones.append(("Hips", (0, cy, hip_z), (0, cy, spine0), None))
    bones.append(("Spine", (0, cy, spine0), (0, cy, spine0 + step), "Hips"))
    bones.append(("Spine1", (0, cy, spine0 + step), (0, cy, spine0 + 2 * step), "Spine"))
    bones.append(("Spine2", (0, cy, spine0 + 2 * step), (0, cy, shoulder_z), "Spine1"))
    head_base = neck_z + 0.02 * H
    bones.append(("Neck", (0, cy, shoulder_z), (0, cy, head_base), "Spine2"))
    bones.append(("Head", (0, cy, head_base), (0, cy, H), "Neck"))

    for side, s in (("Left", 1.0), ("Right", -1.0)):
        joint = np.array([s * sx, cy, shoulder_z - 0.015 * H])
        cand = co[(s * co[:, 0] > sx + 0.04 * H) & (co[:, 2] > hip_z - 0.15 * H)]
        direction, length = None, 0.42 * H
        if len(cand) > 20:
            d = cand - joint
            dist = np.linalg.norm(d, axis=1)
            i = int(np.argmax(dist))
            L = float(dist[i])
            dvec = d[i] / max(L, 1e-6)
            below = math.degrees(math.atan2(-dvec[2], abs(dvec[0])))
            if -15.0 <= below <= 75.0 and 0.22 * H <= L <= 0.6 * H:
                direction, length = dvec, L
            else:
                warn(f"braço {side}: direção/comprimento fora do esperado ({below:.0f}°, {L / H:.2f}H); usando A-Pose padrão")
        if direction is None:
            direction = np.array([s * math.cos(math.radians(45)), 0.0, -math.sin(math.radians(45))])
        elbow = joint + direction * length * 0.42
        wrist = joint + direction * length * 0.78
        tip = joint + direction * length
        bones.append((f"{side}Shoulder", (s * 0.025 * H, cy, shoulder_z), tuple(joint), "Spine2"))
        bones.append((f"{side}Arm", tuple(joint), tuple(elbow), f"{side}Shoulder"))
        bones.append((f"{side}ForeArm", tuple(elbow), tuple(wrist), f"{side}Arm"))
        bones.append((f"{side}Hand", tuple(wrist), tuple(tip), f"{side}ForeArm"))

        leg = co[(s * co[:, 0] > 0.01 * H) & (co[:, 2] > 0.10 * H) & (co[:, 2] < hip_z - 0.05 * H)]
        lx = float(np.clip(np.median(np.abs(leg[:, 0])), 0.03 * H, 0.16 * H)) if len(leg) else 0.06 * H
        ly = float(np.median(leg[:, 1])) if len(leg) else cy
        foot = co[(s * co[:, 0] > 0.0) & (co[:, 2] < 0.06 * H)]
        ax = float(np.clip(np.median(np.abs(foot[:, 0])), 0.02 * H, 0.2 * H)) if len(foot) else lx
        toe_y = float(foot[:, 1].min()) if len(foot) else ly - 0.12 * H
        toe_y = min(toe_y, ly - 0.04 * H)
        ankle_z = 0.045 * H
        knee = (s * lx, ly - 0.01 * H, ankle_z + (hip_z - ankle_z) * 0.48)
        ankle = (s * ax, ly, ankle_z)
        toe_base = (s * ax, ly + (toe_y - ly) * 0.6, 0.015 * H)
        toe_end = (s * ax, toe_y, 0.015 * H)
        bones.append((f"{side}UpLeg", (s * lx, cy, hip_z), knee, "Hips"))
        bones.append((f"{side}Leg", knee, ankle, f"{side}UpLeg"))
        bones.append((f"{side}Foot", ankle, toe_base, f"{side}Leg"))
        bones.append((f"{side}ToeBase", toe_base, toe_end, f"{side}Foot"))

    return bones


def build_armature(bones):
    data = bpy.data.armatures.new("Armature")
    arm = bpy.data.objects.new("Armature", data)
    bpy.context.scene.collection.objects.link(arm)
    select_only([arm])
    bpy.ops.object.mode_set(mode="EDIT")
    for name, head, tail, parent in bones:
        eb = data.edit_bones.new(name)
        eb.head = Vector(head)
        eb.tail = Vector(tail)
        if (eb.tail - eb.head).length < 1e-3:
            eb.tail = eb.head + Vector((0, 0, 0.02))
        eb.roll = 0.0
        if parent:
            eb.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


# --------------------------------------------------------------------------------------
# 3. Decimação, texturas e shader por estilo
# --------------------------------------------------------------------------------------


def decimate(obj, target):
    before = tri_count(obj.data)
    if before <= target:
        return before, before
    mod = obj.modifiers.new("Decimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = target / before
    mod.use_collapse_triangulate = True
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    new = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    old = obj.data
    obj.modifiers.remove(mod)
    obj.data = new
    bpy.data.meshes.remove(old)
    return before, tri_count(obj.data)


def resize_image(img, res, bits, cache):
    key = (img.name, res, bits)
    if key in cache:
        return cache[key]
    w, h = img.size
    if w == 0 or h == 0:
        warn(f"textura '{img.name}' sem pixels; mantida como está")
        return img
    k = res / max(w, h)
    nw, nh = max(1, round(w * k)), max(1, round(h * k))
    tmp = img.copy()
    tmp.scale(nw, nh)
    px = np.empty(nw * nh * 4, dtype=np.float32)
    tmp.pixels.foreach_get(px)
    bpy.data.images.remove(tmp)
    if bits:
        levels = 2 ** bits - 1
        px = px.reshape(-1, 4)
        px[:, :3] = np.round(px[:, :3] * levels) / levels
        px = px.ravel()
    new = bpy.data.images.new(f"{img.name}_{res}", nw, nh, alpha=True)
    new.pixels.foreach_set(px)
    try:
        new.pack()
    except RuntimeError as e:
        warn(f"não foi possível empacotar a textura reduzida: {e}")
    cache[key] = new
    return new


def find_principled(nt):
    for n in nt.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None) or nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return bsdf


def style_materials(obj, cfg):
    me = obj.data
    if not me.materials:
        mat = bpy.data.materials.new("Default")
        mat.use_nodes = True
        me.materials.append(mat)

    cache = {}
    for i, mat in enumerate(me.materials):
        if mat is None:
            continue
        mat = mat.copy()
        me.materials[i] = mat
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = find_principled(nt)

        for node in list(nt.nodes):
            if node.type != "TEX_IMAGE" or node.image is None:
                continue
            if node.image.colorspace_settings.name != "sRGB":
                # mapas de dados (normal, metallic/roughness) da IA: descartados, o estilo define os seus
                nt.nodes.remove(node)
                continue
            node.image = resize_image(node.image, cfg["texture"], cfg["texture_bits"], cache)
            node.interpolation = cfg["interpolation"]

        for socket in ("Normal", "Roughness", "Metallic"):
            for link in list(bsdf.inputs[socket].links):
                nt.links.remove(link)
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = cfg["roughness"]
        bsdf.inputs["Specular IOR Level"].default_value = cfg["specular"]

        if cfg["emission"] > 0:
            base_links = bsdf.inputs["Base Color"].links
            if base_links:
                nt.links.new(base_links[0].from_socket, bsdf.inputs["Emission Color"])
            else:
                bsdf.inputs["Emission Color"].default_value = bsdf.inputs["Base Color"].default_value
            bsdf.inputs["Emission Strength"].default_value = cfg["emission"]
        else:
            bsdf.inputs["Emission Strength"].default_value = 0.0

    n = len(me.polygons)
    me.polygons.foreach_set("use_smooth", [cfg["smooth"]] * n)
    me.update()


def bake_normal_map(low, high, res):
    if not low.data.uv_layers:
        warn("malha sem UV: bake de normal map ignorado")
        return False
    scene = bpy.context.scene
    prev_engine = scene.render.engine
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1

    img = bpy.data.images.new("NormalBake", res, res, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.generated_color = (0.5, 0.5, 1.0, 1.0)

    targets = []
    for mat in low.data.materials:
        if mat is None:
            continue
        nt = mat.node_tree
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.interpolation = "Linear"
        nt.nodes.active = node
        targets.append((nt, node))

    high.hide_set(False)
    high.hide_render = False
    select_only([high, low], low)
    t = time.time()
    bpy.ops.object.bake(
        type="NORMAL",
        normal_space="TANGENT",
        use_selected_to_active=True,
        cage_extrusion=0.015,
        max_ray_distance=0.06,
        margin=4,
        use_clear=True,
    )
    log(f"bake do normal map {res}px em {time.time() - t:.1f}s")

    for nt, node in targets:
        bsdf = find_principled(nt)
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(node.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    try:
        img.pack()
    except RuntimeError as e:
        warn(f"não foi possível empacotar o normal map: {e}")
    scene.render.engine = prev_engine
    return True


# --------------------------------------------------------------------------------------
# 5. Rigging
# --------------------------------------------------------------------------------------


def unweighted_fraction(obj):
    me = obj.data
    if not len(me.vertices):
        return 1.0
    missing = sum(1 for v in me.vertices if not any(g.weight > 1e-3 for g in v.groups))
    return missing / len(me.vertices)


def proximity_weights(obj, arm):
    """Pesos pela distância de cada vértice aos 2 ossos mais próximos (sem cruzar os lados)."""
    co = mesh_coords(obj.data)
    bones = [b for b in arm.data.bones if b.use_deform]
    D = np.empty((len(co), len(bones)), dtype=np.float32)
    side_tol = 0.02 * TARGET_HEIGHT
    for j, b in enumerate(bones):
        h, t = np.array(b.head_local), np.array(b.tail_local)
        seg = t - h
        tt = np.clip(((co - h) @ seg) / max(float(seg @ seg), 1e-9), 0.0, 1.0)
        D[:, j] = np.linalg.norm(co - (h + tt[:, None] * seg), axis=1)
        if b.name.startswith("Left"):
            D[co[:, 0] < -side_tol, j] = np.inf
        elif b.name.startswith("Right"):
            D[co[:, 0] > side_tol, j] = np.inf
    W = 1.0 / (D + 1e-4) ** 4
    top = np.argsort(-W, axis=1)[:, :2]
    topw = np.take_along_axis(W, top, axis=1)
    topw /= np.maximum(topw.sum(axis=1, keepdims=True), 1e-12)

    obj.vertex_groups.clear()
    groups = [obj.vertex_groups.new(name=b.name) for b in bones]
    for i in range(len(co)):
        for k in range(2):
            w = float(topw[i, k])
            if w > 1e-3:
                groups[top[i, k]].add([i], w, "REPLACE")


def rig(low, arm, force_proximity=False):
    """Retorna o método usado: heat | proximity."""
    method = "proximity" if force_proximity else "heat"
    if method == "heat":
        try:
            select_only([low, arm], arm)
            bpy.ops.object.parent_set(type="ARMATURE_AUTO")
            frac = unweighted_fraction(low)
            if frac > 0.02:
                warn(f"heat weighting deixou {frac:.1%} dos vértices sem peso; usando pesos por proximidade")
                method = "proximity"
        except RuntimeError as e:
            warn(f"parent com pesos automáticos falhou ({e}); usando pesos por proximidade")
            method = "proximity"

    if method == "proximity":
        mw = low.matrix_world.copy()
        low.parent = arm
        low.matrix_parent_inverse = arm.matrix_world.inverted()
        low.matrix_world = mw
        if not any(m.type == "ARMATURE" for m in low.modifiers):
            mod = low.modifiers.new("Armature", "ARMATURE")
            mod.object = arm
        proximity_weights(low, arm)
    return method


# --------------------------------------------------------------------------------------
# 6. Poses, cena e render
# --------------------------------------------------------------------------------------


def apply_pose(arm, rotations):
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    arm.location = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()

    def depth(pb):
        d, p = 0, pb.parent
        while p:
            d, p = d + 1, p.parent
        return d

    for pb in sorted(arm.pose.bones, key=depth):
        steps = rotations.get(pb.name)
        if not steps:
            continue
        R = Matrix.Identity(3)
        for axis, deg in steps:
            R = Matrix.Rotation(math.radians(deg), 3, axis.upper()) @ R
        M = pb.matrix.copy()
        head = M.translation.copy()
        pb.matrix = Matrix.Translation(head) @ R.to_4x4() @ Matrix.Translation(-head) @ M
        bpy.context.view_layer.update()
    unknown = set(rotations) - {pb.name for pb in arm.pose.bones}
    if unknown:
        warn(f"poses.json cita ossos inexistentes: {sorted(unknown)}")


class Stage:
    """Objetos temporários de cada render (câmera, luzes, fundo e adereços)."""

    def __init__(self):
        self.coll = bpy.data.collections.new("Stage")
        bpy.context.scene.collection.children.link(self.coll)

    def add(self, name, data):
        obj = bpy.data.objects.new(name, data)
        self.coll.objects.link(obj)
        return obj

    def clear(self):
        for o in list(self.coll.objects):
            data = o.data
            bpy.data.objects.remove(o, do_unlink=True)
            if data is not None and data.users == 0:
                if isinstance(data, bpy.types.Mesh):
                    bpy.data.meshes.remove(data)
                elif isinstance(data, bpy.types.Light):
                    bpy.data.lights.remove(data)
                elif isinstance(data, bpy.types.Camera):
                    bpy.data.cameras.remove(data)

    def plane(self, name):
        me = bpy.data.meshes.new(name)
        me.from_pydata([(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [], [(0, 1, 2, 3)])
        uv = me.uv_layers.new()
        for loop, coord in zip(uv.data, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop.uv = coord
        return self.add(name, me)

    def cube(self, name):
        me = bpy.data.meshes.new(name)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bm.to_mesh(me)
        bm.free()
        return self.add(name, me)

    def light(self, name, kind, power, color, size, location, target):
        data = bpy.data.lights.new(name, kind)
        data.energy = power
        data.color = color
        if kind == "AREA":
            data.size = size
        obj = self.add(name, data)
        obj.location = location
        look_at(obj, target)
        return obj


_material_cache = {}


def flat_material(name, color, roughness=0.8):
    mat = _material_cache.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = find_principled(mat.node_tree)
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    _material_cache[name] = mat
    return mat


def backdrop_material(kind, theme):
    key = f"Backdrop_{kind}"
    if key in _material_cache:
        return _material_cache[key]
    mat = bpy.data.materials.new(key)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    tex = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tex.outputs["UV"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Y"], ramp.inputs["Fac"])
    els = ramp.color_ramp.elements
    els[0].color = (*theme["bg1"], 1.0)
    els[1].color = (*theme["bg2"], 1.0)

    if kind == "cover":
        # gradiente forte com faixa de destaque na cor do console
        els[0].position = 0.15
        mid = els.new(0.55)
        mid.color = (*theme["accent"], 1.0)
        els[1].position = 0.95
        nt.links.new(ramp.outputs["Color"], emit.inputs["Color"])
        emit.inputs["Strength"].default_value = 1.2
    elif kind == "menu":
        # xadrez discreto: lembra os menus de seleção de personagem
        checker = nt.nodes.new("ShaderNodeTexChecker")
        checker.inputs["Scale"].default_value = 14.0
        checker.inputs["Color1"].default_value = (1, 1, 1, 1)
        checker.inputs["Color2"].default_value = (0.72, 0.72, 0.72, 1)
        nt.links.new(tex.outputs["UV"], checker.inputs["Vector"])
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        nt.links.new(ramp.outputs["Color"], mix.inputs["A"])
        nt.links.new(checker.outputs["Color"], mix.inputs["B"])
        nt.links.new(mix.outputs["Result"], emit.inputs["Color"])
        emit.inputs["Strength"].default_value = 1.0
    else:
        nt.links.new(ramp.outputs["Color"], emit.inputs["Color"])
        emit.inputs["Strength"].default_value = 0.9
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    _material_cache[key] = mat
    return mat


def enable_gpu():
    """Liga o Cycles na GPU NVIDIA (OptiX, senão CUDA). Retorna False se não houver GPU."""
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.refresh_devices()
        gpus = [d for d in prefs.devices if d.type == kind]
        if gpus:
            for d in prefs.devices:
                d.use = d.type == kind
            log(f"Cycles na GPU via {kind}: {[d.name for d in gpus]}")
            return True
    return False


def setup_render(engine, cfg, device="cpu"):
    sc = bpy.context.scene
    if engine == "eevee":
        try:
            sc.render.engine = "BLENDER_EEVEE_NEXT"
        except TypeError:
            sc.render.engine = "BLENDER_EEVEE"
        sc.eevee.taa_render_samples = max(8, cfg["samples"])
    else:
        sc.render.engine = "CYCLES"
        sc.cycles.device = "CPU"
        if device == "gpu":
            if enable_gpu():
                sc.cycles.device = "GPU"
            else:
                warn("--device gpu pedido, mas nenhuma GPU NVIDIA foi encontrada; usando CPU")
        sc.cycles.samples = cfg["samples"]
        sc.cycles.use_denoising = True
        try:
            sc.cycles.denoiser = "OPENIMAGEDENOISE"
        except TypeError:
            pass
        sc.cycles.max_bounces = 4
        sc.cycles.filter_width = cfg["filter_width"]
    sc.render.film_transparent = False
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"

    world = sc.world or bpy.data.worlds.new("World")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Strength"].default_value = 0.25


BAYER4 = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]], dtype=np.float32)


def dither_quantize(rgb, bits):
    h, w, _ = rgb.shape
    levels = 2 ** bits - 1
    thr = np.tile(BAYER4, (h // 4 + 1, w // 4 + 1))[:h, :w][..., None]
    return np.clip(np.floor(rgb * levels + (thr + 0.5) / 16.0), 0, levels) / levels


def render_to(path, out_w, out_h, cfg, tmp_dir):
    sc = bpy.context.scene
    k = cfg["internal_scale"]
    iw, ih = max(16, round(out_w * k)), max(16, round(out_h * k))
    sc.render.resolution_x, sc.render.resolution_y = iw, ih
    tmp = os.path.join(tmp_dir, "_render.png")
    sc.render.filepath = tmp
    bpy.ops.render.render(write_still=True)

    img = bpy.data.images.load(tmp, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    a = px.reshape(h, w, 4)
    a[..., 3] = 1.0
    if cfg["dither"]:
        a[..., :3] = dither_quantize(a[..., :3], 5)

    if cfg["upscale"] == "nearest":
        fy, fx = max(1, round(out_h / h)), max(1, round(out_w / w))
        a = np.repeat(np.repeat(a, fy, axis=0), fx, axis=1)
        h, w = a.shape[:2]

    out = bpy.data.images.new("_out", w, h, alpha=False)
    out.pixels.foreach_set(np.ascontiguousarray(a).ravel())
    if cfg["upscale"] == "linear" and (w, h) != (out_w, out_h):
        out.scale(out_w, out_h)
    out.filepath_raw = path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)


def frame_camera(stage, co, cam_cfg, out_w, out_h):
    shot = cam_cfg.get("shot", "full")
    yaw = math.radians(cam_cfg.get("yaw", 0))
    pitch = math.radians(cam_cfg.get("pitch", 0))
    lens = cam_cfg.get("lens", 50)

    if shot == "bust":
        zmax = co[:, 2].max()
        sel = co[co[:, 2] >= zmax - 0.40 * TARGET_HEIGHT]
        x_lo, x_hi = np.percentile(sel[:, 0], [3, 97])
        y_lo, y_hi = np.percentile(sel[:, 1], [3, 97])
        mn = np.array([x_lo, y_lo, sel[:, 2].min()])
        mx = np.array([x_hi, y_hi, zmax])
        margin = 1.18
    else:
        mn, mx = co.min(0), co.max(0)
        margin = 1.10
    center = (mn + mx) / 2
    half = (mx - mn) / 2
    hw = math.hypot(half[0] * math.cos(yaw), half[1] * math.sin(yaw)) + abs(half[1] * math.cos(yaw)) * 0.15
    hz = half[2]
    depth = max(half[0], half[1])

    cam_data = bpy.data.cameras.new("Camera")
    cam_data.sensor_fit = "VERTICAL"
    cam_data.sensor_height = 24.0
    cam_data.lens = lens
    cam_data.clip_end = 200.0
    tan_v = 12.0 / lens
    tan_h = tan_v * out_w / out_h
    dist = max(hz / tan_v, hw / tan_h) * margin + depth

    view = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    cam = stage.add("Camera", cam_data)
    cam.location = Vector(center) + view * dist
    look_at(cam, center)
    bpy.context.scene.camera = cam
    return Vector(center), view, dist, tan_v, tan_h, depth


def build_scene(stage, theme, background, center, view, dist, tan_v, tan_h, depth):
    # chão
    floor = stage.plane("Floor")
    floor.scale = (30, 30, 1)
    floor.data.materials.append(flat_material("Floor", theme["floor"], 0.85))

    # fundo voltado para a câmera, atrás do personagem
    back = depth + 1.6
    total = dist + back
    bd = stage.plane("Backdrop")
    bd.location = center - view * back
    bd.rotation_euler = view.to_track_quat("Z", "Y").to_euler()
    bd.scale = (total * tan_h * 1.4, total * tan_v * 1.4, 1)
    bd.data.materials.append(backdrop_material(background, theme))

    # iluminação de três pontos
    def around(yaw_off, elev, r):
        base = math.atan2(view.x, -view.y)
        a, e = base + math.radians(yaw_off), math.radians(elev)
        return center + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * r

    key_power = 320 if background == "cover" else 240
    stage.light("Key", "AREA", key_power, (1.0, 0.96, 0.9), 2.5, around(35, 35, 4.0), center)
    stage.light("Fill", "AREA", 90, (0.85, 0.9, 1.0), 4.0, around(-55, 15, 4.0), center)
    rim_power = 600 if background == "cover" else 300
    stage.light("Rim", "AREA", rim_power, theme["accent"], 1.5, around(165, 40, 3.5), center + Vector((0, 0, 0.3)))


def add_seat(stage, arm, theme):
    hips = arm.matrix_world @ arm.pose.bones["Hips"].head
    top = max(0.15, hips.z - 0.07 * TARGET_HEIGHT)
    seat = stage.cube("Seat")
    seat.scale = (0.5, 0.42, top)
    seat.location = (hips.x, hips.y + 0.08, top / 2)
    seat.data.materials.append(flat_material("Seat", tuple(c * 0.6 for c in theme["accent"]), 0.6))


# --------------------------------------------------------------------------------------
# Execução
# --------------------------------------------------------------------------------------


def run(args, report):
    cfg = STYLES[args.style]
    theme = THEMES[args.style]
    poses_lib = json.load(open(os.path.join(HERE, "poses.json")))["poses"]
    poses = [p.strip() for p in args.poses.split(",") if p.strip()]
    unknown = [p for p in poses if p not in poses_lib]
    if unknown:
        raise ValueError(f"poses desconhecidas: {unknown}")

    out_dir = os.path.abspath(args.out)
    os.makedirs(os.path.join(out_dir, "poses"), exist_ok=True)
    t0 = time.time()

    bpy.ops.wm.read_factory_settings(use_empty=True)
    high = import_mesh(os.path.abspath(args.input), args.front_axis)
    high.name = "HighPoly"
    report["input_tris"] = tri_count(high.data)
    co_high = mesh_coords(high.data)

    low = high.copy()
    low.data = high.data.copy()
    low.name = "Character"
    bpy.context.scene.collection.objects.link(low)

    before, after = decimate(low, cfg["target_tris"])
    report["tris"] = after
    log(f"decimação: {before} -> {after} triângulos")
    style_materials(low, cfg)

    if cfg["normal_map"]:
        report["normal_map"] = bake_normal_map(low, high, cfg["texture"])

    bpy.data.objects.remove(high, do_unlink=True)

    arm = None
    report["rig"] = "none"
    if not args.skip_rig:
        try:
            arm = build_armature(fit_skeleton(co_high))
            report["rig"] = rig(low, arm, force_proximity=args.rig_method == "proximity")
        except Exception as e:  # o rig nunca derruba o estágio
            warn(f"rigging falhou: {e!r}; renderizando sem pose")
            traceback.print_exc()
            if arm is not None:
                bpy.data.objects.remove(arm, do_unlink=True)
            arm = None
            low.parent = None
            for m in list(low.modifiers):
                low.modifiers.remove(m)
            report["rig"] = "failed"

    # exporta em rest pose (A-Pose)
    glb_path = os.path.join(out_dir, "model.glb")
    select_only([o for o in (low, arm) if o is not None], arm or low)
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_animations=False,
    )
    report["glb"] = "model.glb"
    log(f"glb exportado ({os.path.getsize(glb_path) / 1024:.0f} KB)")

    setup_render(args.engine, cfg, args.device)
    stage = Stage()
    report["poses"] = {}
    for name in poses:
        t = time.time()
        pose = poses_lib[name]
        stage.clear()
        if arm is not None:
            apply_pose(arm, pose.get("rotations", {}))
            co = evaluated_world_coords(low)
            arm.location.z -= float(co[:, 2].min())  # apoia os pés no chão
            bpy.context.view_layer.update()
            if "seat" in pose.get("props", []):
                add_seat(stage, arm, theme)
        co = evaluated_world_coords(low)

        cam_cfg = pose.get("camera", {})
        aspect = tuple(cam_cfg.get("aspect", [3, 4]))
        out_w, out_h = OUTPUT_SIZES.get(aspect, (960, 1280))
        out_w, out_h = max(64, round(out_w * args.scale)), max(64, round(out_h * args.scale))
        center, view, dist, tan_v, tan_h, depth = frame_camera(stage, co, cam_cfg, out_w, out_h)
        build_scene(stage, theme, pose.get("background", "studio"), center, view, dist, tan_v, tan_h, depth)

        png = os.path.join(out_dir, "poses", f"{name}.png")
        render_to(png, out_w, out_h, cfg, out_dir)
        report["poses"][name] = f"poses/{name}.png"
        log(f"pose '{name}' renderizada em {time.time() - t:.1f}s")

    tmp = os.path.join(out_dir, "_render.png")
    if os.path.exists(tmp):
        os.remove(tmp)
    report["seconds"] = round(time.time() - t0, 2)


def main():
    args = parse_args()
    os.makedirs(args.out, exist_ok=True)
    report = {"style": args.style, "engine": args.engine, "ok": False}
    code = 0
    try:
        run(args, report)
        report["ok"] = True
    except Exception as e:
        traceback.print_exc()
        report["error"] = f"{type(e).__name__}: {e}"
        code = 1
    report["warnings"] = WARNINGS
    with open(os.path.join(args.out, "report.json"), "w") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
    log(f"report: {json.dumps(report, ensure_ascii=False)}")
    sys.stdout.flush()
    # os._exit evita que o Blender trate o código de saída à sua maneira em --background
    os._exit(code)


if __name__ == "__main__":
    main()

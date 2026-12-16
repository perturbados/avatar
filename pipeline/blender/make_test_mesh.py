"""
make_test_mesh.py: gera um humanoide de teste parecido com a saída do Hunyuan3D-2
(malha única e densa, em A-Pose, com UV e textura de cor), para testar processar.py sem GPU.

Uso:
    blender --background --factory-startup --python make_test_mesh.py -- --out teste.glb
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = os.path.abspath(argv[argv.index("--out") + 1] if "--out" in argv else "test_character.glb")

bpy.ops.wm.read_factory_settings(use_empty=True)
bm = bmesh.new()


def add_cube(size, loc):
    m = Matrix.Translation(loc) @ Matrix.Diagonal((*size, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def add_sphere(r, loc, scale=(1, 1, 1)):
    m = Matrix.Translation(loc) @ Matrix.Diagonal((r * scale[0], r * scale[1], r * scale[2], 1.0))
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=1.0, matrix=m)


def add_limb(a, b, r1, r2):
    a, b = Vector(a), Vector(b)
    d = b - a
    rot = d.to_track_quat("Z", "Y").to_matrix().to_4x4()
    m = Matrix.Translation((a + b) / 2) @ rot
    bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=r1, radius2=r2, depth=d.length, matrix=m)


# corpo em A-Pose (~1,7 m), olhando para -Y
add_cube((0.36, 0.22, 0.50), (0, 0, 1.17))  # tronco
add_cube((0.34, 0.22, 0.20), (0, 0, 0.88))  # quadril
add_limb((0, 0, 1.40), (0, 0, 1.50), 0.055, 0.05)  # pescoço
add_sphere(0.12, (0, -0.01, 1.60), (0.9, 1.0, 1.1))  # cabeça
add_sphere(0.05, (0, -0.12, 1.60))  # nariz (marca a frente)
for s in (1, -1):
    sh = Vector((s * 0.19, 0, 1.38))
    d = Vector((s * math.cos(math.radians(45)), 0, -math.sin(math.radians(45))))
    elbow = sh + d * 0.28
    wrist = elbow + d * 0.26
    add_sphere(0.07, sh)
    add_limb(sh, elbow, 0.055, 0.045)
    add_limb(elbow, wrist, 0.045, 0.038)
    add_sphere(0.055, wrist + d * 0.05, (1, 0.6, 1.3))
    add_limb((s * 0.10, 0, 0.86), (s * 0.10, 0, 0.47), 0.085, 0.065)  # coxa
    add_limb((s * 0.10, 0, 0.47), (s * 0.11, 0, 0.09), 0.062, 0.048)  # canela
    add_cube((0.11, 0.26, 0.08), (s * 0.11, -0.05, 0.04))  # pé

me = bpy.data.meshes.new("Body")
bm.to_mesh(me)
bm.free()
obj = bpy.data.objects.new("Body", me)
bpy.context.scene.collection.objects.link(obj)
bpy.context.view_layer.objects.active = obj
obj.select_set(True)

# remesh por voxel: une as peças numa malha densa e contínua, como a saída de uma IA
mod = obj.modifiers.new("Remesh", "REMESH")
mod.mode = "VOXEL"
mod.voxel_size = 0.012
bpy.ops.object.modifier_apply(modifier=mod.name)
print(f"[make_test_mesh] {len(me.polygons)} faces após remesh", flush=True)

bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(island_margin=0.002)
bpy.ops.object.mode_set(mode="OBJECT")

# cores por região: pele, camisa, calça, sapato, olhos
co = np.empty(len(me.vertices) * 3, dtype=np.float32)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
x, y, z = co[:, 0], co[:, 1], co[:, 2]
col = np.tile(np.array([0.85, 0.15, 0.12, 1.0], dtype=np.float32), (len(co), 1))  # camisa vermelha
col[z < 0.92] = (0.12, 0.18, 0.45, 1.0)  # calça azul
col[z < 0.09] = (0.08, 0.06, 0.05, 1.0)  # sapato
col[(np.abs(x) > 0.47)] = (0.93, 0.72, 0.58, 1.0)  # mãos
col[z > 1.42] = (0.93, 0.72, 0.58, 1.0)  # pescoço e cabeça
col[z > 1.69] = (0.20, 0.12, 0.06, 1.0)  # cabelo
eyes = (z > 1.60) & (z < 1.65) & (np.abs(np.abs(x) - 0.045) < 0.02) & (y < -0.08)
col[eyes] = (0.05, 0.05, 0.08, 1.0)
attr = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
attr.data.foreach_set("color", col.ravel())

# bake da cor para uma textura (o Hunyuan3D-2 entrega base color em imagem)
img = bpy.data.images.new("BaseColor", 1024, 1024)
mat = bpy.data.materials.new("Body")
mat.use_nodes = True
nt = mat.node_tree
nt.nodes.clear()
out_node = nt.nodes.new("ShaderNodeOutputMaterial")
emit = nt.nodes.new("ShaderNodeEmission")
attr_node = nt.nodes.new("ShaderNodeVertexColor")
attr_node.layer_name = "Col"
nt.links.new(attr_node.outputs["Color"], emit.inputs["Color"])
nt.links.new(emit.outputs["Emission"], out_node.inputs["Surface"])
tex = nt.nodes.new("ShaderNodeTexImage")
tex.image = img
nt.nodes.active = tex
me.materials.append(mat)

sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.samples = 1
bpy.ops.object.bake(type="EMIT", margin=4)
img.pack()

nt.nodes.remove(emit)
nt.nodes.remove(attr_node)
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
me.color_attributes.remove(me.color_attributes["Col"])

bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_selection=True, export_yup=True)
print(f"[make_test_mesh] salvo em {out}", flush=True)

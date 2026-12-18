import fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

const DIR = `/tmp/retro-avatar-test-3d-${process.pid}`;
beforeAll(() => {
  process.env.APP_SECRET = "test-app-secret-0123456789";
  process.env.DATA_DIR = DIR;
  fs.rmSync(DIR, { recursive: true, force: true });
});

/** Boneco mínimo no formato do Tripo: BoneRoot > Hip > Spine > Head, com a pose inicial `rest` de cada osso. */
async function skeleton(rest: Record<string, number[]>, hipY: number, anim?: Record<string, number[][]>) {
  const { writeGlb, addAccessor } = await import("@/lib/glb");
  const names = ["BoneRoot", "Hip", "Spine", "Head"];
  const g = {
    json: {
      asset: { version: "2.0" },
      nodes: names.map((name, i) => ({
        name,
        rotation: rest[name],
        translation: name === "Hip" ? [0, hipY, 0] : [0, 0.3, 0],
        ...(i < names.length - 1 ? { children: [i + 1] } : {}),
      })),
      skins: [{ joints: [1, 2, 3] }],
      accessors: [],
      bufferViews: [],
      buffers: [{ byteLength: 0 }],
    },
    bin: Buffer.alloc(0),
  } as unknown as import("@/lib/glb").Glb;
  if (anim) {
    const F = Object.values(anim)[0].length;
    const input = addAccessor(g, new Float32Array([...Array(F).keys()].map((f) => f / 30)), "SCALAR", true);
    g.json.animations = [{ name: "teste", samplers: [], channels: [] }];
    for (const [name, frames] of Object.entries(anim)) {
      const out = addAccessor(g, new Float32Array(frames.flat()), "VEC4");
      g.json.animations[0].samplers.push({ input, output: out });
      g.json.animations[0].channels.push({ sampler: g.json.animations[0].samplers.length - 1, target: { node: names.indexOf(name), path: "rotation" } });
    }
  }
  return writeGlb(g);
}

const axis = (x: number, y: number, z: number, deg: number) => {
  const h = (deg * Math.PI) / 360;
  const n = Math.hypot(x, y, z);
  return [(x / n) * Math.sin(h), (y / n) * Math.sin(h), (z / n) * Math.sin(h), Math.cos(h)];
};
const angle = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI;
};

describe("animações reaproveitadas entre esqueletos", async () => {
  const { extractClip, applyClips } = await import("@/lib/anim-library");
  const { readGlb, readAccessor, parents, qmul, rest } = await import("@/lib/glb");

  const restA = { BoneRoot: [0, 0, 0, 1], Hip: axis(1, 0, 0, -90), Spine: axis(0, 0, 1, 10), Head: axis(0, 1, 0, 5) };
  const restB = { BoneRoot: [0, 0, 0, 1], Hip: axis(1, 0, 0, -90), Spine: axis(0, 0, 1, -25), Head: axis(1, 0, 0, 40) };
  const frames = (base: number[], ax: [number, number, number]) =>
    [0, 15, 30].map((deg) => qmul(base, axis(...ax, deg)) as number[]);
  const anim = { Spine: frames(restA.Spine, [0, 1, 0]), Head: frames(restA.Head, [1, 0, 0]) };

  /** Rotação no mundo de cada osso em cada quadro. */
  function worldFrames(glb: Buffer) {
    const g = readGlb(glb);
    const a = g.json.animations![0];
    const p = parents(g.json);
    const local = new Map<number, Float32Array>();
    for (const c of a.channels) local.set(c.target.node, readAccessor(g, a.samplers[c.sampler].output));
    const F = readAccessor(g, a.samplers[0].input).length;
    const out: Record<string, number[][]> = {};
    for (let f = 0; f < F; f++) {
      const w = (i: number): number[] => {
        const l = local.get(i);
        const q = l ? Array.from(l.subarray(f * 4, f * 4 + 4)) : rest(g.json.nodes[i]);
        return p.has(i) ? qmul(w(p.get(i)!), q) : q;
      };
      g.json.nodes.forEach((n, i) => (out[n.name!] ??= []).push(w(i)));
    }
    return out;
  }

  it("no próprio boneco, reproduz a animação original", async () => {
    const rigA = await skeleton(restA, 1);
    const animA = await skeleton(restA, 1, anim);
    const ex = extractClip(rigA, animA);
    const lib = { version: 1 as const, bones: ex.bones, hipHeight: ex.hipHeight, clips: { teste: ex.clip } };
    const want = worldFrames(animA);
    const got = worldFrames(applyClips(rigA, lib, ["teste"]));
    for (const bone of ["Spine", "Head"])
      for (let f = 0; f < 3; f++) expect(angle(got[bone][f], want[bone][f])).toBeLessThan(0.05);
  });

  it("em outro boneco (pose inicial diferente), cada osso gira o mesmo tanto em relação à pose dele", async () => {
    const rigA = await skeleton(restA, 1);
    const ex = extractClip(rigA, await skeleton(restA, 1, anim));
    const lib = { version: 1 as const, bones: ex.bones, hipHeight: ex.hipHeight, clips: { teste: ex.clip } };
    const rigB = await skeleton(restB, 0.8);
    const out = applyClips(rigB, lib, ["teste"]);
    const a = worldFrames(await skeleton(restA, 1, anim));
    const b = worldFrames(out);
    const restWorldA = worldFrames(await skeleton(restA, 1, { Spine: [restA.Spine] }));
    const restWorldB = worldFrames(await skeleton(restB, 0.8, { Spine: [restB.Spine] }));
    const { qinv } = await import("@/lib/glb");
    for (const bone of ["Spine", "Head"]) {
      for (let f = 0; f < 3; f++) {
        const dA = qmul(a[bone][f], qinv(restWorldA[bone][0]));
        const dB = qmul(b[bone][f], qinv(restWorldB[bone][0]));
        expect(angle(dA, dB)).toBeLessThan(0.05);
      }
    }
    // o resultado é um GLB válido com a animação pelo nome
    expect(readGlb(out).json.animations?.map((x) => x.name)).toEqual(["teste"]);
  });
});

describe("GLB de exemplo do modo simulado", async () => {
  const { renderMockGlb } = await import("@/lib/mock-glb");
  const { readGlb } = await import("@/lib/glb");
  it("é um GLB válido, com uma animação por nome", () => {
    const g = readGlb(renderMockGlb({ animations: ["clap", "idle"] }));
    expect(g.json.animations?.map((a) => a.name)).toEqual(["clap", "idle"]);
    expect(g.bin.length).toBe((g.json as { buffers: { byteLength: number }[] }).buffers[0].byteLength);
  });
  it("abre no leitor de GLB do three.js (o mesmo do visualizador)", async () => {
    const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
    const buf = renderMockGlb({ animations: ["clap"] });
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const gltf = await new GLTFLoader().parseAsync(ab, "");
    expect(gltf.animations.map((a) => a.name)).toEqual(["clap"]);
    expect(gltf.scene.children.length).toBe(1);
  });
});

describe("pedidos: personagem 3D e animações no banco", async () => {
  const repo = await import("@/lib/db/orders");
  const base = { user_id: "u1", email: "a@b.c", poses: [], amount_cents: 500, payment_provider: "mock" };
  const CHAR = "00000000-0000-4000-8000-000000000001";
  const MODEL = "00000000-0000-4000-8000-000000000002";
  const ANIM = "00000000-0000-4000-8000-000000000003";

  it("aceita os pedidos de personagem 3D e de animações (regras do banco)", async () => {
    await repo.createOrder({ ...base, id: CHAR, kind: "character", package: "basic" });
    await repo.createOrder({ ...base, id: MODEL, kind: "model", package: "model", parent_id: CHAR, model_source: "sheet:1" });
    await repo.createOrder({ ...base, id: ANIM, kind: "animations", package: "animations", parent_id: MODEL, animations: ["dance_01", "sit"] });
    expect((await repo.getOrder(MODEL))?.model_source).toBe("sheet:1");
    expect((await repo.getOrder(ANIM))?.animations).toEqual(["dance_01", "sit"]);
    expect((await repo.listChildren(CHAR, "model")).map((o) => o.id)).toEqual([MODEL]);
    expect((await repo.listChildren(MODEL, "animations")).map((o) => o.id)).toEqual([ANIM]);
  });

  it("geração: só começa depois de pago, um processo por vez, e guarda a tarefa do esqueleto", async () => {
    expect(await repo.beginJob("model", MODEL, "c1")).toBe(false); // ainda não pago
    await repo.markPaid(MODEL, "pay-1");
    expect(await repo.beginJob("model", MODEL, "c1")).toBe(true);
    expect(await repo.beginJob("model", MODEL, "c2")).toBe(false); // já gerando
    expect(await repo.failJob("model", MODEL, "internal", "erro")).toBe(true);
    expect(await repo.retryJob("model", MODEL)).toBe(true);
    expect(await repo.beginJob("model", MODEL, "c3")).toBe(true);
    expect(await repo.completeJob("model", MODEL, "task-1")).toBe(true);
    const o = await repo.getOrder(MODEL);
    expect([o?.status, o?.attempt, o?.model_task, !!o?.model_ready_at]).toEqual(["completed", 2, "task-1", true]);
  });
});

describe("quais imagens viram 3D", async () => {
  const { can3d } = await import("@/lib/orders-service");
  it("só o personagem sozinho e separado do cenário", () => {
    expect(can3d({ partner_order_id: null, separate: 1 })).toBe(true);
    expect(can3d({ partner_order_id: "outro-personagem", separate: 1 })).toBe(false);
    expect(can3d({ partner_order_id: null, separate: 0 })).toBe(false);
  });
});

describe("pintura do personagem 3D pelas vistas", async () => {
  const { PNG } = await import("pngjs");
  const { writeGlb } = await import("@/lib/glb");
  const p3 = await import("@/lib/paint3d");

  /** Um quadrado de frente para +X (como o Tripo exporta), com a textura inteira mapeada e textura cinza. */
  function quadGlb() {
    const pos = new Float32Array([0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5]);
    const nrm = new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]);
    const uv = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
    const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
    const tex = p3.encodeJpeg({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(128) });
    const parts = [pos, nrm, uv, idx].map((a) => Buffer.from(a.buffer));
    const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
    let off = 0;
    const chunks: Buffer[] = [];
    for (const b of [...parts, tex]) {
      views.push({ buffer: 0, byteOffset: off, byteLength: b.length });
      const pad = (4 - (b.length % 4)) % 4;
      chunks.push(b, Buffer.alloc(pad));
      off += b.length + pad;
    }
    const json = {
      asset: { version: "2.0" },
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      textures: [{ source: 0 }],
      images: [{ bufferView: 4, mimeType: "image/jpeg" }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, -0.5], max: [0, 1, 0.5] },
        { bufferView: 1, componentType: 5126, count: 4, type: "VEC3" },
        { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
        { bufferView: 3, componentType: 5123, count: 6, type: "SCALAR" },
      ],
      bufferViews: views,
      buffers: [{ byteLength: off }],
    };
    return writeGlb({ json: json as never, bin: Buffer.concat(chunks) });
  }

  it("desenha o boneco cinza só onde está o modelo", () => {
    const mesh = p3.readPaintMesh(quadGlb());
    const png = PNG.sync.read(p3.renderClay(mesh, 0));
    const alpha = (x: number, y: number) => png.data[(y * png.width + x) * 4 + 3];
    expect(alpha(512, 768)).toBe(255); // meio do quadrado
    expect(alpha(5, 5)).toBe(0); // canto vazio
    expect(PNG.sync.read(p3.renderClay(mesh, 90)).data.some((v, i) => i % 4 === 3 && v === 255)).toBe(false); // de lado, sem espessura
  });

  it("cola a vista pintada na textura e troca só a imagem no GLB", () => {
    const glb = quadGlb();
    const mesh = p3.readPaintMesh(glb);
    const red: import("@/lib/paint3d").Rgba = { width: p3.VIEW_W, height: p3.VIEW_H, data: new Uint8Array(p3.VIEW_W * p3.VIEW_H * 4) };
    for (let i = 0; i < red.data.length; i += 4) red.data.set([220, 20, 20, 255], i);
    const base = p3.decodeImage(p3.baseColorOf(glb));
    const tex = p3.bakeViews(mesh, base, [{ deg: 0, weight: 2, image: red }, { deg: 180, weight: 1, image: base }]);
    const mid = (32 * 64 + 32) * 4;
    expect(tex.data[mid]).toBeGreaterThan(200); // ficou vermelho
    expect(tex.data[mid + 1]).toBeLessThan(40);

    const out = p3.replaceBaseColor(glb, p3.encodeJpeg(tex));
    const again = p3.decodeImage(p3.baseColorOf(out));
    expect(again.data[mid]).toBeGreaterThan(190);
    const m2 = p3.readPaintMesh(out);
    expect(Array.from(m2.pos)).toEqual(Array.from(mesh.pos)); // malha igual
    expect(Array.from(m2.uv)).toEqual(Array.from(mesh.uv));
  });
});

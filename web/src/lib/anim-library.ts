/**
 * Animações reaproveitadas entre personagens com o esqueleto ActorCore do Tripo.
 *
 * Todo boneco do Tripo tem os mesmos ossos, mas a pose inicial (orientação de cada osso) e os comprimentos
 * mudam de boneco para boneco: copiar os valores da animação deixaria o boneco torto. Por isso a biblioteca guarda,
 * para cada osso e cada quadro, o GIRO do osso em relação à pose inicial do boneco de referência, no espaço do
 * mundo. Para aplicar num personagem, esse giro vai sobre a pose inicial dele; os comprimentos dos ossos dele são
 * mantidos e o quadril recebe só o balanço, na escala da altura dele.
 *
 * Mesmo método de experiments/reaproveitar_animacao.py (validado: aplicado no próprio boneco de referência,
 * reproduz a animação do Tripo com erro < 0,1°).
 */
import { type Glb, type Gltf, addAccessor, parents, qinv, qmul, qnorm, qrot, readAccessor, readGlb, rest, writeGlb } from "./glb";

export type Clip = {
  /** Quadros da animação. */
  frames: number;
  /** Tempos de cada quadro (float32, base64). */
  times: string;
  /** Giro de cada osso (na ordem de `bones`) em cada quadro: int16 x/y/z/w * 32767, base64. */
  rot: string;
  /** Deslocamento do quadril em relação à pose inicial (float32 x/y/z por quadro, base64), na escala da referência. */
  hip: string | null;
};

export type AnimLibrary = {
  version: 1;
  bones: string[];
  /** Altura do quadril do boneco de referência (escala o balanço do quadril para outros tamanhos). */
  hipHeight: number;
  clips: Record<string, Clip>;
};

const b64f32 = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
const f32 = (s: string) => {
  const b = Buffer.from(s, "base64");
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const i16 = (s: string) => {
  const b = Buffer.from(s, "base64");
  return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};

/** Rotação no mundo de cada nó, na pose inicial. */
function restWorld(json: Gltf) {
  const p = parents(json);
  const memo = new Map<number, number[]>();
  const w = (i: number): number[] => {
    const hit = memo.get(i);
    if (hit) return hit;
    const q = rest(json.nodes[i]);
    const r = p.has(i) ? qmul(w(p.get(i)!), q) : q;
    memo.set(i, r);
    return r;
  };
  return json.nodes.map((_, i) => w(i));
}

/** Altura do quadril (Hip) no mundo, na pose inicial. */
function hipHeight(json: Gltf) {
  const p = parents(json);
  let i = json.nodes.findIndex((n) => n.name === "Hip");
  if (i < 0) throw new Error("esqueleto sem Hip (não é ActorCore)");
  let pos: [number, number, number] = [0, 0, 0];
  for (;;) {
    const n = json.nodes[i];
    const s = n.scale ?? [1, 1, 1];
    const t = n.translation ?? [0, 0, 0];
    const r = qrot(rest(n), [pos[0] * s[0], pos[1] * s[1], pos[2] * s[2]]);
    pos = [t[0] + r[0], t[1] + r[1], t[2] + r[2]];
    if (!p.has(i)) return pos[1];
    i = p.get(i)!;
  }
}

function interp(t: Float32Array, v: Float32Array, width: number, at: Float32Array) {
  if (t.length === at.length) return v;
  const out = new Float32Array(at.length * width);
  let k = 0;
  for (let f = 0; f < at.length; f++) {
    const x = at[f];
    while (k < t.length - 2 && t[k + 1] < x) k++;
    const a = t[k];
    const b = t[Math.min(k + 1, t.length - 1)];
    const u = b > a ? Math.min(1, Math.max(0, (x - a) / (b - a))) : 0;
    const k2 = Math.min(k + 1, t.length - 1);
    for (let c = 0; c < width; c++) out[f * width + c] = v[k * width + c] * (1 - u) + v[k2 * width + c] * u;
  }
  return out;
}

/**
 * Tira de um GLB do Tripo (esqueleto de referência + uma animação) o giro de cada osso em relação à pose inicial.
 * `rigGlb` é o mesmo boneco sem animação (a pose inicial vem dele).
 */
export function extractClip(rigGlb: Buffer, animGlb: Buffer): { clip: Clip; bones: string[]; hipHeight: number } {
  const rig = readGlb(rigGlb);
  const an = readGlb(animGlb);
  const anim = an.json.animations?.[0];
  if (!anim) throw new Error("GLB sem animação");
  const names = an.json.nodes.map((n) => n.name ?? "");
  const rots = new Map<string, { t: Float32Array; v: Float32Array }>();
  let hipT: { t: Float32Array; v: Float32Array } | null = null;
  let times: Float32Array = new Float32Array(0);
  for (const c of anim.channels) {
    const s = anim.samplers[c.sampler];
    const t = readAccessor(an, s.input);
    if (t.length > times.length) times = t;
    const name = names[c.target.node];
    if (c.target.path === "rotation") rots.set(name, { t, v: readAccessor(an, s.output) });
    else if (c.target.path === "translation" && name === "Hip") hipT = { t, v: readAccessor(an, s.output) };
  }
  const F = times.length;

  const json = rig.json;
  const idx = new Map(json.nodes.map((n, i) => [n.name ?? "", i]));
  const p = parents(json);
  const R = restWorld(json);
  const bones = (json.skins?.[0]?.joints ?? []).map((j) => json.nodes[j].name ?? "");

  // rotação local de cada nó em cada quadro (da animação, ou a pose inicial se o nó não anima)
  const local = new Map<number, Float32Array>();
  const localOf = (i: number) => {
    const hit = local.get(i);
    if (hit) return hit;
    const ch = rots.get(json.nodes[i].name ?? "");
    let v: Float32Array;
    if (ch) v = interp(ch.t, ch.v, 4, times);
    else {
      const q = rest(json.nodes[i]);
      v = new Float32Array(F * 4);
      for (let f = 0; f < F; f++) v.set(q, f * 4);
    }
    local.set(i, v);
    return v;
  };
  const world = new Map<number, Float32Array>();
  const worldOf = (i: number): Float32Array => {
    const hit = world.get(i);
    if (hit) return hit;
    const l = localOf(i);
    const out = new Float32Array(F * 4);
    const par = p.has(i) ? worldOf(p.get(i)!) : null;
    for (let f = 0; f < F; f++) {
      const q = qnorm(l.subarray(f * 4, f * 4 + 4));
      out.set(par ? qmul(par.subarray(f * 4, f * 4 + 4), q) : q, f * 4);
    }
    world.set(i, out);
    return out;
  };

  const rot = new Int16Array(F * bones.length * 4);
  bones.forEach((name, b) => {
    const i = idx.get(name)!;
    const w = worldOf(i);
    const inv = qinv(R[i]);
    for (let f = 0; f < F; f++) {
      const d = qnorm(qmul(w.subarray(f * 4, f * 4 + 4), inv));
      for (let c = 0; c < 4; c++) rot[(f * bones.length + b) * 4 + c] = Math.round(d[c] * 32767);
    }
  });

  let hip: string | null = null;
  if (hipT) {
    const t0 = json.nodes[idx.get("Hip")!].translation ?? [0, 0, 0];
    const v = interp(hipT.t, hipT.v, 3, times);
    const mov = new Float32Array(F * 3);
    for (let f = 0; f < F; f++) for (let c = 0; c < 3; c++) mov[f * 3 + c] = v[f * 3 + c] - t0[c];
    hip = b64f32(mov);
  }
  return {
    clip: { frames: F, times: b64f32(times), rot: Buffer.from(rot.buffer).toString("base64"), hip },
    bones,
    hipHeight: hipHeight(json),
  };
}

/**
 * Acrescenta ao modelo com esqueleto (GLB do Tripo) as animações `ids` da biblioteca, cada uma com o próprio nome.
 * Devolve o GLB animado (o modelo, a textura e o esqueleto continuam exatamente como vieram do Tripo).
 */
export function applyClips(rigGlb: Buffer, lib: AnimLibrary, ids: string[]): Buffer {
  const g: Glb = readGlb(rigGlb);
  const json = g.json;
  const p = parents(json);
  const R = restWorld(json);
  const idx = new Map(json.nodes.map((n, i) => [n.name ?? "", i]));
  const joints = json.skins?.[0]?.joints ?? [];
  const boneIdx = new Map(lib.bones.map((b, i) => [b, i]));
  const scale = hipHeight(json) / Math.max(1e-6, lib.hipHeight);
  const hipNode = idx.get("Hip");
  json.animations = [];

  for (const id of ids) {
    const clip = lib.clips[id];
    if (!clip) throw new Error(`animação desconhecida: ${id}`);
    const F = clip.frames;
    const rot = i16(clip.rot);
    const B = lib.bones.length;

    // rotação no mundo de cada nó do personagem em cada quadro
    const world = new Map<number, Float32Array>();
    const worldOf = (i: number): Float32Array => {
      const hit = world.get(i);
      if (hit) return hit;
      const out = new Float32Array(F * 4);
      const b = boneIdx.get(json.nodes[i].name ?? "");
      if (b !== undefined && joints.includes(i)) {
        for (let f = 0; f < F; f++) {
          const o = (f * B + b) * 4;
          const d = qnorm([rot[o] / 32767, rot[o + 1] / 32767, rot[o + 2] / 32767, rot[o + 3] / 32767]);
          out.set(qmul(d, R[i]), f * 4);
        }
      } else {
        const q = rest(json.nodes[i]);
        const par = p.has(i) ? worldOf(p.get(i)!) : null;
        for (let f = 0; f < F; f++) out.set(par ? qmul(par.subarray(f * 4, f * 4 + 4), q) : q, f * 4);
      }
      world.set(i, out);
      return out;
    };

    const anim: NonNullable<Gltf["animations"]>[number] = { name: id, samplers: [], channels: [] };
    const input = addAccessor(g, f32(clip.times), "SCALAR", true);
    for (const j of joints) {
      const w = worldOf(j);
      const par = p.has(j) ? worldOf(p.get(j)!) : null;
      const out = new Float32Array(F * 4);
      for (let f = 0; f < F; f++) {
        const q = par ? qmul(qinv(par.subarray(f * 4, f * 4 + 4)), w.subarray(f * 4, f * 4 + 4)) : Array.from(w.subarray(f * 4, f * 4 + 4));
        out.set(qnorm(q), f * 4);
      }
      anim.samplers.push({ input, output: addAccessor(g, out, "VEC4"), interpolation: "LINEAR" });
      anim.channels.push({ sampler: anim.samplers.length - 1, target: { node: j, path: "rotation" } });
    }
    if (clip.hip && hipNode !== undefined) {
      const mov = f32(clip.hip);
      const t0 = json.nodes[hipNode].translation ?? [0, 0, 0];
      const out = new Float32Array(F * 3);
      for (let f = 0; f < F; f++) for (let c = 0; c < 3; c++) out[f * 3 + c] = t0[c] + mov[f * 3 + c] * scale;
      anim.samplers.push({ input, output: addAccessor(g, out, "VEC3"), interpolation: "LINEAR" });
      anim.channels.push({ sampler: anim.samplers.length - 1, target: { node: hipNode, path: "translation" } });
    }
    json.animations.push(anim);
  }
  return writeGlb(g);
}

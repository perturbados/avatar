/**
 * Leitura e escrita mínimas de GLB (glTF 2.0 binário) e quatérnios, para trabalhar com o esqueleto
 * e as animações dos modelos do Tripo sem dependências.
 */

export type Gltf = {
  nodes: { name?: string; children?: number[]; rotation?: number[]; translation?: number[]; scale?: number[] }[];
  skins?: { joints: number[] }[];
  accessors: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number }[];
  buffers: { byteLength: number }[];
  animations?: { name?: string; samplers: { input: number; output: number; interpolation?: string }[]; channels: { sampler: number; target: { node: number; path: string } }[] }[];
  [k: string]: unknown;
};

export type Glb = { json: Gltf; bin: Buffer };

export function readGlb(buf: Buffer): Glb {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("não é um GLB");
  let off = 12;
  let json: Gltf | null = null;
  let bin = Buffer.alloc(0);
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString("utf8"));
    else if (type === 0x004e4942) bin = Buffer.from(data);
    off += 8 + len;
  }
  if (!json) throw new Error("GLB sem JSON");
  return { json, bin };
}

export function writeGlb({ json, bin }: Glb): Buffer {
  const pad = (b: Buffer, fill: number) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const binP = pad(bin, 0);
  json.buffers = [{ ...(json.buffers?.[0] ?? {}), byteLength: binP.length }];
  const js = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + 8 + binP.length, 8);
  const chunk = (len: number, type: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([head, chunk(js.length, 0x4e4f534a), js, chunk(binP.length, 0x004e4942), binP]);
}

const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** Valores de um accessor float (o Tripo exporta as animações em float32). */
export function readAccessor(g: Glb, i: number): Float32Array {
  const a = g.json.accessors[i];
  if (a.componentType !== 5126) throw new Error(`accessor ${i}: tipo ${a.componentType} não suportado`);
  const n = WIDTH[a.type];
  const bv = g.json.bufferViews[a.bufferView ?? 0];
  const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = bv.byteStride ?? n * 4;
  const out = new Float32Array(a.count * n);
  for (let k = 0; k < a.count; k++) {
    for (let c = 0; c < n; c++) out[k * n + c] = g.bin.readFloatLE(start + k * stride + c * 4);
  }
  return out;
}

/** Acrescenta um accessor float ao binário e devolve o índice. */
export function addAccessor(g: Glb, data: Float32Array, type: "SCALAR" | "VEC3" | "VEC4", minMax = false) {
  const pad = (4 - (g.bin.length % 4)) % 4;
  const offset = g.bin.length + pad;
  g.bin = Buffer.concat([g.bin, Buffer.alloc(pad), Buffer.from(data.buffer, data.byteOffset, data.byteLength)]);
  g.json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.byteLength });
  const acc: Gltf["accessors"][number] = { bufferView: g.json.bufferViews.length - 1, componentType: 5126, count: data.length / WIDTH[type], type };
  if (minMax) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of data) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    acc.min = [lo];
    acc.max = [hi];
  }
  g.json.accessors.push(acc);
  return g.json.accessors.length - 1;
}

export function parents(json: Gltf) {
  const p = new Map<number, number>();
  json.nodes.forEach((n, i) => n.children?.forEach((c) => p.set(c, i)));
  return p;
}

// ---------------- quatérnios [x, y, z, w] ----------------

export type Quat = [number, number, number, number];

export function qmul(a: ArrayLike<number>, b: ArrayLike<number>): Quat {
  const [ax, ay, az, aw] = [a[0], a[1], a[2], a[3]];
  const [bx, by, bz, bw] = [b[0], b[1], b[2], b[3]];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function qinv(q: ArrayLike<number>): Quat {
  const n = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3] || 1;
  return [-q[0] / n, -q[1] / n, -q[2] / n, q[3] / n];
}

export function qnorm(q: ArrayLike<number>): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/** Gira o vetor v pelo quatérnio q. */
export function qrot(q: ArrayLike<number>, v: [number, number, number]): [number, number, number] {
  const r = qmul(qmul(q, [v[0], v[1], v[2], 0]), qinv(q));
  return [r[0], r[1], r[2]];
}

export const rest = (n: Gltf["nodes"][number]): Quat => (n.rotation ? [n.rotation[0], n.rotation[1], n.rotation[2], n.rotation[3]] : [0, 0, 0, 1]);

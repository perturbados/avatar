import "server-only";
import zlib from "node:zlib";
import type { Pose, Style } from "@/lib/catalog";

/**
 * Gera arquivos de exemplo para o pipeline simulado (PIPELINE_DRIVER=mock):
 * um .glb low-poly de verdade (bonequinho de blocos) e PNGs pixel-art por pose.
 * Servem para testar o fluxo inteiro sem GPU; o pipeline real está em pipeline/.
 */

// ---------------- PNG ----------------

export function encodePng(width: number, height: number, rgba: Uint8Array) {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

type RGB = [number, number, number];

const PALETTE: Record<Style, { bgTop: RGB; bgBottom: RGB; skin: RGB; shirt: RGB; pants: RGB; px: number }> = {
  ps1: { bgTop: [40, 20, 70], bgBottom: [10, 5, 25], skin: [224, 172, 128], shirt: [200, 40, 60], pants: [40, 50, 110], px: 4 },
  ps2: { bgTop: [20, 50, 90], bgBottom: [5, 15, 35], skin: [230, 180, 140], shirt: [60, 150, 210], pants: [50, 50, 60], px: 2 },
  xbox360: { bgTop: [30, 90, 40], bgBottom: [8, 25, 12], skin: [235, 190, 150], shirt: [120, 200, 60], pants: [35, 40, 45], px: 1 },
};

// ângulos dos braços (graus, 0 = para baixo) e pernas por pose
const POSE_SHAPE: Record<Pose, { la: number; ra: number; ll: number; rl: number; crouch: number }> = {
  battle: { la: 70, ra: -110, ll: 20, rl: -20, crouch: 6 },
  victory: { la: 160, ra: -160, ll: 8, rl: -8, crouch: 0 },
  game_cover: { la: 40, ra: -130, ll: 15, rl: -10, crouch: 2 },
  menu_portrait: { la: 15, ra: -15, ll: 4, rl: -4, crouch: 0 },
  idle: { la: 10, ra: -10, ll: 4, rl: -4, crouch: 0 },
  sitting: { la: 30, ra: -30, ll: 85, rl: -85, crouch: 18 },
  running: { la: -50, ra: -50, ll: 40, rl: -35, crouch: 4 },
  waving: { la: 10, ra: -150, ll: 4, rl: -4, crouch: 0 },
};

export function renderPosePng(style: Style, pose: Pose) {
  const pal = PALETTE[style];
  const W = 384, H = 512;
  const w = Math.floor(W / pal.px), h = Math.floor(H / pal.px);
  const img = new Uint8Array(w * h * 4);
  const set = (x: number, y: number, c: RGB) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; img[i + 3] = 255;
  };
  for (let y = 0; y < h; y++) {
    const t = y / h;
    const c: RGB = [0, 1, 2].map((k) => Math.round(pal.bgTop[k] * (1 - t) + pal.bgBottom[k] * t)) as RGB;
    for (let x = 0; x < w; x++) set(x, y, c);
  }
  // chão em grade
  for (let y = Math.floor(h * 0.82); y < h; y += Math.max(2, Math.floor(6 / pal.px))) for (let x = 0; x < w; x++) set(x, y, [90, 60, 160]);

  const s = w / 96; // escala relativa
  const rect = (x0: number, y0: number, rw: number, rh: number, c: RGB) => {
    for (let y = 0; y < rh * s; y++) for (let x = 0; x < rw * s; x++) set(x0 * s + x, y0 * s + y, c);
  };
  const limb = (x0: number, y0: number, angle: number, len: number, thick: number, c: RGB) => {
    const a = (angle * Math.PI) / 180;
    for (let t = 0; t <= len * s; t += 0.5) {
      const cx = x0 * s + Math.sin(a) * t, cy = y0 * s + Math.cos(a) * t;
      for (let dx = -thick * s / 2; dx <= thick * s / 2; dx++) for (let dy = -thick * s / 2; dy <= thick * s / 2; dy++) set(cx + dx, cy + dy, c);
    }
  };
  const p = POSE_SHAPE[pose];
  const top = 22 + p.crouch;
  limb(44, top + 46, p.ll, 34, 7, pal.pants);
  limb(52, top + 46, p.rl, 34, 7, pal.pants);
  limb(40, top + 20, p.la, 26, 6, pal.skin);
  limb(56, top + 20, p.ra, 26, 6, pal.skin);
  rect(38, top + 16, 20, 32, pal.shirt);
  rect(41, top, 14, 15, pal.skin);
  rect(41, top, 14, 4, [50, 30, 20]); // cabelo
  rect(44, top + 7, 2, 2, [20, 20, 20]);
  rect(50, top + 7, 2, 2, [20, 20, 20]);

  // amplia com nearest (visual pixelado)
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const si = (Math.min(h - 1, Math.floor(y / pal.px)) * w + Math.min(w - 1, Math.floor(x / pal.px))) * 4;
      out.set(img.subarray(si, si + 4), (y * W + x) * 4);
    }
  }
  return encodePng(W, H, out);
}

// ---------------- GLB ----------------

type Box = { c: [number, number, number]; s: [number, number, number]; color: RGB };

export function buildMockGlb(style: Style) {
  const pal = PALETTE[style];
  const n = (c: RGB) => c.map((v) => v / 255) as RGB;
  const boxes: Box[] = [
    { c: [0, 1.6, 0], s: [0.26, 0.28, 0.26], color: n(pal.skin) },
    { c: [0, 1.18, 0], s: [0.42, 0.56, 0.24], color: n(pal.shirt) },
    { c: [-0.36, 1.2, 0], s: [0.12, 0.56, 0.12], color: n(pal.skin) },
    { c: [0.36, 1.2, 0], s: [0.12, 0.56, 0.12], color: n(pal.skin) },
    { c: [-0.11, 0.45, 0], s: [0.16, 0.9, 0.18], color: n(pal.pants) },
    { c: [0.11, 0.45, 0], s: [0.16, 0.9, 0.18], color: n(pal.pants) },
  ];
  const faces: { n: [number, number, number]; v: [number, number, number][] }[] = [
    { n: [1, 0, 0], v: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
    { n: [-1, 0, 0], v: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
    { n: [0, 1, 0], v: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
    { n: [0, -1, 0], v: [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]] },
    { n: [0, 0, 1], v: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
    { n: [0, 0, -1], v: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  ];
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  for (const b of boxes) {
    for (const f of faces) {
      const base = pos.length / 3;
      for (const v of f.v) {
        pos.push(b.c[0] + (v[0] * b.s[0]) / 2, b.c[1] + (v[1] * b.s[1]) / 2, b.c[2] + (v[2] * b.s[2]) / 2);
        nor.push(...f.n);
        col.push(...b.color);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const f32 = (a: number[]) => Buffer.from(new Float32Array(a).buffer);
  const posB = f32(pos), norB = f32(nor), colB = f32(col);
  const idxB = Buffer.from(new Uint16Array(idx).buffer);
  const pad4 = (b: Buffer) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b);
  const parts = [posB, norB, colB, pad4(idxB)];
  const offsets: number[] = [];
  let off = 0;
  for (const p of parts) {
    offsets.push(off);
    off += p.length;
  }
  const bin = Buffer.concat(parts);
  const min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k)));
  const max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k)));
  const gltf = {
    asset: { version: "2.0", generator: "retro-avatar mock pipeline" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: `retro_${style}` }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: style, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: style === "xbox360" ? 0.5 : 1 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: offsets[0], byteLength: posB.length, target: 34962 },
      { buffer: 0, byteOffset: offsets[1], byteLength: norB.length, target: 34962 },
      { buffer: 0, byteOffset: offsets[2], byteLength: colB.length, target: 34962 },
      { buffer: 0, byteOffset: offsets[3], byteLength: idxB.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: "VEC3", min, max },
      { bufferView: 1, componentType: 5126, count: nor.length / 3, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: col.length / 3, type: "VEC3" },
      { bufferView: 3, componentType: 5123, count: idx.length, type: "SCALAR" },
    ],
  };
  let json = Buffer.from(JSON.stringify(gltf));
  if (json.length % 4) json = Buffer.concat([json, Buffer.alloc(4 - (json.length % 4), 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const ch = (len: number, type: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([header, ch(json.length, 0x4e4f534a), json, ch(bin.length, 0x004e4942), bin]);
}

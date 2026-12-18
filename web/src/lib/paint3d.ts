/**
 * Pintura do personagem 3D a partir de 4 vistas (frente, costas e os dois lados), sem placa de vídeo.
 *
 * O Tripo acerta a forma, mas a textura sai borrada (o rosto vira "massinha"). Então:
 * 1) `renderClay` desenha o modelo do Tripo sem textura (cinza), em câmera ortográfica, de cada lado;
 * 2) a OpenAI pinta cada desenho como o personagem, respeitando o contorno (fora daqui: generator.ts);
 * 3) `bakeViews` cola cada vista pintada de volta na textura do modelo pela mesma câmera, misturando as
 *    vistas nas divisas. Onde nenhuma vista alcança (debaixo dos braços), fica a cor do Tripo.
 * A malha, o mapeamento (UV) e o esqueleto não mudam: só a imagem da textura é trocada (`replaceBaseColor`),
 * em todos os GLB do mesmo personagem (o Tripo usa o mesmo mapeamento no modelo, no esqueleto e nas animações).
 *
 * O Tripo exporta o boneco olhando para +X: a "frente" é a câmera em +X.
 */
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { readGlb, writeGlb, type Glb } from "./glb";

export const VIEW_W = 1024;
export const VIEW_H = 1536;

export type ViewName = "front" | "back" | "side_a" | "side_b";
/** Ângulo da câmera em volta do boneco (0 = de frente) e o peso da vista na mistura (a frente manda mais). */
export const VIEWS: { name: ViewName; deg: number; weight: number }[] = [
  { name: "front", deg: 0, weight: 2 },
  { name: "back", deg: 180, weight: 1 },
  { name: "side_a", deg: 90, weight: 1 },
  { name: "side_b", deg: -90, weight: 1 },
];

export type Rgba = { width: number; height: number; data: Uint8Array };

type Vec3 = [number, number, number];

/** O que a pintura precisa da malha: posições, normais, UV e triângulos (todas as primitivas com a textura de cor). */
export type PaintMesh = {
  pos: Float32Array;
  nrm: Float32Array;
  uv: Float32Array;
  tri: Uint32Array;
  min: Vec3;
  max: Vec3;
};

// ---------------- leitura do GLB ----------------

const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function accessor(g: Glb, i: number): Float32Array | Uint32Array {
  const a = g.json.accessors[i];
  const n = WIDTH[a.type];
  const bv = g.json.bufferViews[a.bufferView ?? 0];
  const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const size = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType];
  if (!size) throw new Error(`accessor ${i}: tipo ${a.componentType} não suportado`);
  const stride = bv.byteStride ?? n * size;
  const out = a.componentType === 5126 ? new Float32Array(a.count * n) : new Uint32Array(a.count * n);
  for (let k = 0; k < a.count; k++) {
    for (let c = 0; c < n; c++) {
      const o = start + k * stride + c * size;
      out[k * n + c] =
        a.componentType === 5126
          ? g.bin.readFloatLE(o)
          : a.componentType === 5125
            ? g.bin.readUInt32LE(o)
            : a.componentType === 5123
              ? g.bin.readUInt16LE(o)
              : g.bin.readUInt8(o);
    }
  }
  return out;
}

type Prim = { attributes: Record<string, number>; indices?: number; material?: number };
type Material = { pbrMetallicRoughness?: { baseColorTexture?: { index: number } } };

/** Índice da imagem da cor (baseColor) do primeiro material que tem uma. */
function baseColorImage(g: Glb): { material: number; image: number } {
  const mats = (g.json.materials ?? []) as Material[];
  const textures = (g.json.textures ?? []) as { source?: number }[];
  for (let m = 0; m < mats.length; m++) {
    const t = mats[m].pbrMetallicRoughness?.baseColorTexture?.index;
    const src = t === undefined ? undefined : textures[t]?.source;
    if (src !== undefined) return { material: m, image: src };
  }
  throw new Error("modelo sem textura de cor");
}

export function readPaintMesh(glbBuf: Buffer): PaintMesh {
  const g = readGlb(glbBuf);
  const { material } = baseColorImage(g);
  const meshes = (g.json.meshes ?? []) as { primitives: Prim[] }[];
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const tri: number[] = [];
  for (const m of meshes) {
    for (const p of m.primitives) {
      if ((p.material ?? 0) !== material || p.attributes.TEXCOORD_0 === undefined) continue;
      const P = accessor(g, p.attributes.POSITION);
      const N = p.attributes.NORMAL !== undefined ? accessor(g, p.attributes.NORMAL) : null;
      const U = accessor(g, p.attributes.TEXCOORD_0);
      const first = pos.length / 3;
      const count = P.length / 3;
      for (let i = 0; i < P.length; i++) pos.push(P[i]);
      for (let i = 0; i < U.length; i++) uv.push(U[i]);
      if (N) for (let i = 0; i < N.length; i++) nrm.push(N[i]);
      const I = p.indices !== undefined ? accessor(g, p.indices) : Uint32Array.from({ length: count }, (_, i) => i);
      for (let i = 0; i < I.length; i++) tri.push(first + I[i]);
      if (!N) for (let i = 0; i < count * 3; i++) nrm.push(0);
    }
  }
  if (!tri.length) throw new Error("modelo sem malha com textura");
  const mesh = {
    pos: Float32Array.from(pos),
    nrm: Float32Array.from(nrm),
    uv: Float32Array.from(uv),
    tri: Uint32Array.from(tri),
    min: [Infinity, Infinity, Infinity] as Vec3,
    max: [-Infinity, -Infinity, -Infinity] as Vec3,
  };
  for (let i = 0; i < mesh.pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      mesh.min[k] = Math.min(mesh.min[k], mesh.pos[i + k]);
      mesh.max[k] = Math.max(mesh.max[k], mesh.pos[i + k]);
    }
  }
  // normais que faltam (ou zeradas): média das faces
  if (mesh.nrm.every((v) => v === 0)) faceNormals(mesh);
  return mesh;
}

function faceNormals(m: PaintMesh) {
  for (let t = 0; t < m.tri.length; t += 3) {
    const [a, b, c] = [m.tri[t], m.tri[t + 1], m.tri[t + 2]];
    const n = cross(sub(vec(m.pos, b), vec(m.pos, a)), sub(vec(m.pos, c), vec(m.pos, a)));
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) m.nrm[v * 3 + k] += n[k];
  }
}

// ---------------- câmeras ----------------

const vec = (a: Float32Array, i: number): Vec3 => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Câmera ortográfica de um lado: o boneco inteiro, com a altura ocupando 90% da imagem. */
type Camera = { center: Vec3; dir: Vec3; right: Vec3; half: number; height: number };

function camera(m: PaintMesh, deg: number): Camera {
  const center: Vec3 = [(m.min[0] + m.max[0]) / 2, (m.min[1] + m.max[1]) / 2, (m.min[2] + m.max[2]) / 2];
  const height = m.max[1] - m.min[1];
  const a = (deg * Math.PI) / 180;
  const dir: Vec3 = [Math.cos(a), 0, Math.sin(a)]; // do boneco para a câmera
  const right: Vec3 = [dir[2], 0, -dir[0]];
  return { center, dir, right, half: height / 0.9 / 2, height };
}

/** Ponto do mundo → pixel da vista (x, y a partir do canto de cima) e profundidade (maior = mais perto). */
function project(c: Camera, p: Vec3, w: number, h: number): Vec3 {
  const d = sub(p, c.center);
  const x = dot(d, c.right) / (c.half * (VIEW_W / VIEW_H));
  const y = d[1] / c.half;
  return [((x + 1) / 2) * w, ((1 - y) / 2) * h, dot(d, c.dir)];
}

/** Percorre os pixels (centros) dentro de um triângulo 2D, com as coordenadas baricêntricas. */
function raster(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  w: number,
  h: number,
  fn: (x: number, y: number, l0: number, l1: number, l2: number) => void,
) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-12) return;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
  const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const l0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
      const l1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
      const l2 = 1 - l0 - l1;
      if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue;
      fn(x, y, l0, l1, l2);
    }
  }
}

/** Profundidade do que a câmera enxerga em cada pixel (o mais perto). */
function depthBuffer(m: PaintMesh, c: Camera, w: number, h: number) {
  const z = new Float32Array(w * h).fill(-Infinity);
  const P = Array.from({ length: m.pos.length / 3 }, (_, i) => project(c, vec(m.pos, i), w, h));
  for (let t = 0; t < m.tri.length; t += 3) {
    const [a, b, cc] = [P[m.tri[t]], P[m.tri[t + 1]], P[m.tri[t + 2]]];
    raster([a[0], a[1]], [b[0], b[1]], [cc[0], cc[1]], w, h, (x, y, l0, l1, l2) => {
      const d = a[2] * l0 + b[2] * l1 + cc[2] * l2;
      if (d > z[y * w + x]) z[y * w + x] = d;
    });
  }
  return z;
}

// ---------------- 1) o boneco cinza ----------------

/** O modelo sem textura, cinza com luz suave, visto de um lado (PNG transparente 1024x1536). */
export function renderClay(m: PaintMesh, deg: number): Buffer {
  const S = 2; // desenha em dobro e reduz: bordas lisas
  const w = VIEW_W * S;
  const h = VIEW_H * S;
  const c = camera(m, deg);
  const light = norm([c.dir[0] * 0.6 + c.right[0] * 0.35, 0.7, c.dir[2] * 0.6 + c.right[2] * 0.35]);
  const z = new Float32Array(w * h).fill(-Infinity);
  const shade = new Float32Array(w * h);
  const P = Array.from({ length: m.pos.length / 3 }, (_, i) => project(c, vec(m.pos, i), w, h));
  for (let t = 0; t < m.tri.length; t += 3) {
    const ids = [m.tri[t], m.tri[t + 1], m.tri[t + 2]];
    const [a, b, cc] = ids.map((i) => P[i]);
    const ns = ids.map((i) => vec(m.nrm, i));
    raster([a[0], a[1]], [b[0], b[1]], [cc[0], cc[1]], w, h, (x, y, l0, l1, l2) => {
      const d = a[2] * l0 + b[2] * l1 + cc[2] * l2;
      const k = y * w + x;
      if (d <= z[k]) return;
      z[k] = d;
      let n = norm([
        ns[0][0] * l0 + ns[1][0] * l1 + ns[2][0] * l2,
        ns[0][1] * l0 + ns[1][1] * l1 + ns[2][1] * l2,
        ns[0][2] * l0 + ns[1][2] * l1 + ns[2][2] * l2,
      ]);
      if (dot(n, c.dir) < 0) n = [-n[0], -n[1], -n[2]]; // face de trás (malha dupla face)
      shade[k] = 0.3 + 0.5 * Math.max(0, dot(n, light)) + 0.2 * (n[1] * 0.5 + 0.5);
    });
  }
  const png = new PNG({ width: VIEW_W, height: VIEW_H });
  for (let y = 0; y < VIEW_H; y++) {
    for (let x = 0; x < VIEW_W; x++) {
      let s = 0;
      let cover = 0;
      for (let dy = 0; dy < S; dy++) {
        for (let dx = 0; dx < S; dx++) {
          const k = (y * S + dy) * w + x * S + dx;
          if (z[k] > -Infinity) {
            s += shade[k];
            cover++;
          }
        }
      }
      const o = (y * VIEW_W + x) * 4;
      const v = cover ? Math.round(Math.min(1, s / cover) * 0xbd * 1.15) : 0;
      png.data[o] = png.data[o + 1] = png.data[o + 2] = Math.min(255, v);
      png.data[o + 3] = Math.round((cover / (S * S)) * 255);
    }
  }
  return PNG.sync.write(png);
}

// ---------------- 2) cola as vistas pintadas na textura ----------------

function sample(img: Rgba, x: number, y: number): [number, number, number, number] {
  // bilinear, em pixels (centros em +0.5)
  const fx = Math.min(img.width - 1, Math.max(0, x - 0.5));
  const fy = Math.min(img.height - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const p = (xx: number, yy: number) => img.data[(yy * img.width + xx) * 4 + k];
    out[k] = (p(x0, y0) * (1 - tx) + p(x1, y0) * tx) * (1 - ty) + (p(x0, y1) * (1 - tx) + p(x1, y1) * tx) * ty;
  }
  return out;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Nova textura: cada texel recebe a média das vistas que o enxergam, pesada por quão de frente a superfície
 * está para cada câmera. `views`: as vistas pintadas (mesmo tamanho e câmera de `renderClay`).
 */
export function bakeViews(m: PaintMesh, base: Rgba, views: { deg: number; weight: number; image: Rgba }[]): Rgba {
  const tw = base.width;
  const th = base.height;
  const sum = new Float32Array(tw * th * 3);
  const wsum = new Float32Array(tw * th);
  const covered = new Uint8Array(tw * th);
  const cams = views.map((v) => {
    const c = camera(m, v.deg);
    return { ...v, c, z: depthBuffer(m, c, VIEW_W, VIEW_H) };
  });
  for (let t = 0; t < m.tri.length; t += 3) {
    const ids = [m.tri[t], m.tri[t + 1], m.tri[t + 2]];
    // UV do glTF: origem no canto de cima da imagem (como as linhas da textura)
    const uvs = ids.map((i) => [m.uv[i * 2] * tw, m.uv[i * 2 + 1] * th] as [number, number]);
    const ps = ids.map((i) => vec(m.pos, i));
    const ns = ids.map((i) => vec(m.nrm, i));
    raster(uvs[0], uvs[1], uvs[2], tw, th, (x, y, l0, l1, l2) => {
      const k = y * tw + x;
      covered[k] = 1;
      const p: Vec3 = [0, 1, 2].map((j) => ps[0][j] * l0 + ps[1][j] * l1 + ps[2][j] * l2) as Vec3;
      const n = norm([0, 1, 2].map((j) => ns[0][j] * l0 + ns[1][j] * l1 + ns[2][j] * l2) as Vec3);
      for (const v of cams) {
        const f = dot(n, v.c.dir);
        if (f <= 0.05) continue;
        const [sx, sy, d] = project(v.c, p, VIEW_W, VIEW_H);
        const ix = Math.floor(sx);
        const iy = Math.floor(sy);
        if (ix < 0 || iy < 0 || ix >= VIEW_W || iy >= VIEW_H) continue;
        if (d < v.z[iy * VIEW_W + ix] - v.c.height * 0.015) continue; // escondido atrás de outra parte
        const col = sample(v.image, sx, sy);
        const w = v.weight * smooth(0.05, 1, f) ** 2 * smooth(128, 255, col[3]);
        if (w <= 0) continue;
        sum[k * 3] += col[0] * w;
        sum[k * 3 + 1] += col[1] * w;
        sum[k * 3 + 2] += col[2] * w;
        wsum[k] += w;
      }
    });
  }
  const out: Rgba = { width: tw, height: th, data: Uint8Array.from(base.data) };
  for (let k = 0; k < tw * th; k++) {
    if (!covered[k] || wsum[k] <= 0) continue;
    const a = smooth(0, 0.15, wsum[k]);
    for (let j = 0; j < 3; j++) {
      out.data[k * 4 + j] = Math.round(base.data[k * 4 + j] * (1 - a) + (sum[k * 3 + j] / wsum[k]) * a);
    }
  }
  // margem: os texels logo fora das ilhas do UV copiam a cor vizinha (sem fio de outra cor nas emendas)
  let edge = covered;
  for (let pass = 0; pass < 4; pass++) {
    const next = Uint8Array.from(edge);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const k = y * tw + x;
        if (edge[k]) continue;
        const acc = [0, 0, 0];
        let c = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= tw || yy >= th || !edge[yy * tw + xx]) continue;
          for (let j = 0; j < 3; j++) acc[j] += out.data[(yy * tw + xx) * 4 + j];
          c++;
        }
        if (!c) continue;
        for (let j = 0; j < 3; j++) out.data[k * 4 + j] = Math.round(acc[j] / c);
        next[k] = 1;
      }
    }
    edge = next;
  }
  return out;
}

// ---------------- imagens e troca da textura ----------------

export function decodeImage(buf: Buffer): Rgba {
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    const p = PNG.sync.read(buf);
    return { width: p.width, height: p.height, data: new Uint8Array(p.data) };
  }
  const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  return { width: j.width, height: j.height, data: j.data };
}

export function encodeJpeg(img: Rgba, quality = 92): Buffer {
  return Buffer.from(jpeg.encode({ width: img.width, height: img.height, data: img.data }, quality).data);
}

/** A imagem da textura de cor que está dentro do GLB. */
export function baseColorOf(glbBuf: Buffer): Buffer {
  const g = readGlb(glbBuf);
  const img = (g.json.images as { bufferView: number }[])[baseColorImage(g).image];
  const bv = g.json.bufferViews[img.bufferView];
  return g.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
}

/** O mesmo GLB com outra imagem na textura de cor (JPEG). Malha, UV, esqueleto e animações ficam iguais. */
export function replaceBaseColor(glbBuf: Buffer, jpegImage: Buffer): Buffer {
  const g = readGlb(glbBuf);
  const images = g.json.images as { bufferView: number; mimeType?: string }[];
  const target = images[baseColorImage(g).image].bufferView;
  const parts: Buffer[] = [];
  let off = 0;
  g.json.bufferViews = g.json.bufferViews.map((bv, i) => {
    const data = i === target ? jpegImage : g.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    const pad = (4 - (data.length % 4)) % 4;
    const out = { ...bv, byteOffset: off, byteLength: data.length };
    parts.push(data, Buffer.alloc(pad));
    off += data.length + pad;
    return out;
  });
  images[baseColorImage(g).image].mimeType = "image/jpeg";
  return writeGlb({ json: g.json, bin: Buffer.concat(parts) });
}

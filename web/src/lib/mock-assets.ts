import "server-only";
import zlib from "node:zlib";
import type { Pose } from "@/lib/catalog";

/**
 * Imagens de exemplo para o modo simulado (PIPELINE_DRIVER=mock): um bonequinho de blocos com cores
 * diferentes por cena. Servem para testar o fluxo inteiro sem gastar com a API de imagens.
 */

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
type Kind = Pose | "sheet" | "custom";

const BG: Record<Kind, [RGB, RGB]> = {
  sheet: [[214, 214, 220], [190, 190, 198]],
  custom: [[250, 200, 120], [200, 110, 160]],
  portrait: [[140, 190, 240], [100, 120, 210]],
  hero: [[250, 150, 110], [70, 60, 120]],
  victory: [[120, 200, 250], [110, 200, 110]],
  skate: [[250, 170, 110], [150, 120, 150]],
  wave: [[130, 210, 250], [240, 220, 160]],
  running: [[170, 220, 170], [60, 120, 70]],
  gamer: [[70, 60, 120], [40, 30, 70]],
  cafe: [[230, 200, 170], [150, 110, 90]],
};

// ângulos dos membros (graus) por cena
const SHAPE: Record<Kind, { la: number; ra: number; ll: number; rl: number }> = {
  sheet: { la: 15, ra: -15, ll: 4, rl: -4 },
  custom: { la: 40, ra: -140, ll: 10, rl: -20 },
  portrait: { la: 5, ra: -5, ll: 0, rl: 0 },
  hero: { la: 60, ra: -60, ll: 10, rl: -10 },
  victory: { la: 20, ra: -160, ll: 8, rl: -8 },
  skate: { la: 30, ra: -30, ll: 70, rl: -70 },
  wave: { la: 10, ra: -150, ll: 4, rl: -4 },
  running: { la: -50, ra: 50, ll: 35, rl: -35 },
  gamer: { la: 60, ra: -60, ll: 80, rl: -80 },
  cafe: { la: 70, ra: -40, ll: 80, rl: -80 },
};

/**
 * `figure: false` gera só o fundo; `background: false` gera só o boneco com fundo transparente
 * (como o personagem recortado da geração real). `size` muda o formato (padrão: em pé).
 */
export function renderMockPng(
  kind: Kind,
  { figure = true, background = true, size = [384, 576] }: { figure?: boolean; background?: boolean; size?: [number, number] } = {},
) {
  const [W, H] = size;
  const img = new Uint8Array(W * H * 4);
  const set = (x: number, y: number, c: RGB) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    img[i] = c[0];
    img[i + 1] = c[1];
    img[i + 2] = c[2];
    img[i + 3] = 255;
  };
  const [top, bottom] = BG[kind];
  if (background) {
    for (let y = 0; y < H; y++) {
      const t = y / H;
      const c = [0, 1, 2].map((k) => Math.round(top[k] * (1 - t) + bottom[k] * t)) as RGB;
      for (let x = 0; x < W; x++) set(x, y, c);
    }
  }
  if (!figure) return encodePng(W, H, img);
  const s = W / 96;
  const rect = (x0: number, y0: number, rw: number, rh: number, c: RGB) => {
    for (let y = 0; y < rh * s; y++) for (let x = 0; x < rw * s; x++) set(x0 * s + x, y0 * s + y, c);
  };
  const limb = (x0: number, y0: number, angle: number, len: number, thick: number, c: RGB) => {
    const a = (angle * Math.PI) / 180;
    for (let t = 0; t <= len * s; t += 0.5) {
      const cx = x0 * s + Math.sin(a) * t;
      const cy = y0 * s + Math.cos(a) * t;
      for (let dx = (-thick * s) / 2; dx <= (thick * s) / 2; dx++)
        for (let dy = (-thick * s) / 2; dy <= (thick * s) / 2; dy++) set(cx + dx, cy + dy, c);
    }
  };
  const p = SHAPE[kind];
  const skin: RGB = [224, 172, 128];
  const shirt: RGB = [70, 120, 90];
  const pants: RGB = [50, 70, 130];
  const y0 = 30;
  limb(44, y0 + 46, p.ll, 40, 8, pants);
  limb(52, y0 + 46, p.rl, 40, 8, pants);
  limb(39, y0 + 20, p.la, 28, 6, skin);
  limb(57, y0 + 20, p.ra, 28, 6, skin);
  rect(37, y0 + 16, 22, 32, shirt);
  rect(40, y0, 16, 16, skin);
  rect(40, y0, 16, 5, [50, 30, 20]);
  rect(44, y0 + 8, 2, 2, [20, 20, 20]);
  rect(50, y0 + 8, 2, 2, [20, 20, 20]);
  return encodePng(W, H, img);
}

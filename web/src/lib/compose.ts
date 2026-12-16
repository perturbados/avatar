import "server-only";
import { PNG } from "pngjs";

/**
 * Montagem da imagem final: o personagem (PNG com fundo transparente) é colado sobre o fundo gerado à parte.
 * Tudo em JavaScript puro (pngjs), sem binário nativo, para rodar igual no Square Cloud.
 */

type Box = { x: number; y: number; w: number; h: number };

/** A API devolve o personagem com opacidade máxima de ~254: arredonda para opaco e zera a "poeira" quase invisível. */
function alphaOf(a: number) {
  return a >= 250 ? 255 : a <= 6 ? 0 : a;
}

/** Retângulo que contém os pixels visíveis do personagem. */
function visibleBox(img: PNG): Box {
  let minX = img.width,
    minY = img.height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (alphaOf(img.data[(y * img.width + x) * 4 + 3]) > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error("o personagem veio vazio (imagem toda transparente)");
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Cor pré-multiplicada pelo alfa num ponto fracionário (bilinear), para não escurecer as bordas. */
function sample(img: PNG, fx: number, fy: number, out: Float64Array) {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(fy)));
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  out.fill(0);
  const corners: [number, number, number][] = [
    [x0, y0, (1 - tx) * (1 - ty)],
    [x1, y0, tx * (1 - ty)],
    [x0, y1, (1 - tx) * ty],
    [x1, y1, tx * ty],
  ];
  for (const [x, y, w] of corners) {
    if (!w) continue;
    const i = (y * img.width + x) * 4;
    const a = alphaOf(img.data[i + 3]) / 255;
    out[0] += img.data[i] * a * w;
    out[1] += img.data[i + 1] * a * w;
    out[2] += img.data[i + 2] * a * w;
    out[3] += a * w;
  }
}

/** Gerador pseudoaleatório simples e determinístico (o grão sai igual a cada montagem). */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 0xffffffff) * 2 - 1;
  };
}

/**
 * O personagem veio cortado (da cintura/peito pra cima, close)? Nesse caso o corpo encosta na borda de
 * baixo do recorte E é largo ali (tronco cortado). Corpo inteiro às vezes também encosta na borda, mas só
 * com os pés, que ocupam pouco da largura (medido: pés ~3–5%, corte na barriga ~70%).
 */
function isCroppedAtBottom(img: PNG, box: Box) {
  if (box.y + box.h < img.height - Math.max(2, Math.round(img.height * 0.004))) return false;
  let widest = 0;
  for (let y = Math.max(box.y, box.y + box.h - 3); y < box.y + box.h; y++) {
    let n = 0;
    for (let x = box.x; x < box.x + box.w; x++) if (alphaOf(img.data[(y * img.width + x) * 4 + 3]) > 0) n++;
    widest = Math.max(widest, n);
  }
  return widest / box.w >= 0.35;
}

/** Pixels pelo menos meio opacos de `img` (1 = corpo). */
function solidOf(img: PNG) {
  const n = img.width * img.height;
  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i++) solid[i] = img.data[i * 4 + 3] >= 128 ? 1 : 0;
  return solid;
}

/** Cresce (`grow` > 0) ou encolhe (`grow` < 0) a área marcada em |grow| px (vizinhança quadrada). */
function morph(mask: Uint8Array, W: number, H: number, grow: number) {
  const r = Math.abs(grow);
  const want = grow > 0 ? 1 : 0; // crescer: basta um vizinho marcado; encolher: basta um vizinho vazio
  let cur = mask;
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ]) {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = cur[y * W + x];
        for (let d = -r; d <= r && v !== want; d++) {
          const nx = x + dx * d;
          const ny = y + dy * d;
          // fora da imagem não conta: corpo cortado na borda de baixo continua colado nela
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if (cur[ny * W + nx] === want) v = want;
        }
        out[y * W + x] = v;
      }
    }
    cur = out;
  }
  return cur;
}

/**
 * Tira do recorte a névoa/sombra/borda clara semitransparente que às vezes vem em volta do corpo (vira um
 * contorno de PNG na imagem). O último pixel da borda também sai (costuma vir manchado da névoa) e é refeito:
 * fica o miolo do corpo e uma faixa de 2 px em volta, semitransparente, com a cor do corpo ao lado.
 * O fundo encaixado foi gerado por baixo dessa borda (ver CANVAS_ERODE_PX), então nada fica descoberto.
 */
function dropHaze(img: PNG) {
  const { width: W, height: H, data } = img;
  const core = morph(solidOf(img), W, H, -1);
  const keep = morph(core, W, H, 2);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (!keep[p]) {
        data[p * 4 + 3] = 0;
        continue;
      }
      if (core[p]) continue;
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || !core[ny * W + nx]) continue;
          const q = (ny * W + nx) * 4;
          r += data[q];
          g += data[q + 1];
          b += data[q + 2];
          n++;
        }
      }
      if (!n) {
        data[p * 4 + 3] = 0;
        continue;
      }
      data[p * 4] = Math.round(r / n);
      data[p * 4 + 1] = Math.round(g / n);
      data[p * 4 + 2] = Math.round(b / n);
      // borda suave: mantém a opacidade original, sem passar de 85% (o pixel de fora mistura com o fundo)
      data[p * 4 + 3] = Math.min(data[p * 4 + 3], 217);
    }
  }
  return img;
}

/**
 * Desenha o personagem em `target`, centralizado. Corpo inteiro: ~86% da altura, apoiado perto da base.
 * Enquadramento fechado (cortado embaixo): maior, encostado na borda de baixo, como num retrato.
 * A posição depende só do tamanho de `target` e do personagem: a tela da geração do fundo e a montagem
 * final usam a MESMA conta, então o personagem cai exatamente no mesmo lugar nas duas.
 *
 * `onto: "opaque"` mistura com o fundo (e põe um grão leve); `"transparent"` grava cor e alfa do personagem.
 */
function drawCharacter(target: PNG, character: Buffer, onto: "opaque" | "transparent") {
  const bg = target;
  const ch = dropHaze(PNG.sync.read(character));
  const box = visibleBox(ch);
  const cropped = isCroppedAtBottom(ch, box);

  const W = bg.width;
  const H = bg.height;
  const scale = cropped
    ? Math.min((H * 0.9) / box.h, (W * 0.95) / box.w)
    : Math.min((H * 0.86) / box.h, (W * 0.9) / box.w);
  const dw = Math.round(box.w * scale);
  const dh = Math.round(box.h * scale);
  const ox = Math.round((W - dw) / 2);
  const oy = cropped ? H - dh : Math.max(0, Math.round(H - H * 0.04 - dh));

  const px = new Float64Array(4);
  const noise = rng(dw * 7919 + dh);
  for (let y = 0; y < dh; y++) {
    const ty = oy + y;
    if (ty < 0 || ty >= H) continue;
    const sy = box.y + (y + 0.5) / scale - 0.5;
    for (let x = 0; x < dw; x++) {
      const tx = ox + x;
      if (tx < 0 || tx >= W) continue;
      sample(ch, box.x + (x + 0.5) / scale - 0.5, sy, px);
      const a = px[3];
      if (a <= 0) continue;
      const i = (ty * W + tx) * 4;
      if (onto === "transparent") {
        for (let c = 0; c < 3; c++) bg.data[i + c] = Math.max(0, Math.min(255, Math.round(px[c] / a)));
        bg.data[i + 3] = Math.round(a * 255);
        continue;
      }
      const grain = noise() * 7; // grão leve, como o do fundo
      for (let c = 0; c < 3; c++) {
        const fg = px[c] / a + grain;
        bg.data[i + c] = Math.max(0, Math.min(255, Math.round(fg * a + bg.data[i + c] * (1 - a))));
      }
      bg.data[i + 3] = 255;
    }
  }
}

/** Cola o personagem sobre o fundo (mesma posição de `placeOnCanvas`). Devolve o PNG final no tamanho do fundo. */
export function composeOnBackground(background: Buffer, character: Buffer): Buffer {
  const bg = PNG.sync.read(background);
  drawCharacter(bg, character, "opaque");
  return PNG.sync.write(bg, { colorType: 6 });
}

/**
 * Tela transparente no tamanho final com o personagem já na posição em que vai ficar. Vai para a OpenAI
 * como imagem e como máscara: ela preenche só a parte transparente, criando o fundo em volta dele.
 */
export function placeOnCanvas(character: Buffer, width: number, height: number): Buffer {
  const canvas = new PNG({ width, height });
  canvas.data.fill(0);
  drawCharacter(canvas, character, "transparent");
  hardenMask(canvas, CANVAS_ERODE_PX);
  return PNG.sync.write(canvas, { colorType: 6 });
}

/**
 * Quanto a borda do personagem na tela da geração encolhe (px): a OpenAI desenha o fundo também por baixo
 * dessa faixa, e a montagem final cobre com a borda original. Sem isso sobra uma linha entre os dois.
 */
const CANVAS_ERODE_PX = 3;

/**
 * Máscara só com "personagem" e "fundo", sem meio-termo: pixel pelo menos meio opaco vira opaco, o resto
 * vira transparente (a OpenAI preenche). Depois encolhe a área opaca `erode` px. Assim névoa, sombra ou
 * borda clara semitransparente do recorte não ficam "congeladas" na imagem como um contorno de PNG.
 */
function hardenMask(img: PNG, erode: number) {
  const solid = morph(solidOf(img), img.width, img.height, -erode);
  const { data } = img;
  for (let i = 0; i < solid.length; i++) {
    if (solid[i]) data[i * 4 + 3] = 255;
    else data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = data[i * 4 + 3] = 0;
  }
}

/** Largura e altura de um PNG (para conferir se a geração veio no tamanho pedido). */
export function pngSize(png: Buffer) {
  const img = PNG.sync.read(png);
  return { width: img.width, height: img.height };
}

/** Personagem para download: sem névoa em volta, recortado rente (com uma margem) e com a opacidade arredondada. */
export function tidyCutout(character: Buffer): Buffer {
  const ch = dropHaze(PNG.sync.read(character));
  const box = visibleBox(ch);
  const pad = 16;
  const x0 = Math.max(0, box.x - pad);
  const y0 = Math.max(0, box.y - pad);
  const w = Math.min(ch.width, box.x + box.w + pad) - x0;
  const h = Math.min(ch.height, box.y + box.h + pad) - y0;
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = ((y0 + y) * ch.width + x0 + x) * 4;
      const d = (y * w + x) * 4;
      const a = alphaOf(ch.data[s + 3]);
      out.data[d] = ch.data[s];
      out.data[d + 1] = ch.data[s + 1];
      out.data[d + 2] = ch.data[s + 2];
      out.data[d + 3] = a;
    }
  }
  return PNG.sync.write(out, { colorType: 6 });
}

/** Só para o modo simulado: junta dois recortes lado a lado, como se fossem gerados juntos. */
export function sideBySide(left: Buffer, right: Buffer): Buffer {
  const a = PNG.sync.read(left);
  const b = PNG.sync.read(right);
  const out = new PNG({ width: a.width + b.width, height: Math.max(a.height, b.height) });
  out.data.fill(0);
  PNG.bitblt(a, out, 0, 0, a.width, a.height, 0, out.height - a.height);
  PNG.bitblt(b, out, 0, 0, b.width, b.height, a.width, out.height - b.height);
  return PNG.sync.write(out, { colorType: 6 });
}

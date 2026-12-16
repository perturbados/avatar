import "server-only";
import crypto from "node:crypto";
import https from "node:https";
import { env } from "@/lib/env";
import { ASPECT_INFO, type Aspect, type Outfit, type Pose } from "@/lib/catalog";

/**
 * Geração das imagens com a API de imagens da OpenAI (endpoint de edição, que aceita imagens de referência).
 *
 * Fluxo: a foto vira uma FICHA do personagem (corpo inteiro, fundo neutro). Toda pose, do pacote ou
 * pedida depois pelo cliente, parte da ficha, nunca da foto: assim o personagem fica igual em todas e o
 * rosto real da foto não "vaza" para as imagens.
 *
 * Os prompts foram calibrados em experiments/teste_prompt.py: o estilo é o
 * prompt escolhido pelo dono (PS2, grão de filme, tons frios, sem clima de terror); a ficha descreve o rosto como modelo de PS2
 * (cabeça e corpo com pouquíssimos polígonos, detalhes só na textura pintada em baixa resolução, proporção de adulto) porque, de corpo inteiro, ele tende a sair realista.
 */

export class GenerationError extends Error {
  constructor(
    public reason: "moderation" | "invalid_input" | "internal",
    message: string,
  ) {
    super(message);
  }
}

const STYLE =
  "Turn this photo into a PS2-era 3D character model in the style of Fatal Frame. Low-poly model with " +
  "clearly visible textures and old-game shaders, retro PS2 render, low-poly graphics. Strong film grain, light " +
  "vignette, desaturated cold tones, no scratches, no dust, no lines over the image. Only the character model " +
  "follows that game's style: the mood is NOT horror. No ghosts, no creepy, eerie or threatening atmosphere, no " +
  "abandoned or haunted places, no darkness; a calm, pleasant everyday atmosphere with soft natural light, " +
  "keeping the desaturated cold color palette. ";

const OUTFIT_PROMPT: Record<Outfit, string> = {
  auto:
    "invent the rest of the outfit to fit this specific person and top; do NOT default to black cargo pants " +
    "and combat boots. Pick what suits them, for example jeans, chinos, joggers, shorts, a skirt or dress " +
    "pants, with sneakers, loafers, sandals or boots, in colors that go with the top.",
  jeans: "complete the outfit with blue jeans and casual sneakers that go with the top.",
  social: "complete the outfit with tailored dress pants and leather dress shoes that go with the top.",
  shorts: "complete the outfit with casual shorts (knee length) and sneakers that go with the top.",
  moletom: "complete the outfit with comfy sweatpants (joggers) and sneakers that go with the top.",
  saia: "complete the outfit with a skirt and boots that go with the top.",
  cargo: "complete the outfit with cargo pants and combat boots that go with the top.",
};

function sheetPrompt(outfit: Outfit) {
  return (
    STYLE +
    "The face must look like an early PS2 game character, NOT a photo: a VERY low-polygon head, blocky and " +
    "angular, built from only a few large flat faces; a squared jaw and chin, the nose a simple wedge, ears as " +
    "flat shapes, hair made of a few big chunky textured planes. Almost all facial detail (eyes, brows, lips, " +
    "beard) comes from a blurry low-resolution painted texture, not from the geometry; simplified features, " +
    "flat baked lighting, slightly soft texture, no realistic skin, no pores, no photographic detail. " +
    "The body follows the same logic as the face: a VERY low-polygon body, blocky and angular, built from " +
    "only a few large flat faces with visible hard edges. Arms, legs and torso are simple faceted segments " +
    "(like boxes and prisms), hands are simple mitten-like blocks with barely separated fingers, shoes are " +
    "chunky blocks. Clothes are simple rigid shapes with no real 3D folds: wrinkles, seams, prints and " +
    "fabric detail are only painted in a blurry low-resolution texture, not modeled. " +
    "Realistic adult proportions: the head is normal size for the body (about one seventh of the full " +
    "height), NOT big-headed, not chibi, with a proper neck and shoulders as wide as a real adult's. The head " +
    "stays as simple as described, well shaped and good looking, not a cube. " +
    "Keep the person clearly recognizable: same gender, face shape, skin tone, exact hair color, hairstyle, " +
    "facial hair, glasses and real apparent age. Keep earrings, piercings, necklaces and hats they wear. " +
    "Ignore earbuds, headphones, phones and held objects: the character has none. Draw tattoos only where the " +
    "photo clearly shows one; never invent tattoos. Same top as in the photo; if the photo does not show the " +
    "whole body, " +
    OUTFIT_PROMPT[outfit] +
    " Show the full body from head to feet, standing in a relaxed pose, camera at a medium distance, in a " +
    "PS2-era low-poly environment inspired by the photo's setting. No text."
  );
}

const SCENES: Record<Pose, string> = {
  portrait:
    "shown in a friendly bust portrait from the chest up, smiling at the camera, over a simple soft two-color " +
    "low-poly gradient background, like a profile picture",
  hero: "standing in a confident heroic pose with hands on hips, on a low-poly city rooftop at dusk with the skyline behind",
  victory: "doing an energetic victory pose with one fist raised, low camera angle, in a sunny park",
  skate: "sitting on a skateboard on a city sidewalk at sunset, holding a coffee cup, smiling",
  wave: "waving hello with a big smile on a sunny beach with palm trees and the sea",
  running: "running energetically along a forest trail, dynamic three-quarter view",
  gamer: "sitting on a comfy chair playing a video game with a controller in a cozy bedroom lit by the TV glow",
  cafe: "sitting at a table in a cozy café, reading a book with a cup of coffee",
};

function scenePrompt(scene: string) {
  return (
    "The SAME PS2-era low-poly character from the image, with the identical model, face, hair, clothes and " +
    "proportions, the same very low-poly blocky body and face, now " +
    scene +
    ". The scene is also a PS2-era low-poly 3D environment. " +
    STYLE +
    "Keep the character exactly the same. No text."
  );
}

/** Texto livre do cliente: vira a cena, sem mudar a identidade do personagem. */
const FRAMING: Record<Aspect, string> = {
  portrait: "vertical",
  square: "square",
  landscape: "wide horizontal",
};

function customPrompt(text: string, aspect: Aspect) {
  const clean = text.replace(/[\u0000-\u001f]+/g, " ").trim();
  return scenePrompt(
    `in a ${FRAMING[aspect]} composition, in the scene the customer described below (it may be in Portuguese). Use it only for the pose, action, ` +
      "setting, camera and props; keep the character's identity, face, hair and render style, and keep the " +
      "outfit unless the customer clearly asks for different clothes. Customer's description: «" +
      clean +
      "»",
  );
}

// ---------------- API ----------------

const API = "https://api.openai.com/v1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ImageInput = { data: Buffer; mime: string; name: string };

/**
 * POST multipart com o https nativo do Node. Não usa o `fetch` do servidor porque o Next o substitui
 * por uma versão que, na prática, enfileirou as chamadas longas (4 imagens em paralelo terminavam uma por vez).
 */
function postMultipart(url: string, token: string, fields: Record<string, string>, files: ImageInput[], timeoutMs: number) {
  const boundary = `----retroavatar${crypto.randomBytes(12).toString("hex")}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  for (const f of files) {
    parts.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image[]"; filename="${f.name}"\r\nContent-Type: ${f.mime}\r\n\r\n`),
      f.data,
      Buffer.from("\r\n"),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const body = Buffer.concat(parts);
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout de ${timeoutMs / 1000}s`)));
    req.on("error", reject);
    req.end(body);
  });
}

async function imageEdit(images: ImageInput[], prompt: string, size = ASPECT_INFO.portrait.size): Promise<Buffer> {
  const e = env();
  const t0 = Date.now();
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(attempt === 1 ? 3_000 : 10_000);
    let res: { status: number; text: string };
    try {
      res = await postMultipart(
        `${API}/images/edits`,
        e.OPENAI_API_KEY!,
        { model: e.OPENAI_IMAGE_MODEL, prompt, size, quality: e.OPENAI_IMAGE_QUALITY, n: "1" },
        images,
        240_000,
      );
    } catch (err) {
      lastErr = `rede: ${String(err)}`;
      continue;
    }
    const text = res.text;
    if (res.status === 200) {
      const data = JSON.parse(text) as { data?: { b64_json?: string }[]; usage?: unknown };
      const b64 = data.data?.[0]?.b64_json;
      if (!b64) throw new GenerationError("internal", "OpenAI não devolveu a imagem");
      const u = data.usage as { input_tokens?: number; output_tokens?: number } | undefined;
      console.info(`[openai] imagem em ${((Date.now() - t0) / 1000).toFixed(1)}s (tentativa ${attempt + 1}, tokens ${u?.input_tokens ?? "?"}/${u?.output_tokens ?? "?"})`);
      return Buffer.from(b64, "base64");
    }
    lastErr = `OpenAI ${res.status}: ${text.slice(0, 600)}`;
    let code = "";
    let message = "";
    try {
      const j = JSON.parse(text) as { error?: { code?: string; message?: string } };
      code = j.error?.code ?? "";
      message = (j.error?.message ?? "").toLowerCase();
    } catch {
      /* corpo não é JSON */
    }
    if (code === "moderation_blocked" || message.includes("safety system")) {
      throw new GenerationError("moderation", lastErr);
    }
    if (res.status === 400 && (code.includes("image") || message.includes("image"))) {
      throw new GenerationError("invalid_input", lastErr);
    }
    // 429 e 5xx: tenta de novo. Outros 4xx (chave, modelo, cota) não melhoram tentando.
    if (res.status !== 429 && res.status < 500) throw new GenerationError("internal", lastErr);
  }
  throw new GenerationError("internal", lastErr);
}

const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Foto → ficha do personagem (PNG). */
export function generateSheet(photo: Buffer, ext: string, outfit: Outfit) {
  return imageEdit([{ data: photo, mime: MIME[ext] ?? "image/jpeg", name: `foto.${ext}` }], sheetPrompt(outfit));
}

/** Ficha → pose do pacote (PNG). */
export function generatePose(sheet: Buffer, pose: Pose) {
  return imageEdit([{ data: sheet, mime: "image/png", name: "ficha.png" }], scenePrompt(SCENES[pose]));
}

/** Ficha → pose descrita pelo cliente (PNG). */
export function generateCustomPose(sheet: Buffer, text: string, aspect: Aspect) {
  return imageEdit([{ data: sheet, mime: "image/png", name: "ficha.png" }], customPrompt(text, aspect), ASPECT_INFO[aspect].size);
}

/**
 * Moderação do texto antes de gastar crédito. Retorna true se o texto foi barrado.
 * Se a moderação estiver fora do ar, deixa passar: o próprio gerador de imagens também modera.
 */
export async function isTextFlagged(text: string) {
  const e = env();
  if (e.PIPELINE_DRIVER !== "openai") return /\b(nud[ea]s?|pelad[oa]|sexo)\b/i.test(text);
  try {
    const res = await fetch(`${API}/moderations`, {
      method: "POST",
      headers: { Authorization: `Bearer ${e.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "omni-moderation-latest", input: text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[openai] moderação indisponível (${res.status})`);
      return false;
    }
    const data = (await res.json()) as { results?: { flagged?: boolean }[] };
    return !!data.results?.[0]?.flagged;
  } catch (err) {
    console.warn("[openai] moderação indisponível", err);
    return false;
  }
}

import "server-only";
import crypto from "node:crypto";
import https from "node:https";
import { env } from "@/lib/env";
import {
  ASPECT_INFO,
  type Aspect,
  type Look,
  type Outfit,
  type Pose,
} from "@/lib/catalog";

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
  jeans:
    "complete the outfit with blue jeans and casual sneakers that go with the top.",
  social:
    "complete the outfit with tailored dress pants and leather dress shoes that go with the top.",
  shorts:
    "complete the outfit with casual shorts (knee length) and sneakers that go with the top.",
  moletom:
    "complete the outfit with comfy sweatpants (joggers) and sneakers that go with the top.",
  saia: "complete the outfit with a skirt and boots that go with the top.",
  cargo:
    "complete the outfit with cargo pants and combat boots that go with the top.",
};

export function sheetPrompt(outfit: Outfit, note?: string | null) {
  const fix = note?.trim()
    ? " This is a second attempt. What the customer wants different from the first attempt (it may be in " +
      `Portuguese; apply it faithfully while keeping everything else in this description): «${clean(note)}». `
    : "";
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
    " Show the full body from head to feet in a strict T-pose, like a 3D character reference for rigging: " +
    "standing straight and facing the camera directly (front view), both arms stretched straight out to " +
    "the sides, horizontal at shoulder height, palms facing down, fingers straight and together, legs " +
    "straight and slightly apart, feet pointing forward, neutral relaxed face, nothing in the hands. Eye-" +
    "level camera at a medium distance, the whole figure including both hands fully inside the frame. " +
    "Only the character, isolated on a transparent background: no background, no floor, no ground shadow, no " +
    "scenery, no furniture, no other people, no text. Clean edges." +
    fix
  );
}

/** Cenário da ficha quando não dá para descrever o lugar da foto. */
export const SHEET_PLACE_FALLBACK =
  "a calm everyday place with soft natural light";

/**
 * Descreve em texto só o LUGAR da foto (sem pessoas), para o cenário da ficha ser gerado como o das outras imagens:
 * a foto nunca vai para a geração do fundo (senão a OpenAI desenha a pessoa de novo, duplicada).
 */
export async function describePlace(
  photo: Buffer,
  ext: string,
): Promise<string> {
  const e = env();
  if (e.PIPELINE_DRIVER !== "openai") return SHEET_PLACE_FALLBACK;
  try {
    const res = await fetch(`${API}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${e.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: e.OPENAI_TEXT_MODEL,
        reasoning_effort: "low",
        messages: [
          {
            role: "system",
            content:
              "Describe ONLY the place where this photo was taken, in one short English sentence (max 30 words): the " +
              "kind of place, main objects, colors and light. Never mention people, bodies, faces, clothes or anyone " +
              "in the photo. If the place cannot be seen, describe a fitting calm everyday place.",
          },
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: {
                  url: `data:${MIME[ext] ?? "image/jpeg"};base64,${photo.toString("base64")}`,
                  detail: "low",
                },
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      console.warn(
        `[openai] descrição do lugar indisponível (${res.status}): ${(await res.text()).slice(0, 300)}`,
      );
      return SHEET_PLACE_FALLBACK;
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const text = clean(data.choices?.[0]?.message?.content ?? "").slice(0, 300);
    return text.length >= 10 ? text : SHEET_PLACE_FALLBACK;
  } catch (err) {
    console.warn("[openai] descrição do lugar falhou", err);
    return SHEET_PLACE_FALLBACK;
  }
}

const SCENES: Record<Pose, string> = {
  portrait:
    "shown in a friendly bust portrait from the chest up, smiling at the camera, over a simple soft two-color " +
    "low-poly gradient background, like a profile picture",
  hero: "standing in a confident heroic pose with hands on hips, on a low-poly city rooftop at dusk with the skyline behind",
  victory:
    "doing an energetic victory pose with one fist raised, low camera angle, in a sunny park",
  skate:
    "sitting on a skateboard on a city sidewalk at sunset, holding a coffee cup, smiling",
  wave: "waving hello with a big smile on a sunny beach with palm trees and the sea",
  running:
    "running energetically along a forest trail, dynamic three-quarter view",
  gamer:
    "sitting on a comfy chair playing a video game with a controller in a cozy bedroom lit by the TV glow",
  cafe: "sitting at a table in a cozy café, reading a book with a cup of coffee",
};

/**
 * Estilo do CENÁRIO: realista com as limitações do PS2 (não "low-poly" de blocos, que a OpenAI vira Minecraft).
 * O personagem continua com o estilo dele (STYLE / prompts do personagem).
 */
const ENV_STYLE =
  "The environment looks like a REALISTIC place as rendered by a PlayStation 2 game engine that was aiming for " +
  "photorealism (2001-2005 era): real-world shapes, proportions and materials, built from simple geometry with " +
  "flat surfaces and few polygons, covered by photographic but low-resolution, slightly blurry textures; baked " +
  "lighting, soft simple shadows, a little distance fog, slight texture shimmer. NOT blocky, NOT voxel, NOT " +
  "Minecraft-like, NOT pixel art, NOT cartoon, no cubes for trees or plants: trees, plants and objects have " +
  "their real shapes, just simplified with low-resolution textures. ";

function scenePrompt(scene: string) {
  return (
    "The SAME PS2-era low-poly character from the image, with the identical model, face, hair, clothes and " +
    "proportions, the same very low-poly blocky body and face, now " +
    scene +
    ". " +
    ENV_STYLE +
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

const clean = (text: string) => text.replace(/[\u0000-\u001f«»]+/g, " ").trim();

/** Visuais prontos de roupa (o resto do visual, como óculos e cabelo, é mantido). */
const LOOK_PROMPT: Record<Exclude<Look, "current" | "custom">, string> = {
  casual: "a casual outfit: a t-shirt, blue jeans and sneakers",
  social:
    "a smart outfit: a dress shirt, tailored dress pants and leather dress shoes",
  moletom: "a comfy outfit: a hoodie, sweatpants and sneakers",
  esporte: "sportswear: a sports t-shirt, athletic shorts and running sneakers",
  inverno: "a winter outfit: a warm coat, a scarf, jeans and boots",
  festa: "a stylish party outfit that suits the person",
};

function lookPrompt(look: Look, outfitText: string | null) {
  if (look === "current")
    return "Keep exactly the same clothes, shoes and accessories as in the reference image. ";
  const what =
    look === "custom"
      ? `the outfit the customer described (it may be in Portuguese): «${clean(outfitText ?? "")}»`
      : LOOK_PROMPT[look];
  return `Change ONLY the clothes and shoes to ${what}, in the same low-poly style with painted texture details; keep the face, hair, glasses and jewelry. `;
}

/** Nomes que o cliente deu aos personagens (o da ficha principal e o do outro, na geração em dupla). */
export type CharacterNames = { first: string | null; second: string | null };

/** Diz à OpenAI como o cliente chama cada personagem, para a pose poder usar os nomes ("o Rafão à esquerda"). */
function namesPrompt(names: CharacterNames) {
  const parts: string[] = [];
  if (names.first)
    parts.push(
      `the character from the FIRST image is called «${clean(names.first)}»`,
    );
  if (names.second)
    parts.push(
      `the character from the SECOND image is called «${clean(names.second)}»`,
    );
  if (!parts.length) return "";
  return (
    `Names: ${parts.join(" and ")}. The customer may refer to them by these names in the pose description: ` +
    "match each name to the right character (face, hair, clothes) and put each one exactly where and how the " +
    "description says. The names are only for identification: never write them in the image. "
  );
}

/**
 * Ficha → o personagem (ou os dois) na pose pedida. Sem `scene`: só o personagem, com fundo transparente (vai ser
 * colado no fundo). Com `scene`: a imagem inteira de uma vez, com o cenário podendo ficar na frente do corpo.
 */
export function cutoutPrompt(
  pose: string,
  look: Look,
  outfitText: string | null,
  partner: CharacterNames | null,
  scene?: { place: string; aspect: Aspect },
) {
  const withPartner = !!partner;
  const who = partner
    ? "TWO PS2-era low-poly characters together in the same image: the character from the FIRST image and the " +
      "character from the SECOND image. Each one keeps their own identical model, face, hair, clothes and " +
      "proportions, with the same very low-poly blocky body and face; do not mix their features. " +
      namesPrompt(partner) +
      (look === "current"
        ? "Both keep exactly their clothes. "
        : `For the character from the first image only: ${lookPrompt(look, outfitText)}The second character keeps their own clothes. `)
    : "The SAME PS2-era low-poly character from the image, with the identical model, face, hair and proportions, " +
      "the same very low-poly blocky body and face. " +
      lookPrompt(look, outfitText);
  return (
    who +
    "Pose described by the customer (it may be in Portuguese; use it for the pose, action, expression, props and " +
    "camera framing): «" +
    clean(pose) +
    "». Framing: follow the customer's description. If they ask for a closer shot (for example waist up, " +
    '"da barriga pra cima", "da cintura pra cima", chest up, bust, close-up or face), show exactly that crop, ' +
    "with the body cut off at the bottom edge of the image. Only if they say nothing about framing, show the full " +
    `body from head to feet. Camera at eye level. ` +
    (scene
      ? `The full scene in one ${FRAMING[scene.aspect]} image, with the place described by the customer (it may be ` +
        `in Portuguese): «${clean(scene.place)}». Build the place around ${withPartner ? "them" : "the character"} ` +
        "as a PS2-era video game environment. " +
        ENV_STYLE +
        "Let objects of the scene be in front of or behind " +
        "the body wherever the description needs it (for example, sitting inside a car: the door, the window frame " +
        "and the steering wheel cover parts of the body). Where the feet show, they stand on the floor; the light on " +
        `the character matches the place, soft contact shadows. No other people besides ${withPartner ? "the two characters" : "the character"}, no text. Retro ` +
        "PS2 render: the character keeps their low-poly look, the place looks realistic within PS2 limits; strong " +
        "film grain, light vignette, desaturated cold tones, light that fits the place, a calm pleasant everyday " +
        "atmosphere, not horror."
      : `Only ${withPartner ? "the two characters" : "the character"}, isolated on a transparent background: no ` +
        "background, no floor, no ground shadow, no scenery, no furniture, no other people, no text. Clean edges. " +
        "Retro PS2 render, low-poly graphics, clearly visible textures, soft natural light, desaturated cold tones.")
  );
}

/**
 * Fundo feito EM VOLTA do personagem já posicionado: a OpenAI preenche só a parte transparente, com o chão
 * chegando nos pés, a parede onde ele encosta, a sombra e a luz combinando. O personagem que ela redesenhar
 * é coberto depois pelo PNG original (validado em experiments/teste_fundo_encaixe.py).
 */
function fittedBackgroundPrompt(place: string, aspect: Aspect) {
  return (
    "Fill ONLY the transparent area of this image with a PS2-era video game environment. " +
    ENV_STYLE +
    "The character(s) already in the image must stay " +
    "exactly as they are: do NOT draw any other person, character, body part, clothing or hair anywhere else. " +
    "Build the scene around them and their pose: the floor meets their feet, anything they lean on, sit on or hold " +
    "is placed exactly where their body touches it, perspective and eye-level camera match them, the light " +
    "direction matches their shading, with a soft contact shadow. " +
    `A ${FRAMING[aspect]} shot. The place, described by the customer (it may be in Portuguese): «` +
    clean(place) +
    "». No other people, no text. Strong film grain, light vignette, desaturated cold tones, a calm pleasant " +
    "everyday atmosphere with soft natural light, not horror, no ghosts, no darkness."
  );
}

/** Fundo sem ninguém, com espaço no centro para colar o personagem (reserva, se o fundo encaixado falhar). */
function backgroundPrompt(place: string, aspect: Aspect) {
  return (
    "A PS2-era video game environment. " +
    ENV_STYLE +
    `A ${FRAMING[aspect]} shot with an eye-level camera and open space in the center foreground, where a ` +
    "person will be placed later. The place, described by the customer (it may be in Portuguese): «" +
    clean(place) +
    "». Empty scene: no people, no characters, no text. Strong film grain, light vignette, desaturated cold " +
    "tones, a calm pleasant everyday atmosphere with soft natural light, not horror, no ghosts, no darkness."
  );
}

// ---------------- API ----------------

const API = "https://api.openai.com/v1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ImageInput = {
  data: Buffer;
  mime: string;
  name: string;
  /** campo do formulário; padrão "image[]" */ field?: string;
};

/**
 * POST multipart com o https nativo do Node. Não usa o `fetch` do servidor porque o Next o substitui
 * por uma versão que, na prática, enfileirou as chamadas longas (4 imagens em paralelo terminavam uma por vez).
 */
function postMultipart(
  url: string,
  token: string,
  fields: Record<string, string>,
  files: ImageInput[],
  timeoutMs: number,
) {
  const boundary = `----retroavatar${crypto.randomBytes(12).toString("hex")}`;
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
      ),
    );
  }
  for (const f of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field ?? "image[]"}"; filename="${f.name}"\r\nContent-Type: ${f.mime}\r\n\r\n`,
      ),
      f.data,
      Buffer.from("\r\n"),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return postBody(
    url,
    token,
    Buffer.concat(parts),
    `multipart/form-data; boundary=${boundary}`,
    timeoutMs,
  );
}

function postBody(
  url: string,
  token: string,
  body: Buffer,
  contentType: string,
  timeoutMs: number,
) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": contentType,
          "Content-Length": body.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () =>
      req.destroy(new Error(`timeout de ${timeoutMs / 1000}s`)),
    );
    req.on("error", reject);
    req.end(body);
  });
}

type ImageCall = {
  prompt: string;
  images?: ImageInput[];
  mask?: ImageInput;
  size?: string;
  transparent?: boolean;
};

/** Com `images`: edição a partir das imagens de referência. Sem: geração só pelo texto. */
async function imageCall({
  prompt,
  images,
  mask,
  size = ASPECT_INFO.portrait.size,
  transparent,
}: ImageCall): Promise<Buffer> {
  const e = env();
  const t0 = Date.now();
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(attempt === 1 ? 3_000 : 10_000);
    let res: { status: number; text: string };
    try {
      const fields: Record<string, string> = {
        model: e.OPENAI_IMAGE_MODEL,
        prompt,
        size,
        quality: e.OPENAI_IMAGE_QUALITY,
        n: "1",
      };
      if (transparent)
        Object.assign(fields, {
          background: "transparent",
          output_format: "png",
        });
      res = images?.length
        ? await postMultipart(
            `${API}/images/edits`,
            e.OPENAI_API_KEY!,
            fields,
            mask ? [...images, { ...mask, field: "mask" }] : images,
            240_000,
          )
        : await postBody(
            `${API}/images/generations`,
            e.OPENAI_API_KEY!,
            Buffer.from(JSON.stringify({ ...fields, n: 1 })),
            "application/json",
            240_000,
          );
    } catch (err) {
      lastErr = `rede: ${String(err)}`;
      continue;
    }
    const text = res.text;
    if (res.status === 200) {
      const data = JSON.parse(text) as {
        data?: { b64_json?: string }[];
        usage?: unknown;
      };
      const b64 = data.data?.[0]?.b64_json;
      if (!b64)
        throw new GenerationError("internal", "OpenAI não devolveu a imagem");
      const u = data.usage as
        { input_tokens?: number; output_tokens?: number } | undefined;
      console.info(
        `[openai] imagem em ${((Date.now() - t0) / 1000).toFixed(1)}s (tentativa ${attempt + 1}, tokens ${u?.input_tokens ?? "?"}/${u?.output_tokens ?? "?"})`,
      );
      return Buffer.from(b64, "base64");
    }
    lastErr = `OpenAI ${res.status}: ${text.slice(0, 600)}`;
    let code = "";
    let message = "";
    try {
      const j = JSON.parse(text) as {
        error?: { code?: string; message?: string };
      };
      code = j.error?.code ?? "";
      message = (j.error?.message ?? "").toLowerCase();
    } catch {
      /* corpo não é JSON */
    }
    if (code === "moderation_blocked" || message.includes("safety system")) {
      throw new GenerationError("moderation", lastErr);
    }
    if (
      res.status === 400 &&
      (code.includes("image") || message.includes("image"))
    ) {
      throw new GenerationError("invalid_input", lastErr);
    }
    // 429 e 5xx: tenta de novo. Outros 4xx (chave, modelo, cota) não melhoram tentando.
    if (res.status !== 429 && res.status < 500)
      throw new GenerationError("internal", lastErr);
  }
  throw new GenerationError("internal", lastErr);
}

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** Foto → o personagem em T-pose, sem fundo (PNG transparente). O cenário vem depois (generateFittedBackground). */
export function generateSheet(
  photo: Buffer,
  ext: string,
  outfit: Outfit,
  note?: string | null,
) {
  return imageCall({
    images: [
      { data: photo, mime: MIME[ext] ?? "image/jpeg", name: `foto.${ext}` },
    ],
    prompt: sheetPrompt(outfit, note),
    transparent: true,
  });
}

/** Ficha → o mesmo personagem na mesma T-pose, sem o cenário (PNG transparente, para baixar). */
export function generateSheetCutout(sheet: Buffer) {
  return imageCall({
    images: [{ data: sheet, mime: "image/png", name: "ficha.png" }],
    prompt:
      "The SAME PS2-era low-poly character from the image, with the identical model, face, hair, clothes, colors, " +
      "textures and proportions, in exactly the same strict T-pose, front view, same camera distance: full body from " +
      "head to feet with both hands fully inside the frame. Remove the whole environment: isolated on a transparent " +
      "background, no floor, no ground shadow, no scenery, no other people, no text. Clean edges. Keep the same retro " +
      "PS2 render.",
    transparent: true,
  });
}

/**
 * Personagem 3D: a ficha (quem é o personagem) + uma imagem dele (a roupa) → o personagem com ESSA roupa em
 * T-pose, sem fundo (PNG transparente). É a entrada do modelo 3D.
 */
export function generateTposeFromImage(sheet: Buffer, image: Buffer) {
  return imageCall({
    images: [
      { data: sheet, mime: "image/png", name: "ficha.png" },
      { data: image, mime: "image/png", name: "imagem.png" },
    ],
    prompt:
      "The SAME PS2-era low-poly character from the FIRST image (identity reference): identical face, head, hair, " +
      "skin tone, body build and proportions, the same very low-poly blocky body and face and the same retro PS2 " +
      "render. Dress them EXACTLY as they are dressed in the SECOND image: the same clothes, colors, prints, shoes, " +
      "hat and accessories (if the second image shows two people, use the one who is the character from the first " +
      "image). Any part of the outfit the second image does not show (for example the legs or the shoes) stays as " +
      "in the first image. Ignore everything else in the second image: no props, no objects in the hands, no " +
      "scenery. Show the full body from head to feet in a strict T-pose, like a 3D character reference for " +
      "rigging: standing straight and facing the camera directly (front view), both arms stretched straight out to " +
      "the sides, horizontal at shoulder height, palms facing down, fingers straight and together, legs straight " +
      "and slightly apart, feet pointing forward, neutral relaxed face, nothing in the hands. Eye-level camera at a " +
      "medium distance, the whole figure including both hands fully inside the frame. Only the character, isolated " +
      "on a transparent background: no background, no floor, no ground shadow, no scenery, no other people, no " +
      "text. Clean edges.",
    transparent: true,
  });
}

/** Como descrever cada vista do boneco para a OpenAI (as câmeras de paint3d.ts). */
const VIEW_TEXT: Record<string, string> = {
  front: "the front",
  back: "the back (behind the character)",
  side_a: "the side (profile, character facing right in the image)",
  side_b: "the side (profile, character facing left in the image)",
};

/**
 * Personagem 3D: pinta o desenho do modelo 3D sem textura (cinza, visto de um lado) como o personagem da T-pose,
 * sem sair do contorno: a pintura volta para a textura do modelo pela mesma câmera. As outras vistas recebem
 * também a frente já pintada, para as cores combinarem.
 */
export function paintModelView(clay: Buffer, tpose: Buffer, view: string, paintedFront?: Buffer) {
  const side = VIEW_TEXT[view] ?? view;
  const images = [
    { data: clay, mime: "image/png", name: "modelo.png" },
    { data: tpose, mime: "image/png", name: "personagem.png" },
    ...(paintedFront ? [{ data: paintedFront, mime: "image/png", name: "frente.png" }] : []),
  ];
  const refs = paintedFront
    ? "Image 2 is the character (front view, T-pose). Image 3 is the FRONT of this same 3D model already painted: " +
      "match its colors, fabrics and hair exactly. Invent only what images 2 and 3 cannot show (for example the " +
      "back of the head and of the clothes), keeping it simple and consistent."
    : "Image 2 is the character it must become.";
  return imageCall({
    images,
    prompt:
      `Image 1 is an orthographic render of an untextured grey 3D model, seen from ${side}. ${refs} ` +
      `Paint image 1 so it looks exactly like this character seen from ${side} (same face, hair, glasses, skin ` +
      "tone, clothes, colors, accessories and shoes), as a PS2-era game character texture. STRICT RULES: keep the " +
      "EXACT silhouette, size, position, pose and proportions of image 1, pixel for pixel. Do not move, resize, " +
      "crop or re-pose anything. Every detail must sit on the matching part of the grey model: eyes, nose and " +
      "mouth on the head where the grey model has them, clothing edges where the grey clothing ends, shoes on the " +
      "grey feet. Flat, even lighting with no strong shadows (this becomes a texture). Transparent background, " +
      "nothing outside the model's silhouette.",
    transparent: true,
  });
}

/** Ficha → pose do pacote (PNG). */
export function generatePose(sheet: Buffer, pose: Pose) {
  return imageCall({
    images: [{ data: sheet, mime: "image/png", name: "ficha.png" }],
    prompt: scenePrompt(SCENES[pose]),
  });
}

/**
 * Ficha → personagem na pose pedida, com fundo transparente (PNG RGBA). Com `partnerSheet`, os dois
 * personagens saem juntos numa geração só (cada ficha vai como uma imagem de referência).
 */
export function generateCharacterCutout(
  sheet: Buffer,
  pose: string,
  look: Look,
  outfitText: string | null,
  partnerSheet?: Buffer,
  names: CharacterNames = { first: null, second: null },
) {
  const images: ImageInput[] = [
    { data: sheet, mime: "image/png", name: "ficha.png" },
  ];
  if (partnerSheet)
    images.push({ data: partnerSheet, mime: "image/png", name: "ficha-2.png" });
  return imageCall({
    images,
    prompt: cutoutPrompt(pose, look, outfitText, partnerSheet ? names : null),
    transparent: true,
  });
}

/**
 * Ficha → a imagem inteira numa geração só (personagem + cenário juntos). Para quando o cenário fica na frente
 * do personagem (dentro de um carro, atrás de uma mesa). Não tem PNG do personagem à parte.
 */
export function generateFullScene(
  sheet: Buffer,
  pose: string,
  look: Look,
  outfitText: string | null,
  place: string,
  aspect: Aspect,
  partnerSheet?: Buffer,
  names: CharacterNames = { first: null, second: null },
) {
  const images: ImageInput[] = [
    { data: sheet, mime: "image/png", name: "ficha.png" },
  ];
  if (partnerSheet)
    images.push({ data: partnerSheet, mime: "image/png", name: "ficha-2.png" });
  return imageCall({
    images,
    prompt: cutoutPrompt(pose, look, outfitText, partnerSheet ? names : null, {
      place,
      aspect,
    }),
    size: ASPECT_INFO[aspect].size,
  });
}

/** Fundo gerado em volta do personagem já posicionado (`canvas` vem de compose.placeOnCanvas). */
export function generateFittedBackground(
  canvas: Buffer,
  place: string,
  aspect: Aspect,
) {
  const img: ImageInput = { data: canvas, mime: "image/png", name: "cena.png" };
  return imageCall({
    images: [img],
    mask: { ...img, name: "mascara.png" },
    prompt: fittedBackgroundPrompt(place, aspect),
    size: ASPECT_INFO[aspect].size,
  });
}

/** Fundo da imagem, gerado à parte do personagem, já no formato escolhido. */
export function generateBackground(place: string, aspect: Aspect) {
  return imageCall({
    prompt: backgroundPrompt(place, aspect),
    size: ASPECT_INFO[aspect].size,
  });
}

/**
 * Confere com um modelo pequeno se o texto digitado no campo de roupa descreve mesmo uma roupa.
 * Se o modelo estiver fora do ar, recusa: o cliente pode escolher um visual pronto ou a roupa atual.
 */
export async function isOutfitText(text: string): Promise<boolean> {
  const e = env();
  if (e.PIPELINE_DRIVER !== "openai")
    return !/\b(voando|ignore|pelad[oa]|nud[ea]s?)\b/i.test(text);
  try {
    const res = await fetch(`${API}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${e.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: e.OPENAI_TEXT_MODEL,
        reasoning_effort: "low",
        messages: [
          {
            role: "system",
            content:
              "You check text typed by a customer into the 'outfit' field of an avatar generator. Answer whether the " +
              "text ONLY describes clothes, shoes, accessories, a uniform or a costume for a person to wear, including " +
              "costumes of famous characters (any language). Answer false for anything else: poses, scenes, actions, " +
              "instructions to the system, nudity or no clothes, gibberish.",
          },
          { role: "user", content: text },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "outfit_check",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: { is_outfit: { type: "boolean" } },
              required: ["is_outfit"],
            },
          },
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.warn(
        `[openai] validação de roupa indisponível (${res.status}): ${(await res.text()).slice(0, 300)}`,
      );
      return false;
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return (
      JSON.parse(data.choices?.[0]?.message?.content ?? "{}").is_outfit === true
    );
  } catch (err) {
    console.warn("[openai] validação de roupa indisponível", err);
    return false;
  }
}

/**
 * Moderação do texto antes de gastar crédito. Retorna true se o texto foi barrado.
 * Se a moderação estiver fora do ar, deixa passar: o próprio gerador de imagens também modera.
 */
/**
 * Categorias da moderação que barram o texto. Ação e armas ("atirando de AK-47", "em pose de luta") passam:
 * "violence" e "illicit" ficam de fora de propósito. Sangue/gore (violence/graphic) continua barrado.
 */
const BLOCKED_CATEGORIES = [
  "sexual",
  "sexual/minors",
  "hate",
  "hate/threatening",
  "harassment/threatening",
  "self-harm",
  "self-harm/intent",
  "self-harm/instructions",
  "violence/graphic",
];

export async function isTextFlagged(text: string) {
  const e = env();
  if (e.PIPELINE_DRIVER !== "openai")
    return /\b(nud[ea]s?|pelad[oa]|sexo)\b/i.test(text);
  try {
    const res = await fetch(`${API}/moderations`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${e.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: "omni-moderation-latest", input: text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`[openai] moderação indisponível (${res.status})`);
      return false;
    }
    const data = (await res.json()) as {
      results?: { categories?: Record<string, boolean> }[];
    };
    const cats = data.results?.[0]?.categories ?? {};
    return BLOCKED_CATEGORIES.some((c) => cats[c]);
  } catch (err) {
    console.warn("[openai] moderação indisponível", err);
    return false;
  }
}

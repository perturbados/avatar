/**
 * Vídeo da animação do personagem 3D, feito quadro a quadro no navegador (sem gravar a tela): todos os
 * quadros, em 1080x1440, na qualidade alta do codificador. Só roda no navegador (three.js + WebCodecs).
 *
 * Formatos:
 * - "mp4": com o fundo do site (degradê escuro) e sombra no chão.
 * - "green": MP4 com fundo verde, para recortar no CapCut/InShot (chroma key).
 * - "webm": sem fundo (transparente), para pôr o personagem em cima de outro vídeo.
 * - "png": sequência de PNGs sem fundo num ZIP (abre em qualquer editor de vídeo), em 720x960 para o ZIP não
 *   ficar enorme (PNG não comprime entre quadros como o vídeo).
 */
export type VideoFormat = "mp4" | "green" | "webm" | "png";

const W = 1080;
const H = 1440;
const FPS = 30;
const PNG_W = 720;
const PNG_H = 960;
const FOV = 30;
/** Pelo menos 3 s (repete a animação curta), no máximo 30 s. */
const MIN_S = 3;
const MAX_S = 30;
export const BG = ["#2a3242", "#141820"] as const;
const GREEN = "#00b140";

/** O navegador grava vídeo (WebCodecs)? Sem isso, só os PNGs. */
export function canEncodeVideo() {
  return typeof window !== "undefined" && "VideoEncoder" in window;
}

export async function exportAnimation(
  glbUrl: string,
  animation: string | undefined,
  format: VideoFormat,
  onProgress: (fraction: number) => void,
): Promise<{ blob: Blob; ext: string }> {
  const scene = await Scene.load(glbUrl, animation);
  try {
    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const ctx = out.getContext("2d")!;
    const opaque = format === "mp4" || format === "green";
    const draw = (i: number) => {
      scene.render(i / FPS);
      ctx.clearRect(0, 0, W, H);
      if (format === "mp4") scene.background(ctx);
      if (format === "green") {
        ctx.fillStyle = GREEN;
        ctx.fillRect(0, 0, W, H);
      }
      if (format === "mp4") scene.shadow(ctx);
      ctx.drawImage(scene.canvas, 0, 0);
    };
    const frames = Math.round(scene.seconds * FPS);

    if (format === "png") return { blob: await pngZip(out, frames, draw, onProgress), ext: "zip" };
    return await encode(out, frames, draw, opaque, onProgress);
  } finally {
    scene.dispose();
  }
}

async function encode(
  canvas: HTMLCanvasElement,
  frames: number,
  draw: (i: number) => void,
  opaque: boolean,
  onProgress: (f: number) => void,
) {
  const mb = await import("mediabunny");
  // MP4 (H.264) abre em tudo; se o navegador não codifica H.264, sai WebM (VP9). Transparente: só WebM/VP9.
  const mp4 = opaque && (await mb.canEncodeVideo("avc", { width: W, height: H }));
  const output = new mb.Output({
    format: mp4 ? new mb.Mp4OutputFormat({ fastStart: "in-memory" }) : new mb.WebMOutputFormat(),
    target: new mb.BufferTarget(),
  });
  const source = new mb.CanvasSource(canvas, {
    codec: mp4 ? "avc" : "vp9",
    bitrate: mb.QUALITY_VERY_HIGH,
    alpha: opaque ? "discard" : "keep",
  });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  for (let i = 0; i < frames; i++) {
    draw(i);
    await source.add(i / FPS, 1 / FPS);
    onProgress((i + 1) / frames);
    if (i % 10 === 0) await new Promise((r) => setTimeout(r)); // deixa a página responder
  }
  await output.finalize();
  const type = mp4 ? "video/mp4" : "video/webm";
  return { blob: new Blob([output.target.buffer!], { type }), ext: mp4 ? "mp4" : "webm" };
}

async function pngZip(canvas: HTMLCanvasElement, frames: number, draw: (i: number) => void, onProgress: (f: number) => void) {
  const { zipSync } = await import("fflate");
  const files: Record<string, Uint8Array> = {};
  const small = document.createElement("canvas");
  small.width = PNG_W;
  small.height = PNG_H;
  const ctx = small.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  for (let i = 0; i < frames; i++) {
    draw(i);
    ctx.clearRect(0, 0, PNG_W, PNG_H);
    ctx.drawImage(canvas, 0, 0, PNG_W, PNG_H);
    const png = await new Promise<Blob>((ok, fail) => small.toBlob((b) => (b ? ok(b) : fail(new Error("png"))), "image/png"));
    files[`quadro_${String(i + 1).padStart(4, "0")}.png`] = new Uint8Array(await png.arrayBuffer());
    onProgress((i + 1) / frames);
  }
  files["LEIA-ME.txt"] = new TextEncoder().encode(
    `Sequência de ${frames} imagens PNG com fundo transparente, ${FPS} quadros por segundo (${PNG_W}x${PNG_H}).\r\n` +
      "No editor de vídeo, importe como sequência de imagens (Premiere, After Effects, DaVinci Resolve, Blender).\r\n",
  );
  // PNG já é comprimido: o ZIP só junta os arquivos
  return new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: "application/zip" });
}

type Three = typeof import("three");

/** O boneco com a animação escolhida, numa câmera fixa de frente (a mesma do visualizador do site). */
class Scene {
  private constructor(
    private T: Three,
    private renderer: import("three").WebGLRenderer,
    private scene: import("three").Scene,
    private camera: import("three").PerspectiveCamera,
    private mixer: import("three").AnimationMixer | null,
    /** Duração do vídeo, em segundos (voltas inteiras da animação). */
    readonly seconds: number,
    private feet: { x: number; y: number; w: number },
  ) {}

  get canvas() {
    return this.renderer.domElement;
  }

  static async load(url: string, animation?: string) {
    const T = await import("three");
    const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
    const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
    const gltf = await new GLTFLoader().loadAsync(url);

    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.NeutralToneMapping; // o mesmo do visualizador (model-viewer)

    const scene = new T.Scene();
    const pmrem = new T.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.add(gltf.scene);

    // enquadra pelo tamanho na T-pose. O Tripo exporta o boneco olhando para +X: câmera em +X, um pouco acima.
    const box = new T.Box3().setFromObject(gltf.scene, true);
    const size = box.getSize(new T.Vector3());
    const center = box.getCenter(new T.Vector3());
    const tan = Math.tan(((FOV / 2) * Math.PI) / 180);
    const dist = Math.max((size.y * 1.4) / 2 / tan, (size.z * 1.15) / 2 / (tan * (W / H))) + size.x / 2;
    const camera = new T.PerspectiveCamera(FOV, W / H, dist / 100, dist * 10);
    const tilt = (8 * Math.PI) / 180;
    camera.position.set(center.x + dist * Math.cos(tilt), center.y + dist * Math.sin(tilt), center.z);
    camera.lookAt(center);
    camera.updateMatrixWorld();

    // pés na tela (para a sombra)
    const ground = new T.Vector3(center.x, box.min.y, center.z).project(camera);
    const feet = { x: ((ground.x + 1) / 2) * W, y: ((1 - ground.y) / 2) * H, w: W * 0.22 };

    const clip =
      gltf.animations.find((c) => c.name === animation) ?? (animation ? null : gltf.animations[0]) ?? gltf.animations[0];
    let mixer: import("three").AnimationMixer | null = null;
    let seconds = MIN_S;
    if (clip) {
      mixer = new T.AnimationMixer(gltf.scene);
      mixer.clipAction(clip).play();
      const d = Math.max(0.5, clip.duration);
      seconds = Math.min(MAX_S, d * Math.max(1, Math.ceil(MIN_S / d)));
    }
    return new Scene(T, renderer, scene, camera, mixer, seconds, feet);
  }

  render(t: number) {
    this.mixer?.setTime(t);
    this.renderer.render(this.scene, this.camera);
  }

  background(ctx: CanvasRenderingContext2D) {
    const g = ctx.createRadialGradient(W / 2, H * 0.4, W * 0.05, W / 2, H * 0.4, H * 0.8);
    g.addColorStop(0, BG[0]);
    g.addColorStop(1, BG[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  /** Sombra suave no chão, debaixo dos pés. */
  shadow(ctx: CanvasRenderingContext2D) {
    const { x, y, w } = this.feet;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, 0.18);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, w);
    g.addColorStop(0, "rgba(0,0,0,0.45)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(-w, -w, w * 2, w * 2);
    ctx.restore();
  }

  dispose() {
    this.scene.environment?.dispose();
    this.scene.traverse((o) => {
      const m = o as import("three").Mesh;
      m.geometry?.dispose();
      for (const mat of [m.material].flat()) {
        if (!mat) continue;
        for (const v of Object.values(mat)) if (v instanceof this.T.Texture) v.dispose();
        mat.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

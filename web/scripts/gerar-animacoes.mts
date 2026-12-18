/**
 * Monta a biblioteca de animações reaproveitadas (src/assets/animacoes.json), rodado UMA vez (custa US$ 0,10 por
 * animação no Tripo). Gera cada animação da seleção no boneco de referência (já com esqueleto ActorCore, tarefa de
 * rig com menos de 7 dias), com o boneco no lugar, e guarda só o giro dos ossos (sem malha nem textura).
 *
 * Uso: node_modules/.bin/jiti scripts/gerar-animacoes.mts <task_id do rig> <rig.glb> <pasta de cache>
 * A chave do Tripo vem do arquivo `keytripo` na raiz do repositório (nunca é impressa). Animações já baixadas
 * na pasta de cache não são geradas de novo.
 */
import fs from "node:fs";
import path from "node:path";
import { SELECTED_ANIMATIONS } from "../src/lib/catalog";
import { extractClip, type AnimLibrary } from "../src/lib/anim-library";

const [rigTask, rigPath, cache] = process.argv.slice(2);
if (!rigTask || !rigPath || !cache) {
  console.error("uso: gerar-animacoes.mts <task_id do rig> <rig.glb> <pasta de cache>");
  process.exit(1);
}
const root = path.resolve(import.meta.dirname, "..", "..");
const key = fs.readFileSync(path.join(root, "keytripo"), "utf8").trim();
const BASE = "https://openapi.tripo3d.ai/v3";
const H = { Authorization: `Bearer ${key}`, "User-Agent": "retro-avatar/1.0" };

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(BASE + p, {
    method,
    headers: body ? { ...H, "Content-Type": "application/json" } : H,
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json();
  if (j.code !== 0) throw new Error(`${p}: ${res.status} ${j.code} ${j.message ?? ""}`);
  return j.data;
}

async function generate(preset: string, dest: string) {
  const { task_id } = await call("POST", "/animations/retarget", {
    input: rigTask,
    animation: `preset:biped:${preset}`,
    out_format: "glb",
    animate_in_place: true,
  });
  for (;;) {
    await new Promise((r) => setTimeout(r, 4000));
    const t = await call("GET", `/tasks/${task_id}`);
    if (t.status === "success") {
      const res = await fetch(t.output.model_url, { headers: { "User-Agent": H["User-Agent"] } });
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      console.log(`  ${preset}: pronto (US$ ${t.cost_amount})`);
      return;
    }
    if (["failed", "cancelled", "banned", "expired"].includes(t.status)) throw new Error(`${preset}: ${t.status}`);
  }
}

fs.mkdirSync(cache, { recursive: true });
const rig = fs.readFileSync(rigPath);
const lib: AnimLibrary = { version: 1, bones: [], hipHeight: 0, clips: {} };
for (const id of SELECTED_ANIMATIONS) {
  const file = path.join(cache, `${id}.glb`);
  if (!fs.existsSync(file)) await generate(id, file);
  const ex = extractClip(rig, fs.readFileSync(file));
  lib.bones = ex.bones;
  lib.hipHeight = ex.hipHeight;
  lib.clips[id] = ex.clip;
  console.log(`  ${id}: ${ex.clip.frames} quadros`);
}
const out = path.join(import.meta.dirname, "..", "src", "assets", "animacoes.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(lib));
console.log(`biblioteca: ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)`);

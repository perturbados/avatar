import "server-only";

/**
 * GLB de exemplo para o modo simulado (PIPELINE_DRIVER=mock): um bloco colorido do tamanho de uma pessoa,
 * sem luz (unlit). Com `animationName`, o bloco gira em volta do eixo vertical (2 s, em loop), para testar o
 * visualizador e a gravação do vídeo sem gastar com o Tripo.
 */
export function renderMockGlb(opts: { animations?: readonly string[]; color?: [number, number, number] } = {}) {
  const [w, h, d] = [0.45, 1.7, 0.25];
  const x = w / 2;
  const z = d / 2;
  // 8 cantos do bloco, de y=0 (pés) a y=h (cabeça)
  const pos = new Float32Array([-x, 0, -z, x, 0, -z, x, h, -z, -x, h, -z, -x, 0, z, x, 0, z, x, h, z, -x, h, z]);
  const idx = new Uint16Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 1, 2, 6, 1, 6, 5, 0, 4, 7, 0, 7, 3,
  ]);
  const parts: Buffer[] = [Buffer.from(pos.buffer), Buffer.from(idx.buffer)];
  const views: { buffer: number; byteOffset: number; byteLength: number; target?: number }[] = [];
  let offset = 0;
  const addView = (buf: Buffer, target?: number) => {
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) });
    const pad = (4 - (buf.length % 4)) % 4;
    offset += buf.length + pad;
    if (pad) parts.splice(parts.indexOf(buf) + 1, 0, Buffer.alloc(pad));
  };
  addView(parts[0], 34962);
  addView(parts[1], 34963);

  const accessors: object[] = [
    { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-x, 0, -z], max: [x, h, z] },
    { bufferView: 1, componentType: 5123, count: idx.length, type: "SCALAR" },
  ];
  const gltf: Record<string, unknown> = {
    asset: { version: "2.0", generator: "retro-avatar mock" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "personagem", mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [
      {
        pbrMetallicRoughness: { baseColorFactor: [...(opts.color ?? [0.55, 0.36, 0.96]), 1], metallicFactor: 0, roughnessFactor: 1 },
        extensions: { KHR_materials_unlit: {} },
      },
    ],
    accessors,
    bufferViews: views,
  };
  if (opts.animations?.length) {
    // 0°, 180° e 360° em volta de Y, em 2 s (todas as animações do exemplo são o mesmo giro)
    const tb = Buffer.from(new Float32Array([0, 1, 2]).buffer);
    const rb = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, -1]).buffer);
    parts.push(tb, rb);
    addView(tb);
    addView(rb);
    accessors.push(
      { bufferView: 2, componentType: 5126, count: 3, type: "SCALAR", min: [0], max: [2] },
      { bufferView: 3, componentType: 5126, count: 3, type: "VEC4" },
    );
    gltf.animations = opts.animations.map((name) => ({
      name,
      samplers: [{ input: 2, output: 3, interpolation: "LINEAR" }],
      channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }],
    }));
  }
  const bin = Buffer.concat(parts);
  gltf.buffers = [{ byteLength: bin.length }];
  let json = Buffer.from(JSON.stringify(gltf));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const chunk = (len: number, type: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([header, chunk(json.length, 0x4e4f534a), json, chunk(bin.length, 0x004e4942), bin]);
}

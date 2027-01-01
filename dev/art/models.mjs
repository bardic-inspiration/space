// Writes the models of the bundled `illustrated` looks (`docs/examples.md`)
// and of the tests, a byte at a time: a `.glb`, a `.gltf` with its buffer and
// its texture beside it, and an `.obj` with its `.mtl`. Nothing here needs a
// modeling tool or a browser, so the same call writes the same bytes anywhere.

const encoder = new TextEncoder();

/**
 * A shape turned about the vertical axis: `profile` is `[radius, height]`
 * from the bottom up. Where two stretches of the profile meet at a shallow
 * angle the surface is smooth, and elsewhere it has an edge.
 */
export function lathe(profile, segments = 24, wraps = 1) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const lengths = profile.slice(1).map(([r, y], at) => Math.hypot(r - profile[at][0], y - profile[at][1]));
  const whole = lengths.reduce((sum, one) => sum + one, 0);
  const slope = (at) => {
    const [r0, y0] = profile[at];
    const [r1, y1] = profile[at + 1];
    const long = Math.hypot(r1 - r0, y1 - y0) || 1;
    return [(y1 - y0) / long, -(r1 - r0) / long];
  };
  let along = 0;
  for (let at = 0; at < profile.length - 1; at++) {
    const here = slope(at);
    // The normal at each end: shared with the neighbor when the two nearly agree.
    const ends = [at - 1, at + 1].map((other) => {
      if (other < 0 || other >= profile.length - 1) return here;
      const there = slope(other);
      if (here[0] * there[0] + here[1] * there[1] < 0.75) return here;
      const long = Math.hypot(here[0] + there[0], here[1] + there[1]);
      return [(here[0] + there[0]) / long, (here[1] + there[1]) / long];
    });
    const first = positions.length / 3;
    for (const [end, [r, y]] of [profile[at], profile[at + 1]].entries()) {
      for (let turn = 0; turn <= segments; turn++) {
        const angle = (turn / segments) * Math.PI * 2;
        positions.push(r * Math.cos(angle), y, r * Math.sin(angle));
        normals.push(ends[end][0] * Math.cos(angle), ends[end][1], ends[end][0] * Math.sin(angle));
        uvs.push((turn / segments) * wraps, 1 - (along + end * lengths[at]) / whole);
      }
    }
    along += lengths[at];
    for (let turn = 0; turn < segments; turn++) {
      const a = first + turn;
      const b = first + segments + 1 + turn;
      // Seen from outside, each triangle runs counterclockwise.
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { positions, normals, uvs, indices };
}

/** A box from `(x0, y0, z0)` to `(x1, y1, z1)`, with a whole picture on each face. */
export function box([x0, y0, z0], [x1, y1, z1]) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  // Each face: its normal, and its four corners counterclockwise from outside, starting at the lower left.
  const faces = [
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
    [[0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
    [[1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]],
    [[-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
    [[0, 1, 0], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]],
    [[0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
  ];
  for (const [normal, corners] of faces) {
    const first = positions.length / 3;
    for (const [at, corner] of corners.entries()) {
      positions.push(...corner);
      normals.push(...normal);
      uvs.push(at === 1 || at === 2 ? 1 : 0, at < 2 ? 1 : 0);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return { positions, normals, uvs, indices };
}

const padded = (bytes, fill = 0) => {
  const out = new Uint8Array(Math.ceil(bytes.length / 4) * 4).fill(fill);
  out.set(bytes);
  return out;
};

/**
 * A mesh as glTF 2.0: its JSON and its one buffer. `texture` is `{ uri }`
 * for a file beside it, or `{ bytes, mimeType }` to carry the picture in the
 * buffer. `animated` adds an animation that moves the mesh, for a test that
 * nothing plays it. `buffer` names the buffer's file; a `.glb` has none.
 */
export function gltf(mesh, { name = 'model', color = [1, 1, 1, 1], metallic = 0, roughness = 0.7, texture, animated = false, buffer } = {}) {
  const parts = [];
  const bufferViews = [];
  const accessors = [];
  let length = 0;
  const view = (bytes, target) => {
    const held = padded(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    parts.push(held);
    length += held.length;
    return bufferViews.length - 1;
  };
  const accessor = (values, type, width, extra = {}) => {
    accessors.push({ bufferView: view(values, extra.target), componentType: values instanceof Uint16Array ? 5123 : 5126, count: values.length / width, type, ...extra.with });
    return accessors.length - 1;
  };
  const positions = new Float32Array(mesh.positions);
  const bounds = [0, 1, 2].map((axis) => positions.filter((_, at) => at % 3 === axis));
  const attributes = {
    POSITION: accessor(positions, 'VEC3', 3, { target: 34962, with: { min: bounds.map((one) => Math.min(...one)), max: bounds.map((one) => Math.max(...one)) } }),
    NORMAL: accessor(new Float32Array(mesh.normals), 'VEC3', 3, { target: 34962 }),
    TEXCOORD_0: accessor(new Float32Array(mesh.uvs), 'VEC2', 2, { target: 34962 }),
  };
  const indices = accessor(new Uint16Array(mesh.indices), 'SCALAR', 1, { target: 34963 });
  const json = {
    asset: { version: '2.0', generator: 'spatial-test-studio dev/art/models.mjs' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name, pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: metallic, roughnessFactor: roughness, ...(texture ? { baseColorTexture: { index: 0 } } : {}) } }],
  };
  if (animated) {
    const input = accessor(new Float32Array([0, 1, 2]), 'SCALAR', 1, { with: { min: [0], max: [2] } });
    const output = accessor(new Float32Array([0, 0, 0, 0, 5, 0, 0, 0, 0]), 'VEC3', 3);
    json.animations = [{ name: 'hop', samplers: [{ input, output, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }];
  }
  if (texture) {
    json.textures = [{ source: 0, sampler: 0 }];
    json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
    json.images = [texture.uri !== undefined ? { uri: texture.uri } : { bufferView: view(texture.bytes), mimeType: texture.mimeType }];
  }
  json.buffers = [{ byteLength: length, ...(buffer ? { uri: buffer } : {}) }];
  json.bufferViews = bufferViews;
  json.accessors = accessors;
  const bin = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bin.set(part, at);
    at += part.length;
  }
  return { json, bin };
}

/** glTF's JSON as the text of a `.gltf` file. */
export const gltfText = (json) => encoder.encode(`${JSON.stringify(json, null, 1)}\n`);

/** A glTF's JSON and buffer in one `.glb` file. */
export function glb({ json, bin }) {
  const text = padded(encoder.encode(JSON.stringify(json)), 0x20);
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, text.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  view.setUint32(20 + text.length, bin.length, true);
  view.setUint32(24 + text.length, 0x004e4942, true);
  out.set(bin, 28 + text.length);
  return out;
}

const fixed = (value) => String(Number(value.toFixed(5)));

/** A mesh as a Wavefront `.obj` that names its `.mtl`, and that `.mtl`, which names its texture. */
export function obj(mesh, { name = 'model', mtl, texture, color = [1, 1, 1] } = {}) {
  const lines = ['# Written by dev/art/models.mjs.', ...(mtl ? [`mtllib ${mtl}`] : []), `o ${name}`];
  const rows = (values, width, key, turn = (row) => row) => {
    for (let at = 0; at < values.length; at += width) lines.push(`${key} ${turn(values.slice(at, at + width)).map(fixed).join(' ')}`);
  };
  rows(mesh.positions, 3, 'v');
  // An `.obj` counts a picture's rows from the bottom, and glTF from the top.
  rows(mesh.uvs, 2, 'vt', ([u, v]) => [u, 1 - v]);
  rows(mesh.normals, 3, 'vn');
  if (mtl) lines.push(`usemtl ${name}`);
  lines.push('s off');
  for (let at = 0; at < mesh.indices.length; at += 3) lines.push(`f ${mesh.indices.slice(at, at + 3).map((index) => `${index + 1}/${index + 1}/${index + 1}`).join(' ')}`);
  const material = ['# Written by dev/art/models.mjs.', `newmtl ${name}`, 'Ka 1 1 1', `Kd ${color.map(fixed).join(' ')}`, 'Ks 0 0 0', 'Ns 10', 'd 1', 'illum 1', ...(texture ? [`map_Kd ${texture}`] : [])];
  return { obj: encoder.encode(`${lines.join('\n')}\n`), mtl: encoder.encode(`${material.join('\n')}\n`) };
}

/** A figurine: a turned playing piece on a round foot, 1 across and 1.65 tall. */
const figure = () => {
  const head = Array.from({ length: 9 }, (_, step) => {
    const angle = ((-60 + step * 18.75) * Math.PI) / 180;
    return [0.27 * Math.cos(angle), 1.38 + 0.27 * Math.sin(angle)];
  });
  return lathe([[0, 0], [0.5, 0], [0.5, 0.1], [0.4, 0.2], [0.24, 0.42], [0.15, 0.9], [0.27, 1.0], [0.27, 1.07], [0.13, 1.14], ...head, [0, 1.65]], 32);
};

/** A stone column on a square of its own: 1 across and 2.4 tall. */
const column = () => lathe([[0, 0], [0.5, 0], [0.5, 0.16], [0.43, 0.16], [0.43, 0.26], [0.35, 0.34], [0.3, 2.0], [0.36, 2.08], [0.45, 2.12], [0.45, 2.24], [0.5, 2.24], [0.5, 2.4], [0, 2.4]], 24, 2);

const PF = 'pathfinder-2e-slice/art';

/**
 * Every model file the bundled looks hold, from `examples/studio/presentation/`,
 * with its bytes. The two textures are pictures `make.mjs` draws.
 */
export function models() {
  const pillar = gltf(column(), { name: 'column', color: [0.5, 0.47, 0.42, 1], roughness: 0.9, texture: { uri: 'stone.png' }, buffer: 'column.bin' });
  const crate = obj(box([-0.5, 0, -0.5], [0.5, 0.8, 0.5]), { name: 'crate', mtl: 'crate.mtl', texture: 'wood.jpg' });
  return [
    { path: `${PF}/goblin.glb`, bytes: glb(gltf(figure(), { name: 'figurine', color: [0.3, 0.36, 0.3, 1], metallic: 0.1, roughness: 0.55 })) },
    { path: `${PF}/citadel/column.gltf`, bytes: gltfText(pillar.json) },
    { path: `${PF}/citadel/column.bin`, bytes: pillar.bin },
    { path: `${PF}/citadel/crate.obj`, bytes: crate.obj },
    { path: `${PF}/citadel/crate.mtl`, bytes: crate.mtl },
  ];
}

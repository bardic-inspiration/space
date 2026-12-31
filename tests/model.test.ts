// A look's models (`docs/studio.md`, `docs/board.md`): how `model` and `turn`
// are read, what a model's file brings and gives back, what a bad file costs,
// and where a model stands.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { FILES, MODELS } from '../dev/art/make.mjs';
import { box, glb, gltf, gltfText, obj } from '../dev/art/models.mjs';
import { ArtStore, drawGroundArt, type Decode } from '../src/board/art.ts';
import { play } from '../src/engine/session.ts';
import type { BoardKit } from '../src/forms/form.ts';
import { heightOf } from '../src/forms/relief.ts';
import { tokenForm, type BoundToken, type TokenItem } from '../src/forms/token.ts';
import { StateCache } from '../src/log/cursor.ts';
import { beside } from '../src/present/art.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { MemoryFiles, assetReads } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleArt, exampleFiles } from './helpers.ts';

const PF = 'pathfinder-2e-slice';
const art = exampleArt();
const project = await Project.open(new MemoryFiles(exampleFiles(), 'Examples', {}, art));
const lookOf = (ruleset: string, look: string) => project.doc<PresentationDoc>(`studio/presentation/${ruleset}/${look}.yaml`)!;
const citadel = compiledOf(project, PF, 'citadel');
const start = (compiled = citadel) => new StateCache(play(compiled, 1).log).at(compiled.scenario.setup.length);
const bundled = (rel: string) => project.asset(`studio/presentation/${PF}/${rel}`);

/** The Citadel's `default` look with art of its own, read from the files given, or from the bundled folder. */
const withArt = (given: Record<string, unknown>, files?: Record<string, Uint8Array | string>) =>
  bindPresentation({ ...lookOf(PF, 'default'), art: { scenarios: ['citadel'], ...given } } as PresentationDoc, citadel, 'tried',
    files ? async (rel) => (rel in files ? new Blob([files[rel] as BlobPart]) : undefined) : bundled);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
/** Reads a file as an image if its first bytes are an image's, and notes how it was asked for and that it was closed. */
const decoding = () => {
  const seen = { upright: [] as (boolean | undefined)[], closed: 0 };
  const decode: Decode = async (blob, upright) => {
    const text = String.fromCharCode(...new Uint8Array(await blob.arrayBuffer()).slice(0, 12));
    if (!(text.startsWith('\x89PNG') || text.startsWith('\xff\xd8\xff') || (text.startsWith('RIFF') && text.slice(8) === 'WEBP'))) throw new Error('not an image');
    seen.upright.push(upright);
    return { width: 2, height: 2, close: () => { seen.closed += 1; } };
  };
  return { seen, decode };
};
const settled = async (done: () => boolean) => {
  for (let tries = 0; tries < 200 && !done(); tries++) await new Promise((resolve) => setTimeout(resolve, 10));
};

/** Asks a store for every model of a look's scenery until each is read or refused. */
async function stood(presentation: ReturnType<typeof withArt>, decode = decoding().decode) {
  let ready = 0;
  const store = new ArtStore(() => { ready += 1; }, decode);
  store.use(presentation.art);
  const items = presentation.art?.scenery ?? [];
  for (const item of items) store.model(item);
  await settled(() => ready >= items.length);
  return { store, copies: items.map((item) => store.model(item)?.() ?? null) };
}

const boxOf = (object: THREE.Object3D) => {
  object.updateMatrixWorld(true);
  const found = new THREE.Box3().setFromObject(object);
  const round = (vector: THREE.Vector3) => vector.toArray().map((one) => Math.round(one * 1000) / 1000);
  return { min: round(found.min), max: round(found.max) };
};

// A block well off its own origin, twice as wide as it is deep: [10, 14] by [3, 4] by [-7, -5].
const block = box([10, 3, -7], [14, 4, -5]);

describe('how a look names a model', () => {
  test('`model` takes the place of `image` on a piece and on scenery, with `size` and `turn`', () => {
    const presentation = withArt({
      instruments: { creature: { size: 0.5, turn: 90, entities: { fighter: { model: 'art/goblin.glb' }, cleric: { model: 'art/goblin.glb', size: 0.7, turn: 180 }, goblin1: { image: 'art/goblin.png' } } } },
      scenery: [{ model: 'art/citadel/column.gltf', at: [3, 4, 0], size: 2, turn: 45 }, { model: 'art/citadel/crate.obj', at: [1, 1] }],
    });
    expect(presentation.issues).toEqual([]);
    const items = Object.fromEntries(presentation.layout(start()).flatMap(({ items: all }) => all as TokenItem[]).filter((item) => item.entity).map((item) => [item.entity!, item.art]));
    expect(items.fighter).toEqual({ asset: 'art/goblin.glb', key: 'art.instruments.creature.entities.fighter.model', size: 0.5, anchor: [0.5, 0.5], model: { turn: 90 } });
    expect(items.cleric).toMatchObject({ size: 0.7, model: { turn: 180 } });
    expect(items.goblin1).toMatchObject({ asset: 'art/goblin.png', size: 0.5 });
    expect(items.goblin1!.model).toBeUndefined();
    expect(presentation.art!.scenery).toEqual([
      { asset: 'art/citadel/column.gltf', key: 'art.scenery.0.model', size: 2, anchor: [0.5, 0.5], model: { turn: 45 }, at: [3, 4, 0] },
      { asset: 'art/citadel/crate.obj', key: 'art.scenery.1.model', size: 1, anchor: [0.5, 0.5], model: { turn: 0 }, at: [1, 1] },
    ]);
  });

  test.each([
    ['an unsupported extension', { model: 'art/hero.fbx', at: [1, 1] }, 'art.scenery.0.model', /art\/hero\.fbx is not a model the board stands: those are \.glb, \.gltf, \.obj/],
    ['a URL', { model: 'https://example.com/hero.glb', at: [1, 1] }, 'art.scenery.0.model', /hero\.glb is a URL/],
    ['a path out of the look\'s folder', { model: '../chess/king.glb', at: [1, 1] }, 'art.scenery.0.model', /king\.glb is outside the look's folder/],
    ['an `image` and a `model` at once', { model: 'art/goblin.glb', image: 'art/goblin.png', at: [1, 1] }, 'art.scenery.0', /art\/goblin\.png and art\/goblin\.glb are not drawn/],
    ['neither', { at: [1, 1] }, 'art.scenery.0', /needs an `image` or a `model`/],
  ])('%s is an issue that names the file, and the item is not drawn', (_what, entry, path, why) => {
    const presentation = withArt({ scenery: [entry, { model: 'art/citadel/crate.obj', at: [2, 2] }] });
    expect(presentation.issues).toEqual([{ path, message: expect.stringMatching(why) }]);
    expect(presentation.art!.scenery.map((item) => item.asset)).toEqual(['art/citadel/crate.obj']);
  });

  test('`anchor` on a model and `turn` on an image are issues, and both are still drawn', () => {
    const presentation = withArt({ scenery: [{ model: 'art/goblin.glb', at: [1, 1], anchor: [0, 0] }, { image: 'art/goblin.png', at: [2, 2], turn: 90 }, { model: 'art/goblin.glb', at: [3, 3], turn: 'left' }] });
    expect(presentation.issues.map((issue) => issue.path)).toEqual(['art.scenery.0.anchor', 'art.scenery.1.turn', 'art.scenery.2.turn']);
    expect(presentation.art!.scenery.length).toBe(3);
  });

  test('a background and cards take no model', () => {
    const background = withArt({ background: { model: 'art/goblin.glb' } });
    expect(background.issues.map((issue) => issue.path)).toEqual(['art.background.model', 'art.background']);
    const gin = compiledOf(project, 'gin-rummy', '@to-100');
    const cards = bindPresentation({ ...lookOf('gin-rummy', 'default'), art: { scenarios: [gin.scenario.doc.scenario.id], instruments: { hand: { model: 'art/goblin.glb' } } } } as PresentationDoc, gin, 'tried');
    expect(cards.issues).toEqual([{ path: 'art.instruments.hand.model', message: expect.stringContaining('cards take `faces` and `back`') }]);
  });

  test('a file beside a model is found from the model\'s own folder, and never outside the look\'s', () => {
    expect(beside('art/citadel/column.gltf', 'column.bin')).toEqual({ asset: 'art/citadel/column.bin' });
    expect(beside('art/citadel/column.gltf', './textures/stone.png')).toEqual({ asset: 'art/citadel/textures/stone.png' });
    expect(beside('art/citadel/column.gltf', '../shared/stone.png')).toEqual({ asset: 'art/shared/stone.png' });
    expect(beside('art/citadel/column.gltf', '../../../chess/stone.png')).toEqual({ why: expect.stringContaining('outside the look\'s folder') });
    expect(beside('art/citadel/column.gltf', '/etc/stone.png')).toEqual({ why: expect.stringContaining('outside the look\'s folder') });
    expect(beside('art/citadel/column.gltf', 'https://example.com/stone.png')).toEqual({ why: expect.stringContaining('is a URL') });
  });
});

describe('reading a model', () => {
  test('a `.glb`, a `.gltf` with its buffer and texture, and an `.obj` with its `.mtl` and texture each load from the bundled folder, once', async () => {
    const presentation = withArt({ scenery: [{ model: 'art/goblin.glb', at: [1, 1] }, { model: 'art/citadel/column.gltf', at: [2, 2] }, { model: 'art/citadel/crate.obj', at: [3, 3] }] });
    const before = assetReads.length;
    const { seen, decode } = decoding();
    const { store, copies } = await stood(presentation, decode);
    expect(presentation.issues).toEqual([]);
    expect(copies.map((copy) => copy !== null)).toEqual([true, true, true]);
    expect(store.count).toBe(3);
    expect(assetReads.slice(before).sort()).toEqual(['art/citadel/column.bin', 'art/citadel/column.gltf', 'art/citadel/crate.mtl', 'art/citadel/crate.obj', 'art/citadel/stone.png', 'art/citadel/wood.jpg', 'art/goblin.glb'].map((rel) => `studio/presentation/${PF}/${rel}`));
    // glTF counts a picture's rows from the top and an `.obj` from the bottom.
    expect(seen.upright.sort()).toEqual([false, true]);
    const textured = (copy: THREE.Object3D) => copy.getObjectsByProperty('isMesh', true).some((mesh) => [(mesh as THREE.Mesh).material].flat().some((material) => (material as THREE.MeshStandardMaterial).map?.image));
    expect(copies.map((copy) => textured(copy!))).toEqual([false, true, true]);
    // Asked for again, nothing is read again.
    for (const item of presentation.art!.scenery) store.model(item);
    expect(assetReads.length).toBe(before + 7);
  });

  test('a copy has its base fitted to one cell, over its own middle, with its lowest point on the ground', async () => {
    const crate = obj(block, { name: 'block' });
    const files = { 'art/block.glb': glb(gltf(block)), 'art/block.gltf': gltfText(gltf(block, { buffer: 'block.bin' }).json), 'art/block.bin': gltf(block).bin, 'art/block.obj': crate.obj };
    const { copies } = await stood(withArt({ scenery: ['glb', 'gltf', 'obj'].map((type) => ({ model: `art/block.${type}`, at: [1, 1] })) }, files));
    // 4 wide, 1 tall and 2 deep, so a quarter of each.
    for (const copy of copies) expect(boxOf(copy!)).toEqual({ min: [-0.5, 0, -0.25], max: [0.5, 0.25, 0.25] });
  });

  test('a `.glb` that carries its picture, and a `.gltf` with its buffer written into it, are read with no other file', async () => {
    const inline = gltf(block);
    inline.json.buffers[0].uri = `data:application/octet-stream;base64,${Buffer.from(inline.bin).toString('base64')}`;
    const files = { 'art/held.glb': glb(gltf(block, { texture: { bytes: PNG, mimeType: 'image/png' } })), 'art/inline.gltf': gltfText(inline.json) };
    const presentation = withArt({ scenery: [{ model: 'art/held.glb', at: [1, 1] }, { model: 'art/inline.gltf', at: [2, 2] }] }, files);
    const { seen, decode } = decoding();
    const { copies } = await stood(presentation, decode);
    expect(presentation.issues).toEqual([]);
    expect(copies.map((copy) => copy !== null)).toEqual([true, true]);
    expect(seen.upright).toEqual([true]);
  });

  const sound = gltf(block, { buffer: 'block.bin', texture: { uri: 'stone.png' } });
  const naming = (change: (json: typeof sound.json) => void) => {
    const json = structuredClone(sound.json);
    change(json);
    return gltfText(json);
  };
  const crate = obj(block, { name: 'block', mtl: 'block.mtl', texture: 'wood.png' });
  test.each([
    ['a missing model', 'art/lost.glb', {}, 'art/lost.glb is not in the look\'s folder'],
    ['a `.gltf` whose buffer is missing', 'art/block.gltf', { 'art/block.gltf': gltfText(sound.json), 'art/stone.png': PNG }, 'art/block.gltf needs art/block.bin, which is not in the look\'s folder'],
    ['a `.gltf` whose texture is missing', 'art/block.gltf', { 'art/block.gltf': gltfText(sound.json), 'art/block.bin': sound.bin }, 'art/block.gltf needs art/stone.png, which is not in the look\'s folder'],
    ['a `.gltf` whose texture is no image', 'art/block.gltf', { 'art/block.gltf': gltfText(sound.json), 'art/block.bin': sound.bin, 'art/stone.png': 'torn' }, 'art/block.gltf needs art/stone.png, which can\'t be read as an image'],
    ['an `.obj` whose `.mtl` is missing', 'art/block.obj', { 'art/block.obj': crate.obj, 'art/wood.png': PNG }, 'art/block.obj needs art/block.mtl, which is not in the look\'s folder'],
    ['an `.obj` whose texture is missing', 'art/block.obj', { 'art/block.obj': crate.obj, 'art/block.mtl': crate.mtl }, 'art/block.obj needs art/wood.png, which is not in the look\'s folder'],
    ['a corrupt `.glb`', 'art/torn.glb', { 'art/torn.glb': 'glTF but not really' }, 'art/torn.glb can\'t be read as a model'],
    ['a `.glb` cut short', 'art/cut.glb', { 'art/cut.glb': glb(gltf(block)).slice(0, 300) }, 'art/cut.glb can\'t be read as a model'],
    ['a `.glb` that needs a decoder the site doesn\'t carry', 'art/packed.glb', { 'art/packed.glb': glb({ ...gltf(block), json: { ...gltf(block).json, extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'] } }) }, 'art/packed.glb can\'t be read as a model'],
    ['a corrupt `.gltf`', 'art/torn.gltf', { 'art/torn.gltf': '{ "asset": ' }, 'art/torn.gltf can\'t be read as a model'],
    ['a corrupt `.obj`', 'art/torn.obj', { 'art/torn.obj': 'no vertex here\n' }, 'art/torn.obj can\'t be read as a model'],
    ['a `.gltf` that names its buffer by URL', 'art/block.gltf', { 'art/block.gltf': naming((json) => { json.buffers[0].uri = 'https://example.com/block.bin'; }), 'art/stone.png': PNG }, 'art/block.gltf names https://example.com/block.bin, which is a URL: a model\'s files are read from the look\'s folder'],
    ['a `.gltf` that names its texture by URL', 'art/block.gltf', { 'art/block.gltf': naming((json) => { json.images[0].uri = '//example.com/stone.png'; }), 'art/block.bin': sound.bin }, 'art/block.gltf names //example.com/stone.png, which is a URL: a model\'s files are read from the look\'s folder'],
    ['a `.gltf` that names a file outside the look\'s folder', 'art/block.gltf', { 'art/block.gltf': naming((json) => { json.buffers[0].uri = '../../chess/block.bin'; }), 'art/stone.png': PNG }, 'art/block.gltf names ../../chess/block.bin, which is outside the look\'s folder'],
    ['an `.mtl` that names a texture outside the look\'s folder', 'art/block.obj', { 'art/block.obj': crate.obj, 'art/block.mtl': obj(block, { name: 'block', mtl: 'block.mtl', texture: '../../wood.png' }).mtl }, 'art/block.obj names ../../wood.png, which is outside the look\'s folder'],
  ])('%s is an issue that names the file, and only that item is left out', async (_what, asset, files, message) => {
    const presentation = withArt({ scenery: [{ model: asset, at: [1, 1] }, { model: 'art/fine.glb', at: [2, 2] }] }, { ...files, 'art/fine.glb': glb(gltf(block)) });
    const late: string[] = [];
    presentation.onIssue = (issue) => late.push(issue.path);
    const { store, copies } = await stood(presentation);
    expect(presentation.issues).toEqual([{ path: 'art.scenery.0.model', message }]);
    expect(late).toEqual(['art.scenery.0.model']);
    expect(copies.map((copy) => copy !== null)).toEqual([false, true]);
    // Asked for again, it is neither read nor reported a second time.
    store.model(presentation.art!.scenery[0]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(presentation.issues.length).toBe(1);
  });

  test('a model that carries an animation, a camera and a light stands still, as its file first has it, and brings neither', async () => {
    const moving = gltf(block, { animated: true });
    moving.json.cameras = [{ type: 'perspective', perspective: { yfov: 1, znear: 0.1 } }];
    moving.json.extensionsUsed = ['KHR_lights_punctual'];
    moving.json.extensions = { KHR_lights_punctual: { lights: [{ type: 'point', intensity: 50 }] } };
    moving.json.nodes.push({ camera: 0 }, { extensions: { KHR_lights_punctual: { light: 0 } } });
    moving.json.scenes[0].nodes.push(1, 2);
    const { copies } = await stood(withArt({ scenery: [{ model: 'art/hop.glb', at: [1, 1] }, { model: 'art/still.glb', at: [2, 2] }] }, { 'art/hop.glb': glb(moving), 'art/still.glb': glb(gltf(block)) }));
    const [hop, still] = copies;
    // The animation would lift it 5 high.
    expect(boxOf(hop!)).toEqual(boxOf(still!));
    expect(hop!.getObjectsByProperty('isCamera', true).concat(hop!.getObjectsByProperty('isLight', true))).toEqual([]);
    expect((hop as THREE.Object3D & { animations: unknown[] }).animations).toEqual([]);
  });

  test('a look\'s models are given back whole when the look goes: every geometry, material and texture, and each picture', async () => {
    const files = { 'art/held.glb': glb(gltf(block, { texture: { bytes: PNG, mimeType: 'image/png' } })), 'art/block.obj': crate.obj, 'art/block.mtl': crate.mtl, 'art/wood.png': PNG };
    const { seen, decode } = decoding();
    const { store, copies } = await stood(withArt({ scenery: [{ model: 'art/held.glb', at: [1, 1] }, { model: 'art/block.obj', at: [2, 2] }] }, files), decode);
    let brought = 0;
    let given = 0;
    for (const copy of copies) {
      for (const mesh of copy!.getObjectsByProperty('isMesh', true) as THREE.Mesh[]) {
        const material = mesh.material as THREE.MeshStandardMaterial;
        for (const held of [mesh.geometry, material, material.map!]) {
          brought += 1;
          held.addEventListener('dispose', () => { given += 1; });
        }
      }
    }
    expect(brought).toBe(6);
    expect([store.count, given, seen.closed]).toEqual([2, 0, 0]);
    store.use(undefined);
    expect([store.count, given, seen.closed]).toEqual([0, 6, 2]);
  });

  test('a model still being read when the look changes is dropped, and what it had brought is given back', async () => {
    const { seen, decode } = decoding();
    let ready = 0;
    const store = new ArtStore(() => { ready += 1; }, decode);
    const presentation = withArt({ scenery: [{ model: 'art/held.glb', at: [1, 1] }] }, { 'art/held.glb': glb(gltf(block, { texture: { bytes: PNG, mimeType: 'image/png' } })) });
    store.use(presentation.art);
    store.model(presentation.art!.scenery[0]);
    store.use(undefined);
    await settled(() => seen.closed > 0);
    expect([ready, store.count, seen.closed, presentation.issues]).toEqual([0, 0, 1, []]);
  });
});

describe('where a model stands', () => {
  const files = { 'art/block.glb': glb(gltf(block)) };
  const theme = { background: '#fff', plane: '#fff', grid: '#ccc', ink: '#000', muted: '#888', face: '#eee', accent: '#36b', good: '#393', bad: '#b43', dim: '#aaa' };

  /** Mounts the Citadel's creatures with the fighter as a piece of `size` cells a side, at a height, and gives what is drawn for it. */
  async function piece(given: Record<string, unknown> | undefined, foot: number, h?: number, dim = false) {
    const presentation = withArt(given ? { instruments: { creature: { entities: { fighter: given } } } } : {}, files);
    const store = new ArtStore(() => {});
    store.use(presentation.art);
    const group = new THREE.Group();
    const kit: BoardKit = {
      group, theme: () => theme, label: () => new THREE.Sprite(), texture: () => new THREE.Texture(), layerHidden: () => false,
      glide: (object, to) => void object.position.set(to.x, to.y, to.z), image: (image) => store.texture(image), model: (model) => store.model(model),
    };
    const { instrument, items } = presentation.layout(start()).find((laid) => laid.instrument.name === 'creature')!;
    const fighter = (items as TokenItem[]).find((item) => item.entity === 'fighter')!;
    // Its lowest corner is (4, 6), and it covers `foot` cells a side from there.
    const item: TokenItem = { ...fighter, dim, point: { x: 4 + foot / 2, y: 6 + foot / 2, ...(h === undefined ? {} : { h }) }, ...(foot > 1 ? { foot: { x: 4, y: 6, size: foot } } : {}) };
    const drawn = tokenForm.mount(instrument.bound as BoundToken, kit);
    const draw = () => drawn.update([item], { animate: false });
    draw();
    if (given) {
      await settled(() => store.count === 1);
      draw();
    }
    let figure: THREE.Object3D | undefined;
    group.traverse((object) => {
      if (object.userData.lent) figure = object;
    });
    group.updateMatrixWorld(true);
    return { drawn, figure, store };
  }

  test('a piece\'s model stands on its counter, on the middle of its cell, its base `size` cells wide and turned by `turn`', async () => {
    const { figure } = await piece({ model: 'art/block.glb', size: 0.8, turn: 90 }, 1);
    // The block is 4 by 2: 0.8 by 0.4 at this size, and turned a quarter its long side runs down the board.
    const found = boxOf(figure!);
    expect([found.min[0], found.max[0]]).toEqual([4.3, 4.7]);
    expect([found.min[2], found.max[2]]).toEqual([6.1, 6.9]);
    // On the counter's face, which is 0.11 over the floor the piece stands on.
    expect(found.min[1]).toBeCloseTo(0.035 + 0.11, 5);
    expect(found.max[1] - found.min[1]).toBeCloseTo(0.2, 5);
  });

  test('`turn` is clockwise as seen from above', async () => {
    const { figure } = await piece({ model: 'art/block.glb', turn: 90 }, 1);
    // What pointed along x, to the right of the board, now points down it.
    const ahead = new THREE.Vector3(1, 0, 0).applyQuaternion(figure!.getWorldQuaternion(new THREE.Quaternion()));
    expect([Math.round(ahead.x), Math.round(ahead.z)]).toEqual([0, 1]);
  });

  test('on a map with levels a piece\'s model stands at its cell\'s height', async () => {
    const { figure } = await piece({ model: 'art/block.glb' }, 1, 3);
    expect(boxOf(figure!).min[1]).toBeCloseTo(3 + 0.035 + 0.11, 5);
  });

  test('a two-by-two piece\'s model has its base fitted to `size` for each cell, and the piece is picked from each of its four cells, as its plain token is', async () => {
    const plain = await piece(undefined, 2);
    const modeled = await piece({ model: 'art/block.glb', size: 0.5 }, 2);
    expect(plain.figure).toBeUndefined();
    const found = boxOf(modeled.figure!);
    // Half a cell for each of its two cells a side: 1 wide, about the middle of its four cells.
    expect([found.min[0], found.max[0], found.min[2], found.max[2]]).toEqual([4.5, 5.5, 6.75, 7.25]);
    // The corners of its cells, which its round counter doesn't reach, and a cell beside it.
    const points = [{ x: 4.05, y: 6.05 }, { x: 5.95, y: 6.05 }, { x: 4.05, y: 7.95 }, { x: 5.95, y: 7.95 }, { x: 4.5, y: 6.5 }, { x: 5.5, y: 7.5 }, { x: 6.5, y: 6.5 }, { x: 3.5, y: 7.5 }];
    const picks = points.map((point) => modeled.drawn.pick(point)?.entity ?? null);
    expect(picks).toEqual(['fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', null, null]);
    expect(picks).toEqual(points.map((point) => plain.drawn.pick(point)?.entity ?? null));
  });

  test('a piece that is out has its model see-through, in materials of its own, which go with the piece and leave the look\'s', async () => {
    const whole = await piece({ model: 'art/block.glb' }, 1);
    const out = await piece({ model: 'art/block.glb' }, 1, undefined, true);
    const materialOf = (figure: THREE.Object3D) => (figure.getObjectsByProperty('isMesh', true)[0] as THREE.Mesh).material as THREE.Material;
    expect([materialOf(whole.figure!).transparent, materialOf(whole.figure!).opacity]).toEqual([false, 1]);
    expect([materialOf(out.figure!).transparent, materialOf(out.figure!).opacity]).toEqual([true, 0.35]);
    const gone: string[] = [];
    materialOf(out.figure!).addEventListener('dispose', () => gone.push('the piece\'s'));
    const lent = materialOf(out.store.model({ asset: 'art/block.glb', key: 'k' })!());
    lent.addEventListener('dispose', () => gone.push('the look\'s'));
    out.drawn.dispose();
    expect(gone).toEqual(['the piece\'s']);
    out.store.use(undefined);
    expect(gone).toEqual(['the piece\'s', 'the look\'s']);
  });

  test('scenery stands on the surface of its square, on its middle, and on a map with levels at its column\'s height or the level it gives', async () => {
    const bridge = compiledOf(project, 'dnd-5e-2024', '@ravine-bridge');
    const map = bridge.scenario.map!;
    // A column of the ravine's rim, which is not at the ground.
    let high = { x: 0, y: 0 };
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (heightOf(map, x, y) > heightOf(map, high.x, high.y)) high = { x, y };
    const rim = heightOf(map, high.x, high.y);
    expect(rim).toBeGreaterThan(0);
    const presentation = bindPresentation({ ...lookOf('dnd-5e-2024', 'default'), art: { scenarios: ['ravine-bridge'], scenery: [{ model: 'art/block.glb', at: [high.x, high.y], size: 2 }, { model: 'art/block.glb', at: [1, 1, 1], turn: 90 }] } } as PresentationDoc, bridge, 'tried', async (rel) => new Blob([files[rel as 'art/block.glb'] as BlobPart]));
    const { store } = await stood(presentation);
    const group = new THREE.Group();
    const square = new THREE.PlaneGeometry(1, 1);
    drawGroundArt(group, presentation.art!, map, store, square);
    expect(group.children.map(boxOf)).toEqual([
      { min: [high.x, rim, high.y + 0.5], max: [high.x + 2, rim + 0.5, high.y + 1.5] },
      { min: [1.25, 1, 1], max: [1.75, 1.25, 2] },
    ]);
  });
});

describe('the bundled models', () => {
  const root = fileURLToPath(new URL('../examples/studio/presentation/', import.meta.url));

  test('every art file of the examples is one the script in the repo writes, and each model file is what it writes now, byte for byte', () => {
    expect(Object.keys(art).sort()).toEqual([...FILES, ...MODELS].map((file) => `studio/presentation/${file.path}`).sort());
    for (const { path, bytes } of MODELS) expect(Buffer.compare(readFileSync(`${root}${path}`), Buffer.from(bytes)), path).toBe(0);
    expect([...new Set(MODELS.map(({ path }) => path.slice(path.lastIndexOf('.') + 1)))].sort()).toEqual(['bin', 'glb', 'gltf', 'mtl', 'obj']);
  });

  test('the Citadel\'s `illustrated` look stands a figurine and two pieces of scenery, one in each format', () => {
    const presentation = bindPresentation(lookOf(PF, 'illustrated'), citadel, 'illustrated', bundled);
    const pieces = presentation.layout(start()).flatMap(({ items }) => items as TokenItem[]).filter((item) => item.art?.model);
    expect(pieces.map((item) => [item.entity, item.art!.asset])).toEqual([['goblin3', 'art/goblin.glb']]);
    expect(presentation.art!.scenery.filter((item) => item.model).map((item) => item.asset)).toEqual(['art/citadel/column.gltf', 'art/citadel/crate.obj']);
    expect(presentation.issues).toEqual([]);
  });

  test('INV-1: a look with models lays out the same match, and plays the same record, as the look without them', () => {
    const plain = bindPresentation(lookOf(PF, 'default'), citadel);
    const modeled = bindPresentation(lookOf(PF, 'illustrated'), citadel, 'illustrated', bundled);
    const { log, record } = play(citadel, 3);
    const cache = new StateCache(log);
    const bare = (presentation: typeof plain, at: number) => presentation.layout(cache.at(at)).map(({ items }) => (items as TokenItem[]).map(({ art: _art, ...item }) => item));
    for (const at of [citadel.scenario.setup.length, Math.floor(log.length / 2), log.length]) expect(bare(modeled, at)).toEqual(bare(plain, at));
    // Binding and laying out a look reads the states and writes nothing: the match played after is the one played before.
    expect(JSON.stringify(play(citadel, 3).record)).toBe(JSON.stringify(record));
  });
});

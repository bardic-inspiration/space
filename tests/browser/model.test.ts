// A look's models in the built site (`docs/board.md`): the Citadel's three,
// from the examples and from a folder, what a bad file costs, that nothing
// moves, and that a look's models are given back.

import { expect, test } from 'vitest';
import { box, glb, gltf } from '../../dev/art/models.mjs';
import type { Board } from '../../src/board/board.ts';
import type { MemoryFiles, ProjectFiles } from '../../src/project/files.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;
declare const assetReads: string[];
declare const FolderFiles: new (handle: FileSystemDirectoryHandle) => ProjectFiles;

const { page, errors, select, settle, click } = await openSite();
const PF = 'pathfinder-2e-slice';
const folder = `studio/presentation/${PF}/`;
const MODEL_FILES = ['art/citadel/column.bin', 'art/citadel/column.gltf', 'art/citadel/crate.mtl', 'art/citadel/crate.obj', 'art/citadel/stone.png', 'art/citadel/wood.jpg', 'art/goblin.glb'].map((asset) => `${folder}${asset}`);
/** What the board holds of the `illustrated` look: five images and three models. */
const HELD = 8;
/** The middle of the column's cell, and of the crate's. */
const COLUMN = { x: 14.5, y: 4.5 };
const CRATE = { x: 25.5, y: 2.5 };

/** Chooses a look, and waits until the board holds as many of its images and models as it will. */
async function look(id: string, held: number) {
  await page.evaluate((to) => studio.setLook(to), id);
  await page.waitForFunction((count) => boards.get('main')!.artCount === count, held);
  await settle();
  await settle();
}

/** The color the board's canvas shows at each point of the map, after a frame is drawn. */
const colors = (points: { x: number; y: number }[]) => page.evaluate(async (at) => {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))));
  await new Promise((resolve) => setTimeout(resolve));
  const board = boards.get('main')!;
  const canvas = document.querySelector<HTMLCanvasElement>('[data-board="main"] canvas')!;
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d', { willReadFrequently: true })!;
  board.invalidate();
  await new Promise((resolve) => requestAnimationFrame(() => {
    context.drawImage(canvas, 0, 0);
    resolve(null);
  }));
  const bounds = canvas.getBoundingClientRect();
  return at.map((point) => {
    const client = board.toClient(point);
    const [r, g, b] = context.getImageData(Math.round((client.x - bounds.left) * canvas.width / bounds.width), Math.round((client.y - bounds.top) * canvas.height / bounds.height), 1, 1).data;
    return `${r},${g},${b}`;
  });
}, points);

const tokens = () => page.evaluate(() => {
  const { presentation, match, cursor } = studio.state;
  return Object.fromEntries(presentation!.layout(match!.cache.at(cursor)).flatMap(({ items }) => items).filter((item) => item.entity && item.point).map((item) => [item.entity!, item.point!]));
});
const counts = () => page.evaluate(() => ({ geometries: boards.get('main')!.geometryCount, textures: boards.get('main')!.textureCount }));
const issues = () => page.evaluate(() => studio.state.issues.map(({ file, path, message }) => ({ file, path, message })).sort((a, b) => (a.path < b.path ? -1 : 1)));

/** Writes a look beside the Citadel's: its `illustrated` look, with its `art` changed line by line. */
const write = (id: string, change: [string, string][], files: Record<string, number[] | null> = {}) => page.evaluate(([name, at, edits, given]) => {
  const { project } = studio.state;
  const assets = (project!.files as MemoryFiles).assets;
  for (const [path, bytes] of Object.entries(given)) {
    if (bytes) assets.set(`${at}${path}`, new Blob([new Uint8Array(bytes)]));
    else assets.delete(`${at}${path}`);
  }
  let text = project!.text(`${at}illustrated.yaml`)!;
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`the look has no "${from}"`);
    text = text.replace(from, to);
  }
  studio.writeFile(`${at}${name}.yaml`, text);
}, [id, folder, change, files] as const);
const unwrite = (id: string) => page.evaluate((at) => {
  studio.state.project!.remove(at);
  studio.set({ revision: studio.state.project!.revision });
}, `${folder}${id}.yaml`);

const COLUMN_LINE = '    - { model: art/citadel/column.gltf, at: [14, 4] }';
const NO_MODELS: [string, string][] = [
  [`${COLUMN_LINE}\n`, ''],
  ['    - { model: art/citadel/crate.obj, at: [25.1, 2.1], size: 0.8, turn: 15 }\n', ''],
  ['      entities:\n        goblin3: { model: art/goblin.glb, size: 0.6 }\n', ''],
];

test('the Citadel\'s `illustrated` look stands a `.glb`, a `.gltf` and an `.obj` from the bundled examples, under the site\'s content security policy', async () => {
  await write('flat', NO_MODELS);
  await look('flat', 5);
  const goblin = (await tokens()).goblin3;
  const flat = await colors([COLUMN, CRATE, goblin]);
  const before = await page.evaluate(() => assetReads.length);
  await look('illustrated', HELD);
  const read = await page.evaluate((from) => assetReads.slice(from), before);
  for (const file of MODEL_FILES) expect(read.filter((one) => one === file), file).toEqual([file]);
  const stood = await colors([COLUMN, CRATE, goblin]);
  for (const index of [0, 1, 2]) expect(stood[index], String(index)).not.toBe(flat[index]);
  expect(await issues()).toEqual([]);
  expect(await page.evaluate(() => document.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')!.content)).toBe("default-src 'self'; script-src 'self' 'unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:");
  expect(errors).toEqual([]);
  await unwrite('flat');
});

test('a piece with a model is picked as its plain token is, and the cells about it stay their own', async () => {
  const picks = async () => {
    const goblin = (await tokens()).goblin3;
    const found: unknown[] = [];
    for (const point of [goblin, { x: goblin.x + 0.3, y: goblin.y + 0.3 }, { x: goblin.x + 1, y: goblin.y }, COLUMN, CRATE]) {
      await click(point);
      found.push(await page.evaluate(() => studio.state.selection));
    }
    await page.evaluate(() => studio.selectEntity(undefined));
    return found;
  };
  await look('default', 0);
  const plain = await picks();
  await look('illustrated', HELD);
  expect(await picks()).toEqual(plain);
  expect((plain[0] as { entity?: string }).entity).toBe('goblin3');
  expect((plain[3] as { cell?: unknown }).cell).toEqual({ x: 14, y: 4 });
});

test('a model that carries an animation stays still: nothing is drawn while nothing changes', async () => {
  await write('hop', [['art/goblin.glb', 'art/hop.glb']], { 'art/hop.glb': [...glb(gltf(box([-1, 0, -1], [1, 3, 1]), { animated: true }))] });
  await look('hop', HELD);
  const goblin = (await tokens()).goblin3;
  const first = await colors([goblin]);
  const frames = await page.evaluate(() => boards.get('main')!.frames);
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => boards.get('main')!.frames)).toBe(frames);
  expect(await colors([goblin])).toEqual(first);
  expect(await issues()).toEqual([]);
  await look('default', 0);
  await unwrite('hop');
});

test('a missing model, a missing companion file, a corrupt file and an unsupported extension are each an issue that names the file, and the board stays usable', async () => {
  await write('torn', [
    ['art/goblin.glb', 'art/lost.glb'],
    [COLUMN_LINE, `${COLUMN_LINE.replace('column', 'alone')}\n    - { model: art/statue.fbx, at: [20, 6] }`],
    ['art/citadel/crate.obj', 'art/citadel/torn.obj'],
  ], { 'art/citadel/alone.gltf': [...new TextEncoder().encode(JSON.stringify(gltf(box([0, 0, 0], [1, 1, 1]), { buffer: 'alone.bin' }).json))], 'art/citadel/torn.obj': [1, 2, 3, 4] });
  await look('torn', 5);
  await page.waitForFunction(() => studio.state.issues.length === 4);
  const file = `${folder}torn.yaml`;
  expect(await issues()).toEqual([
    { file, path: 'art.instruments.creature.entities.goblin3.model', message: 'art/lost.glb is not in the look\'s folder' },
    { file, path: 'art.scenery.1.model', message: 'art/citadel/alone.gltf needs art/citadel/alone.bin, which is not in the look\'s folder' },
    { file, path: 'art.scenery.2.model', message: 'art/statue.fbx is not a model the board stands: those are .glb, .gltf, .obj' },
    { file, path: 'art.scenery.3.model', message: 'art/citadel/torn.obj can\'t be read as a model' },
  ]);
  // The board holds the five images and no model, so nothing of a model stands.
  expect(await page.evaluate(() => boards.get('main')!.artCount)).toBe(5);
  // The goblin is still a piece to pick, and a cell where scenery would have stood is a cell.
  const pieces = await tokens();
  for (const [point, picked] of [[pieces.goblin3, { entity: 'goblin3' }], [COLUMN, { cell: { x: Math.floor(COLUMN.x), y: Math.floor(COLUMN.y) } }]] as const) {
    await click(point);
    expect(await page.evaluate(() => studio.state.selection)).toMatchObject(picked);
  }
  await page.evaluate(() => studio.selectEntity(undefined));
  expect(errors).toEqual([]);
  await look('default', 0);
  await unwrite('torn');
});

test('INV-1: switching to and from a look with models at one event keeps the record, the variant hash and the cursor', async () => {
  await page.evaluate(() => studio.setCursor(150));
  const held = () => page.evaluate(() => [JSON.stringify(studio.state.match!.record), studio.state.hash, studio.state.cursor]);
  const before = await held();
  for (const [id, count] of [['illustrated', HELD], ['none', 0], ['illustrated', HELD], ['default', 0]] as const) {
    await look(id, count);
    await page.evaluate(() => studio.set({ tilt: !studio.state.tilt }));
    expect(await held()).toEqual(before);
  }
  await page.evaluate(() => studio.set({ tilt: false }));
});

test('the renderer\'s counts of geometries and textures go back to what they were after a switch of look', async () => {
  await look('default', 0);
  const plain = await counts();
  await look('none', 0);
  const none = await counts();
  await look('illustrated', HELD);
  const stood = await counts();
  // A geometry for each model, and a texture for the column's stone and the crate's wood beside the five images. The
  // counters of the fighter and the cleric are given back, whose faces are their images.
  expect(stood.geometries).toBeGreaterThanOrEqual(plain.geometries + 3);
  expect(stood.textures).toBe(plain.textures + 5);
  await look('default', 0);
  expect(await counts()).toEqual(plain);
  await look('illustrated', HELD);
  await look('none', 0);
  expect(await counts()).toEqual(none);
  await look('default', 0);
  expect(await counts()).toEqual(plain);
});

test('a look holds the same textures whether a frame drew a counter before its image was read or not', async () => {
  await look('default', 0);
  const plain = await counts();
  /** Chooses the look with every frame late by a time, and gives the textures the renderer then holds. */
  const lateBy = async (ms: number) => {
    await page.evaluate((late) => {
      const own = window.requestAnimationFrame.bind(window);
      const held = window as unknown as { ownFrame?: typeof own };
      held.ownFrame = own;
      window.requestAnimationFrame = (callback) => own(() => { setTimeout(() => callback(performance.now()), late); });
    }, ms);
    await look('none', 0);
    await look('illustrated', HELD);
    const textures = (await counts()).textures;
    await page.evaluate(() => {
      const held = window as unknown as { ownFrame?: typeof window.requestAnimationFrame };
      window.requestAnimationFrame = held.ownFrame!;
    });
    await look('default', 0);
    expect(await counts()).toEqual(plain);
    return textures;
  };
  // With no lateness a frame draws the counters first, here; 40 ms and more and the images are read first.
  expect([await lateBy(0), await lateBy(40), await lateBy(150)]).toEqual([plain.textures + 5, plain.textures + 5, plain.textures + 5]);
});

test('the Citadel with its models, in both themes, upright and tilted, at desktop width and at 390 px', async () => {
  await page.evaluate(() => studio.setCursor(studio.state.match!.decisions[0]));
  await look('illustrated', HELD);
  for (const [width, height] of [[1500, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((to) => studio.setTheme(to), theme);
      for (const tilt of [false, true]) {
        await page.evaluate((on) => studio.set({ tilt: on }), tilt);
        await page.waitForFunction((count) => boards.get('main')!.artCount === count, HELD);
        await settle();
        await settle();
        await page.screenshot({ path: `${shots}models-citadel-${theme}-${tilt ? 'tilted' : 'upright'}-${width}.png` });
      }
    }
  }
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.evaluate(() => {
    studio.setTheme('light');
    studio.set({ tilt: false });
  });
  expect(errors).toEqual([]);
});

test('the three models load from a folder, when its look is shown and not when the folder opens', async () => {
  const before = await page.evaluate(async (ruleset) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(`models-${Date.now()}`, { create: true });
    const examples = studio.state.project!.files as MemoryFiles;
    const kept = new RegExp(`^(kit|rulesets/${ruleset}|studio/(presentation|variants)/${ruleset})/`);
    const put = async (path: string, data: string | Blob) => {
      const parts = path.split('/');
      let at = dir;
      for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part, { create: true });
      const writable = await (await at.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await writable.write(data);
      await writable.close();
    };
    for (const [path, text] of examples.files) if (kept.test(path)) await put(path, text);
    for (const path of examples.assets.keys()) if (kept.test(path)) await put(path, (await examples.asset(path))!);
    const count = assetReads.length;
    await studio.open(new FolderFiles(dir));
    await studio.select(ruleset, 'citadel');
    return count;
  }, PF);
  await page.waitForFunction(() => studio.state.match !== null);
  expect(await page.evaluate(() => [studio.state.project!.files.saves, assetReads.length])).toEqual([true, before]);
  await look('default', 0);
  const plain = await colors([COLUMN, CRATE]);
  await look('illustrated', HELD);
  const read = await page.evaluate((from) => assetReads.slice(from), before);
  for (const file of MODEL_FILES) expect(read.filter((one) => one === file), file).toEqual([file]);
  const stood = await colors([COLUMN, CRATE]);
  expect(stood[0]).not.toBe(plain[0]);
  expect(stood[1]).not.toBe(plain[1]);
  expect(await issues()).toEqual([]);
  expect(errors).toEqual([]);
});

test('disposing a board gives back every geometry and texture a look with models brought', async () => {
  const held = await counts();
  expect(held.geometries).toBeGreaterThan(3);
  expect(await page.evaluate(() => {
    const board = boards.get('main')!;
    board.dispose();
    return [board.geometryCount, board.textureCount, board.artCount];
  })).toEqual([0, 0, 0]);
});

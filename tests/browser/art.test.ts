// A look's art in the built site (`docs/studio.md`): the two bundled
// `illustrated` looks, a folder's own art, what a bad file costs, and what
// art leaves as it was.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { MemoryFiles, ProjectFiles } from '../../src/project/files.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;
declare const assetReads: string[];
declare const FolderFiles: new (handle: FileSystemDirectoryHandle) => ProjectFiles;

const { page, errors, select, settle } = await openSite();
const PF = 'pathfinder-2e-slice';
// Five images, three models, and the buffer, the `.mtl` and the two textures the models read beside them.
const CITADEL_ART = ['art/citadel/column.bin', 'art/citadel/column.gltf', 'art/citadel/crate.mtl', 'art/citadel/crate.obj', 'art/citadel/floor.webp', 'art/citadel/rug.jpg', 'art/citadel/stone.png', 'art/citadel/wood.jpg', 'art/cleric.png', 'art/fighter.png', 'art/goblin.glb', 'art/goblin.png'].map((asset) => `studio/presentation/${PF}/${asset}`);
/** How many of them the board holds: the images and the models. */
const HELD = 8;

/** Chooses a look, and waits until the board holds as many of its images and models as it will. */
async function look(id: string, images: number) {
  await page.evaluate((to) => studio.setLook(to), id);
  await page.waitForFunction((count) => boards.get('main')!.artCount === count, images);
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

const selected = () => page.evaluate(() => studio.state.selection);
const click = async (point: { x: number; y: number }) => {
  const at = await page.evaluate((one) => boards.get('main')!.toClient(one), point);
  await page.mouse.click(at.x, at.y);
};
const tokens = () => page.evaluate(() => {
  const { presentation, match, cursor } = studio.state;
  return Object.fromEntries(presentation!.layout(match!.cache.at(cursor)).flatMap(({ items }) => items).filter((item) => item.entity && item.point).map((item) => [item.entity!, item.point!]));
});

test('the examples open with no asset read, and the built site keeps its content security policy', async () => {
  expect(await page.evaluate(() => assetReads.length)).toBe(0);
  const policy = await page.evaluate(() => document.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')!.content);
  expect(policy).toBe("default-src 'self'; script-src 'self' 'unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:");
  expect(readFileSync(fileURLToPath(new URL('../../dist/index.html', import.meta.url)), 'utf8')).toContain(policy);
});

test('the Citadel\'s `illustrated` look draws a background, scenery and its pieces from PNG, JPEG and WebP, under that policy', async () => {
  const floor = { x: 8.5, y: 6.5 };
  const rug = { x: 13, y: 7 };
  const fighter = (await tokens()).fighter;
  const plain = await colors([floor, rug, fighter]);
  await look('illustrated', HELD);
  expect(await page.evaluate(() => [...assetReads].sort())).toEqual(CITADEL_ART);
  const drawn = await colors([floor, rug, fighter]);
  for (const index of [0, 1, 2]) expect(drawn[index]).not.toBe(plain[index]);
  expect(await page.evaluate(() => studio.state.issues)).toEqual([]);
  expect(errors).toEqual([]);
});

test('a scenario the look doesn\'t list gets the same look without art, and reads none', async () => {
  await select(PF, '@roadside');
  const probes = Array.from({ length: 40 }, (_, index) => ({ x: 0.5 + (index % 8) * 2.3, y: 0.5 + Math.floor(index / 8) * 2.1 }));
  const plain = await colors(probes);
  const before = await page.evaluate(() => assetReads.length);
  await look('illustrated', 0);
  expect(await page.evaluate(() => studio.state.presentation!.id)).toBe('illustrated');
  expect(await colors(probes)).toEqual(plain);
  expect(await page.evaluate(() => assetReads.length)).toBe(before);
  await select(PF, 'citadel');
});

test('pieces and cells are picked the same with art and without, at fit and under zoom', async () => {
  const cells = [{ x: 8, y: 6 }, { x: 12, y: 6 }, { x: 5, y: 2 }, { x: 0, y: 0 }];
  const picks = async () => {
    const found: unknown[] = [];
    for (const zoomed of [false, true]) {
      await page.evaluate((on) => (on ? boards.get('main')!.zoom(0.6) : boards.get('main')!.fit()), zoomed);
      await settle();
      for (const [id, point] of Object.entries(await tokens())) {
        await click(point);
        found.push([id, (await selected())?.entity]);
      }
      for (const cell of cells) {
        await click({ x: cell.x + 0.5, y: cell.y + 0.5 });
        found.push((await selected())?.cell);
      }
    }
    await page.evaluate(() => boards.get('main')!.fit());
    return found;
  };
  await look('default', 0);
  const plain = await picks();
  await look('illustrated', HELD);
  const drawn = await picks();
  expect(drawn).toEqual(plain);
  // Each piece was picked by a click on it, and each cell by a click in it.
  const ids = Object.keys(await tokens());
  expect(plain.slice(0, ids.length)).toEqual(ids.map((id) => [id, id]));
  expect(plain.slice(ids.length, ids.length + cells.length)).toEqual(cells);
  await page.evaluate(() => studio.selectEntity(undefined));
});

test('selection, marks and a heatmap draw over art, an effect plays over it, and a terrain layer shows over the background', async () => {
  const fighter = (await tokens()).fighter;
  const probes = [{ x: 8.035, y: 6.5 }, { x: fighter.x + 0.5, y: fighter.y }, { x: 9.035, y: 7.5 }, { x: 12.5, y: 6.5 }, { x: 5.5, y: 2.5 }, { x: 0.5, y: 0.5 }];
  const marked = async () => {
    const bare = await colors(probes);
    await page.evaluate(() => studio.selectEntity(undefined, { x: 8, y: 6 }));
    const cell = (await colors(probes))[0];
    await page.evaluate(() => studio.selectEntity('fighter'));
    const ring = (await colors(probes))[1];
    await page.evaluate(() => {
      studio.selectEntity(undefined);
      boards.get('main')!.setMarks([{ x: 9, y: 7, message: 'marked' }]);
      boards.get('main')!.setHeatmap({ cells: { '12,6': 3 } });
    });
    const [, , mark, heat] = await colors(probes);
    await page.evaluate(() => {
      boards.get('main')!.setMarks([]);
      boards.get('main')!.setHeatmap(null);
    });
    return { bare, cell, ring, mark, heat };
  };
  await look('default', 0);
  const plain = await marked();
  await look('illustrated', HELD);
  const drawn = await marked();
  // What is drawn over the board is the color it is without art, and not the art's.
  for (const [index, key] of (['cell', 'ring', 'mark'] as const).entries()) {
    expect(drawn[key], key).toBe(plain[key]);
    expect(drawn[key], key).not.toBe(drawn.bare[index]);
  }
  expect(drawn.heat).not.toBe(drawn.bare[3]);
  // Rough ground and rock are painted over the floor as they are over the plain board, and go when the layer is hidden.
  expect(drawn.bare.slice(4)).toEqual(plain.bare.slice(4));
  await page.evaluate(() => boards.get('main')!.setLayerHidden('terrain', true));
  const hidden = await colors(probes);
  expect(hidden[4]).not.toBe(drawn.bare[4]);
  expect(hidden[5]).not.toBe(drawn.bare[5]);
  await page.evaluate(() => boards.get('main')!.setLayerHidden('terrain', false));

  // A loss of Hit Points plays its effect over the pieces.
  await page.evaluate(() => {
    const { log } = studio.state.match!;
    studio.setCursor(log.findIndex((entry) => entry.t === 'signal' && entry.name === 'hp.lose') + 1);
  });
  await page.waitForSelector('[data-board="main"] .replay-effects [data-effect]', { state: 'attached' });
  await page.evaluate(() => studio.setCursor(0));
});

test('INV-1: switching between `default`, `illustrated` and no look at one event keeps the record, the variant hash and the cursor', async () => {
  await page.evaluate(() => studio.setCursor(150));
  const held = () => page.evaluate(() => [JSON.stringify(studio.state.match!.record), studio.state.hash, studio.state.cursor]);
  const before = await held();
  for (const [id, images] of [['illustrated', HELD], ['none', 0], ['default', 0], ['illustrated', HELD]] as const) {
    await look(id, images);
    expect(await held()).toEqual(before);
  }
});

test('a missing file and a corrupt one are issues of the look, and only what named them falls back', async () => {
  const path = `studio/presentation/${PF}/torn.yaml`;
  await look('default', 0);
  const pieces = await tokens();
  const plain = await colors([pieces.fighter, pieces.cleric, { x: 8.5, y: 6.5 }]);
  await page.evaluate(([at, ruleset]) => {
    const { project } = studio.state;
    (project!.files as MemoryFiles).assets.set(`studio/presentation/${ruleset}/art/torn.png`, new Blob(['not an image']));
    const art = `
art:
  scenarios: [citadel]
  background: { image: art/citadel/floor.webp }
  scenery:
    - { image: art/lost.jpg, at: [12, 6], size: 2 }
  instruments:
    creature:
      by: "self.name"
      values:
        Fighter: { image: art/torn.png }
        Cleric: { image: art/cleric.png }
`;
    studio.writeFile(at, `${project!.text(`studio/presentation/${ruleset}/default.yaml`)}${art}`);
  }, [path, PF]);
  await look('torn', 2);
  await page.waitForFunction(() => studio.state.issues.length === 2);
  const issues = await page.evaluate(() => studio.state.issues.map(({ file, path: key, message, line }) => ({ file, key, message, line: typeof line })));
  expect(issues.sort((a, b) => (a.key < b.key ? -1 : 1))).toEqual([
    { file: path, key: 'art.instruments.creature.values.Fighter.image', message: 'art/torn.png can\'t be read as an image', line: 'number' },
    { file: path, key: 'art.scenery.0.image', message: 'art/lost.jpg is not in the look\'s folder', line: 'number' },
  ]);
  const drawn = await colors([pieces.fighter, pieces.cleric, { x: 8.5, y: 6.5 }]);
  // The fighter is the plain counter; the cleric and the floor are pictures.
  expect(drawn[0]).toBe(plain[0]);
  expect(drawn[1]).not.toBe(plain[1]);
  expect(drawn[2]).not.toBe(plain[2]);
  expect(errors).toEqual([]);
  await look('default', 0);
  await page.evaluate((at) => {
    studio.state.project!.remove(at);
    studio.set({ revision: studio.state.project!.revision });
  }, path);
});

test('the renderer\'s count of textures goes back to what it was after a switch of look', async () => {
  const count = () => page.evaluate(() => boards.get('main')!.textureCount);
  await page.evaluate(() => studio.setCursor(150));
  await look('default', 0);
  const plain = await count();
  await look('none', 0);
  const none = await count();
  await look('illustrated', HELD);
  // The images and what the models bring, and with them the counters that stood in while they were read, if a frame showed those.
  expect(await count()).toBeGreaterThan(plain);
  await look('default', 0);
  expect(await count()).toBe(plain);
  await look('none', 0);
  expect(await count()).toBe(none);
  await look('default', 0);
  expect(await count()).toBe(plain);
});

test('gin rummy\'s `illustrated` look draws its faces and the stock\'s back, and never reads a face the viewer can\'t see', async () => {
  await select('gin-rummy', '@to-100');
  const hands = await page.evaluate(() => {
    const { match, decisions } = { match: studio.state.match!, decisions: studio.state.match!.decisions };
    studio.setCursor(decisions[0]);
    const state = match.cache.at(decisions[0]);
    return Object.fromEntries(Object.entries(state.entities).filter(([, entity]) => entity.kind === 'player').map(([id, entity]) => [id, entity.fields.hand as number[]]));
  });
  const [viewer, other] = Object.keys(hands);
  const file = (card: number) => `studio/presentation/gin-rummy/art/cards/${({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' } as Record<number, string>)[Math.floor(card / 4) + 2] ?? Math.floor(card / 4) + 2}${'CDHS'[card % 4]}.png`;
  const before = await page.evaluate(() => assetReads.length);
  await page.evaluate((agent) => studio.set({ viewAs: agent }), viewer);
  await page.evaluate(() => studio.setLook('illustrated'));
  await page.waitForFunction((count) => boards.get('main')!.artCount >= count, hands[viewer].length + 1);
  await settle();
  const read = await page.evaluate((from) => assetReads.slice(from), before);
  for (const card of hands[viewer]) expect(read).toContain(file(card));
  for (const card of hands[other]) expect(read).not.toContain(file(card));
  expect(read).toContain('studio/presentation/gin-rummy/art/cards/back.webp');
  expect(await page.evaluate(() => studio.state.issues)).toEqual([]);
  expect(errors).toEqual([]);
  await page.evaluate(() => studio.set({ viewAs: 'all' }));
});

test('both illustrated boards, in both themes, at desktop width and at 390 px', async () => {
  for (const [name, ruleset, variant, images] of [['citadel', PF, 'citadel', HELD], ['gin-rummy', 'gin-rummy', '@to-100', 22]] as const) {
    await select(ruleset, variant);
    await page.evaluate(() => studio.setLook('illustrated'));
    if (name === 'gin-rummy') await page.evaluate(() => studio.setCursor(studio.state.match!.decisions[12]));
    for (const [width, height] of [[1500, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((to) => studio.setTheme(to), theme);
        await page.waitForFunction((count) => boards.get('main')!.artCount >= count, images);
        await settle();
        await settle();
        await page.screenshot({ path: `${shots}art-${name}-${theme}-${width}.png` });
      }
    }
  }
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.evaluate(() => studio.setTheme('light'));
  expect(errors).toEqual([]);
});

test('art is read from a folder when its look is shown, and not when the folder opens', async () => {
  const before = await page.evaluate(async (ruleset) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(`art-${Date.now()}`, { create: true });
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
  expect(await page.evaluate(() => [studio.state.project!.files.saves, studio.looks()])).toEqual([true, ['default', 'illustrated']]);
  expect(await page.evaluate(() => assetReads.length)).toBe(before);
  await look('illustrated', HELD);
  expect(await page.evaluate((from) => assetReads.slice(from).sort(), before)).toEqual(CITADEL_ART);
  expect(await page.evaluate(() => studio.state.issues)).toEqual([]);
  expect(errors).toEqual([]);
});

test('disposing a board gives back every texture', async () => {
  const held = await page.evaluate(() => ({ textures: boards.get('main')!.textureCount, art: boards.get('main')!.artCount }));
  expect(held.art).toBe(HELD);
  expect(held.textures).toBeGreaterThan(held.art);
  expect(await page.evaluate(() => {
    const board = boards.get('main')!;
    board.dispose();
    return [board.textureCount, board.artCount];
  })).toEqual([0, 0]);
});

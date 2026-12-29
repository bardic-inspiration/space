// Looking into a map level by level, in the built site.

import { expect, test } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { BoardPoint } from '../../src/present/types.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;

const { page, errors, select, settle, inked } = await openSite();

const level = () => page.locator('.level select');
/** Where every piece of the state on show stands. */
const pieces = () => page.evaluate(() => {
  const { presentation, cache } = studio.state.match!;
  return Object.fromEntries(presentation.layout(cache.at(studio.state.cursor)).slice(1)
    .flatMap(({ items }) => items.flatMap((item) => (item.entity && item.point ? [[item.entity, item.point] as const] : []))));
});
const client = (point: BoardPoint) => page.evaluate((at) => boards.get('main')!.toClient(at), point);
const click = async (point: BoardPoint) => {
  await page.evaluate(() => studio.selectEntity(undefined));
  // The inspector opens and closes with the selection, which resizes the board.
  await settle();
  const spot = await client(point);
  await page.mouse.click(spot.x, spot.y);
};
const selected = () => page.evaluate(() => studio.state.selection);

test('Level is offered on a map with levels alone, lists each, and counts the pieces above', async () => {
  await select('checkers', '@standard');
  await settle();
  expect(await level().count()).toBe(0);
  await select('dnd-5e-2024', '@ravine-bridge');
  await settle();
  const levels = await page.evaluate(() => studio.state.compiled!.scenario.map!.levels!);
  expect(await level().locator('option').allInnerTexts()).toEqual(['All', ...Array.from({ length: levels }, (_, z) => String(z))]);
  expect(await page.locator('.level .above').count()).toBe(0);
  const above = Object.values(await pieces()).filter((point) => point.h! > 3).length;
  expect(above).toBeGreaterThan(0);
  await level().selectOption('3');
  await expect.poll(() => page.locator('.level .above').innerText()).toBe(`${above} above`);
  await settle();
  expect(await page.evaluate(() => [...document.querySelectorAll('.tracked-token')].map((token) => token.getAttribute('data-token')))).not.toContain('kobold-a');
  expect(await inked()).toBeGreaterThan(50);
  await page.screenshot({ path: `${shots}level.png` });
  expect(errors).toEqual([]);
});

test('INV-1: changing the level keeps the record, the variant hash and the cursor', async () => {
  await select('dnd-5e-2024', '@ravine-bridge');
  await page.evaluate(() => studio.setCursor(150));
  const held = () => page.evaluate(() => [JSON.stringify(studio.state.match!.record), studio.state.hash, studio.state.cursor]);
  const before = await held();
  for (const value of ['0', '4', 'all']) {
    await level().selectOption(value);
    await settle();
    expect(await held()).toEqual(before);
  }
});

test('a click picks a piece at its height, and a ledge’s own cell, from the top and tilted', async () => {
  for (const tilt of [false, true]) {
    await select('dnd-5e-2024', '@ravine-bridge');
    await page.evaluate((on) => studio.set({ tilt: on }), tilt);
    await settle();
    const kobold = (await pieces())['kobold-b'];
    expect(kobold.h).toBe(5);
    await click({ ...kobold, h: kobold.h! + 0.15 });
    await expect.poll(async () => (await selected())?.entity).toBe('kobold-b');

    await select('dnd-5e-2024', '@gatehouse');
    await settle();
    await click({ x: 13.5, y: 3.5, h: 3 });
    await expect.poll(async () => (await selected())?.cell).toEqual({ x: 13, y: 3, z: 3 });
  }
  await page.evaluate(() => studio.set({ tilt: false }));
});

test('a referee’s paint in a fork is written at the cell the click picked', async () => {
  await select('dnd-5e-2024', '@gatehouse');
  await page.evaluate(() => {
    studio.set({ mode: 'run' });
    studio.setCursor(studio.state.match!.decisions[0]);
  });
  await page.waitForFunction(() => studio.state.decision?.info);
  await page.getByRole('button', { name: 'terrain difficult', exact: true }).click();
  await settle();
  const spot = await client({ x: 13.5, y: 3.5, h: 3 });
  await page.mouse.click(spot.x, spot.y);
  await page.getByRole('button', { name: 'Run the fork' }).click();
  await page.waitForFunction(() => studio.state.branch !== null && !studio.state.running);
  expect(await page.evaluate(() => studio.state.branch!.log[studio.state.branch!.fork!.at])).toMatchObject({ t: 'ground', by: 'referee', at: { x: 13, y: 3, z: 3 } });
  expect(errors).toEqual([]);
});

test('a line of sight, a replay effect from above and the selection ring are drawn at their heights', async () => {
  await select('dnd-5e-2024', '@gatehouse');
  await page.evaluate(() => studio.set({ tilt: true, panel: null }));
  // The first blow struck between two levels.
  const found = await page.evaluate(() => {
    const { log, cache } = studio.state.match!;
    for (const entry of log) {
      if (entry.t !== 'signal' || entry.name !== 'attack.aimed') continue;
      const [from, to] = [entry.args.attacker, entry.args.target].map((id) => cache.at(entry.seq).entities[id as string].fields.pos as unknown as { x: number; y: number; z: number });
      if (from.z !== to.z) return { seq: entry.seq, attacker: entry.args.attacker as string, target: entry.args.target as string };
    }
    return null;
  });
  expect(found).not.toBeNull();
  await page.evaluate((seq) => studio.setCursor(seq + 1), found!.seq);
  await page.locator('[data-effect="line"] polyline').first().waitFor({ state: 'attached' });
  await settle();
  const at = await pieces();
  const ends = [at[found!.attacker], at[found!.target]];
  expect(ends[0].h).not.toBe(ends[1].h);
  const drawn = (await page.locator('[data-effect="line"] polyline').first().getAttribute('points'))!.split(' ').map((pair) => pair.split(',').map(Number));
  const projected = await page.evaluate((points) => points.map(boards.get('main')!.projector()), ends);
  drawn.forEach(([x, y], index) => {
    expect(x).toBeCloseTo(projected[index].x, 0);
    expect(y).toBeCloseTo(projected[index].y, 0);
  });

  // The ring and the overlay's two ends, read from the scene.
  await page.evaluate(([id, a, b]) => {
    studio.selectEntity(id as string);
    studio.set({ overlay: [{ fn: 'lineOfSight', args: [a, b], result: true }] as never });
  }, [found!.attacker, { x: 13, y: 2, z: 3 }, { x: 1, y: 4, z: 2 }] as const);
  await settle();
  const scene = await page.evaluate(() => {
    type Mesh = { name: string; position: { x: number; y: number; z: number }; instanceMatrix: { array: ArrayLike<number> } };
    const { layers } = boards.get('main') as unknown as { layers: Record<'selection' | 'overlay', { children: Mesh[] }> };
    const [{ position }] = layers.selection.children;
    // The two dots are instances of one mesh: each one's place is the last column of its matrix.
    const dots = layers.overlay.children.find((child) => child.name === 'dot')!.instanceMatrix.array;
    return { ring: { x: position.x, y: position.z, h: position.y }, ends: [0, 16].map((at) => ({ x: dots[at + 12], y: dots[at + 14], h: dots[at + 13] })) };
  });
  const screen = async (point: BoardPoint, on: BoardPoint) => {
    const [got, want] = [await client(point), await client(on)];
    expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(8);
  };
  await screen(scene.ring, ends[0]);
  await screen(scene.ends[0], { x: 13.5, y: 2.5, h: 3 });
  await screen(scene.ends[1], { x: 1.5, y: 4.5, h: 2 });
  await page.screenshot({ path: `${shots}level-heights.png` });
  expect(errors).toEqual([]);
});

test('selecting an entity on a level cut away sets Level to All', async () => {
  await select('dnd-5e-2024', '@ravine-bridge');
  await settle();
  await level().selectOption('3');
  await page.evaluate(() => studio.selectEntity('haldo'));
  expect(await level().inputValue()).toBe('3');
  await page.evaluate(() => studio.selectEntity('kobold-a'));
  await expect.poll(() => level().inputValue()).toBe('all');
  expect(errors).toEqual([]);
});

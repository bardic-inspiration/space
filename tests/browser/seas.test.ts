// Battleship as two seas, in the built site.

import { expect, test } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;

const { page, errors, select, settle, inked } = await openSite();

/** Where a cell's middle is on the screen, on the sea of a seat. */
const client = (x: number, y: number, sea: string) =>
  page.evaluate(([cx, cy, key]) => boards.get('main')!.toClient({ x: (cx as number) + 0.5, y: (cy as number) + 0.5 }, key as string), [x, y, sea]);
const click = async (x: number, y: number, sea: string) => {
  await page.evaluate(() => studio.selectEntity(undefined));
  // The inspector opens and closes with the selection, which resizes the board.
  await settle();
  const spot = await client(x, y, sea);
  await page.mouse.click(spot.x, spot.y);
};
const selected = () => page.evaluate(() => studio.state.selection);
const toEnd = () => page.evaluate(() => studio.setCursor(studio.state.match!.log.length));

test('a click on a ship selects it, on either sea, and on open water gives the map’s cell', async () => {
  for (const tilt of [false, true]) {
    await select('battleship', '@harbor');
    await page.evaluate((on) => studio.set({ tilt: on }), tilt);
    await toEnd();
    await settle();
    expect(await page.evaluate(() => studio.state.presentation!.boards!.map((board) => board.title))).toEqual(["Red's sea", "Blue's sea"]);
    await click(1, 0, 'red');
    await expect.poll(async () => (await selected())?.entity).toBe('red-cruiser');
    await click(5, 2, 'blue');
    await expect.poll(async () => (await selected())?.entity).toBe('blue-cruiser');
    // (0, 0) is red's on its own sea and water on blue's.
    await click(0, 0, 'blue');
    await expect.poll(selected).toEqual({ cell: { x: 0, y: 0 } });
    expect(await inked()).toBeGreaterThan(20);
    await page.screenshot({ path: `${shots}seas${tilt ? '-tilted' : ''}.png` });
  }
  await page.evaluate(() => studio.set({ tilt: false }));
  expect(errors).toEqual([]);
});

test('a fork beside its parent shows both with their seas, at desktop and phone widths', async () => {
  await select('battleship', '@harbor');
  await page.evaluate(async () => { await studio.runFork({}, studio.state.match!.decisions[20]); });
  await toEnd();
  for (const [width, height] of [[1500, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await settle();
    for (const name of ['main', 'partner']) {
      expect(await inked(name)).toBeGreaterThan(20);
      // Both seas of each lie inside its board.
      const inside = await page.evaluate((board) => {
        const bounds = document.querySelector(`[data-board="${board}"] canvas`)!.getBoundingClientRect();
        return [{ x: 0, y: 0, key: 'red' }, { x: 6, y: 6, key: 'blue' }].every(({ x, y, key }) => {
          const at = boards.get(board)!.toClient({ x, y }, key);
          return at.x >= bounds.left && at.x <= bounds.right && at.y >= bounds.top && at.y <= bounds.bottom;
        });
      }, name);
      expect(inside).toBe(true);
    }
    await page.screenshot({ path: `${shots}seas-fork-${width}.png` });
  }
  await page.setViewportSize({ width: 1500, height: 900 });
  expect(errors).toEqual([]);
});

test('a mid-match picture, with ships still afloat on both seas', async () => {
  await select('battleship', '@coast');
  await page.evaluate(() => studio.setCursor(studio.state.match!.decisions[18]));
  await page.evaluate(() => studio.selectEntity('blue-cruiser'));
  await settle();
  await page.screenshot({ path: `${shots}seas-mid.png` });
  expect(errors).toEqual([]);
});

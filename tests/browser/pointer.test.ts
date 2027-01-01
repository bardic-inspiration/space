// The site's pointer helpers (`site.ts`), on a board that a selection moves.

import { expect, test } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;

const { page, errors, select, settle, click } = await openSite();

const tokens = () => page.evaluate(() => {
  const { presentation, match, cursor } = studio.state;
  return Object.fromEntries(presentation!.layout(match!.cache.at(cursor)).flatMap(({ items }) => items).filter((item) => item.entity && item.point).map((item) => [item.entity!, item.point!]));
});
const width = () => page.evaluate(() => document.querySelector<HTMLElement>('[data-board="main"]')!.clientWidth);

test('a click lands in its cell straight after a selection opened the inspector and moved the board', async () => {
  await select('pathfinder-2e-slice', 'citadel');
  await settle();
  const { fighter } = await tokens();
  // A cell is the smallest thing a click can name, so a click that is off by the board's move names another.
  const cell = { x: 1, y: 3 };
  const picked: unknown[] = [];
  for (let round = 0; round < 12; round++) {
    await page.evaluate(() => studio.set({ selection: null, panel: null }));
    const wide = await width();
    await click(fighter);
    await click({ x: cell.x + 0.5, y: cell.y + 0.5 });
    picked.push(await page.evaluate(() => studio.state.selection?.cell));
    // The board did move between the two clicks.
    expect(await width()).toBeLessThan(wide);
  }
  expect(picked).toEqual(Array(12).fill(cell));
  expect(errors).toEqual([]);
});

test('a click lands in its cell when the board was moved in the task before it', async () => {
  const cell = { x: 1, y: 3 };
  for (const padding of ['260px', '']) {
    await page.evaluate(() => studio.set({ selection: null }));
    // The layout changes here and the board hears of it in the next frame.
    await page.evaluate((left) => { document.querySelector<HTMLElement>('.work')!.style.paddingLeft = left; }, padding);
    await click({ x: cell.x + 0.5, y: cell.y + 0.5 });
    expect(await page.evaluate(() => studio.state.selection?.cell), padding).toEqual(cell);
  }
  expect(errors).toEqual([]);
});

// A map with levels drawn as relief, in the built site.

import { expect, test } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;

const { page, errors, select, settle, cell, inked } = await openSite();

test('a click on any cell of a Large creature selects it, and the legend follows the cursor', async () => {
  await select('dnd-5e-2024', '@ravine-bridge');
  await settle();
  // The hippogriff covers (9, 0) to (10, 1), one level up.
  for (const [x, y] of [[9, 0], [10, 0], [9, 1], [10, 1]]) {
    await page.evaluate(() => studio.selectEntity(undefined));
    const spot = await cell(x, y);
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(() => page.evaluate(() => studio.state.selection?.entity)).toBe('hippogriff');
  }
  const legend = page.locator('.key [data-layer="terrain"]');
  expect((await legend.allInnerTexts()).map((text) => text.toLowerCase())).toEqual(['stairs', 'rock']);
  await page.evaluate(() => {
    const write = studio.state.match!.log.find((entry) => entry.t === 'ground')!;
    studio.setCursor(write.seq + 1);
  });
  await settle();
  expect((await legend.allInnerTexts()).map((text) => text.toLowerCase())).toEqual(['difficult', 'stairs', 'rock']);
  expect(errors).toEqual([]);
});

test('a piece is projected at its height when the board is tilted, and the relief draws in both themes', async () => {
  await select('dnd-5e-2024', '@gatehouse');
  await page.evaluate(() => studio.set({ tilt: true }));
  await settle();
  const [low, high] = await page.evaluate(() => [2, 5].map((h) => boards.get('main')!.toClient({ x: 8, y: 1, h }).y));
  expect(high).toBeLessThan(low);
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((name) => studio.setTheme(name), theme);
    expect(await inked()).toBeGreaterThan(50);
    await page.screenshot({ path: `${shots}relief-${theme}.png` });
  }
  expect(errors).toEqual([]);
});

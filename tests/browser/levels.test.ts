// A map with levels in the built site: cells have three numbers, and the map
// tab leaves the map alone.

import { describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;

const { page, errors, select, settle, drag, hover } = await openSite();

describe('a map with levels', () => {
  test('names a cell by three numbers in the inspector and as the pointer passes, and a flat map by two', async () => {
    await select('dnd-5e-2024', '@ravine-bridge');
    const written = await page.evaluate(() => {
      const ground = studio.state.match!.log.find((entry) => entry.t === 'ground') as unknown as { seq: number; at: { x: number; y: number; z: number } };
      studio.setCursor(ground.seq + 1);
      studio.selectEntity(undefined, ground.at);
      return ground.at;
    });
    await settle();
    expect(await page.locator('.inspector').innerText()).toContain(`Cell (${written.x}, ${written.y}, ${written.z})`);
    // The square under the pointer is the cell that rests on the top of its column.
    const top = await page.evaluate(() => {
      const map = studio.state.compiled!.scenario.map!;
      const column = map.blocksMove.filter((held) => held.x === map.blocksMove[0].x && held.y === map.blocksMove[0].y);
      return { x: column[0].x, y: column[0].y, z: Math.min(Math.max(...column.map((held) => held.z!)) + 1, map.levels! - 1) };
    });
    await hover({ x: top.x + 0.5, y: top.y + 0.5, h: top.z });
    await expect.poll(() => page.evaluate(() => studio.state.hover)).toBe(`(${top.x}, ${top.y}, ${top.z})`);

    await select('checkers', '@standard');
    await page.evaluate(() => studio.selectEntity(undefined, { x: 3, y: 3 }));
    await settle();
    expect(await page.locator('.inspector').innerText()).toContain('Cell (3, 3)');
    expect(errors).toEqual([]);
  });

  test('is shown by the map tab, which writes nothing when it is opened, clicked and dragged over', async () => {
    await select('dnd-5e-2024', '@pack-ambush');
    const files = () => page.evaluate(() => [...(studio.state.project!.files as unknown as { files: Map<string, string> }).files].map(([path, text]) => `${path} ${text.length}`).filter((path) => path.startsWith('studio/')));
    const before = await files();
    const hash = await page.evaluate(() => studio.state.hash);
    await page.evaluate(() => studio.set({ mode: 'build' }));
    await page.locator('.tabs button', { hasText: 'Map' }).click();
    expect(await page.locator('[data-testid="map-readonly"]').innerText()).toContain('a map with levels');
    expect(await page.getByRole('button', { name: 'brush' }).count()).toBe(0);
    await drag({ x: 2.5, y: 1.5 }, { x: 5.5, y: 1.5 });
    await page.evaluate(() => studio.state.project!.saved());
    expect(await files()).toEqual(before);
    expect(await page.evaluate(() => [studio.state.variant, studio.state.hash])).toEqual(['@pack-ambush', hash]);
    expect(errors).toEqual([]);
  });
});

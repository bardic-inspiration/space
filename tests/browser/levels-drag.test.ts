// Moving a creature on a map with levels, in the built site.

import { expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;

const { page, errors, answer, select, cell } = await openSite();

test('a creature dragged across the yard stays at the yard’s level', async () => {
  await select('dnd-5e-2024', '@gatehouse');
  await page.evaluate(() => studio.set({ mode: 'build' }));
  await page.locator('.tabs button', { hasText: 'Entities' }).click();
  answer('moved');
  // The scout starts at (1, 2), two levels up.
  const [from, to] = [await cell(1, 2), await cell(1, 4)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  const path = 'studio/variants/dnd-5e-2024/moved/files/scenarios/gatehouse.yaml';
  await page.waitForFunction((file) => studio.state.project!.has(file), path);
  expect(await page.evaluate((file) => studio.state.project!.text(file), path)).toMatch(/id: scout,.*pos: \[ ?1, 4, 2 ?\]/);
  expect(errors).toEqual([]);
});

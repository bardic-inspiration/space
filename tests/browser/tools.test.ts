// The board's tools in each mode, on a map with levels, in the built site.

import { expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;

const { page, errors, answer, select, settle, cell } = await openSite();

const level = () => page.getByRole('combobox', { name: /^Level/ });
const mode = (name: 'Run' | 'Build' | 'Analyze') => page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name }).click();
/** The app is on the page and has said nothing is wrong. */
async function stands(after: string) {
  await settle();
  expect(await page.locator('.board-tools').count(), after).toBe(1);
  expect(errors, after).toEqual([]);
}

async function everyTool(where: string) {
  for (const value of ['0', '1', 'all', '1']) {
    await level().selectOption(value);
    await stands(`${where}: level ${value}`);
  }
  for (const look of ['none', 'default']) {
    await page.getByRole('combobox', { name: 'Look' }).selectOption(look);
    await stands(`${where}: look ${look}`);
  }
  for (const title of ['Tilt', 'Zoom in', 'Zoom out', 'Fit the map (F)', 'Tilt']) {
    await page.getByTitle(title, { exact: true }).click();
    await stands(`${where}: ${title}`);
  }
  await page.locator('.layers summary').click();
  const boxes = page.locator('.layers input');
  for (let index = 0; index < await boxes.count(); index++) {
    for (let twice = 0; twice < 2; twice++) await boxes.nth(index).click();
    await stands(`${where}: layer ${index}`);
  }
  await page.locator('.layers summary').click();
}

test('every board tool works in Run, Build and Analyze', async () => {
  await select('dnd-5e-2024', '@ravine-bridge');
  await stands('opening');
  await everyTool('Run');
  // Level 1 is still chosen in Run, and is carried into the others.
  await mode('Build');
  await stands('Build, with Run’s level');
  await everyTool('Build');
  await mode('Analyze');
  await stands('Analyze, with Build’s level');
  await everyTool('Analyze');
  await mode('Run');
  await stands('Run again');
});

test('INV-1: choosing a level in any mode keeps the record, the variant hash and the cursor', async () => {
  await mode('Run');
  await select('dnd-5e-2024', '@ravine-bridge');
  await page.evaluate(() => studio.setCursor(150));
  const held = () => page.evaluate(() => [JSON.stringify(studio.state.match!.record), studio.state.hash, studio.state.cursor]);
  const before = await held();
  for (const name of ['Run', 'Build', 'Analyze'] as const) {
    await mode(name);
    for (const value of ['0', '4', 'all']) {
      await level().selectOption(value);
      await settle();
      expect(await held(), `${name}, level ${value}`).toEqual(before);
    }
  }
  await mode('Run');
});

test('a level the map lacks becomes All when the scenario changes', async () => {
  await mode('Run');
  await select('dnd-5e-2024', '@ravine-bridge');
  await mode('Build');
  answer('levels-variant');
  await page.getByRole('button', { name: 'New variant' }).click();
  await page.waitForFunction(() => studio.state.variant === 'levels-variant' && studio.state.compiled);
  const top = await page.evaluate(() => studio.state.compiled!.scenario.map!.levels! - 1);
  await level().selectOption(String(top));
  await page.getByRole('combobox', { name: 'Scenario' }).selectOption('worg-vs-scout');
  await page.waitForFunction(() => studio.state.compiled!.scenario.doc.scenario.id === 'worg-vs-scout');
  await stands('after the scenario changed');
  const levels = await page.evaluate(() => studio.state.compiled!.scenario.map!.levels!);
  expect(levels).toBeLessThanOrEqual(top);
  expect(await page.evaluate(() => studio.state.level)).toBe(null);
  expect(await level().inputValue()).toBe('all');
  await page.evaluate(() => studio.selectEntity(undefined));
  await settle();
  const spot = await cell(0, 0);
  await page.mouse.click(spot.x, spot.y);
  await expect.poll(() => page.evaluate(() => studio.state.selection?.cell?.z ?? studio.state.selection?.entity)).toBeDefined();
  expect(await page.evaluate(() => studio.state.selection?.cell?.z ?? 0)).toBeLessThan(levels);
});

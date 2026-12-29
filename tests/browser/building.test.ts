// Building with creatures of any size (`docs/building.md`): the ring round a
// large one, dragging it, its fields in the inspector, and placing from content
// by keyboard.

import { describe, expect, test } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { BoardPoint } from '../../src/present/types.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;

const { page, errors, answer, select, settle } = await openSite();

const build = async (variant: string, tilt = false) => {
  await select('dnd-5e-2024', variant);
  await page.evaluate((on) => {
    studio.set({ mode: 'build', tilt: on });
    studio.selectEntity(undefined);
  }, tilt);
  await page.locator('.tabs button', { hasText: 'Entities' }).click();
  await page.locator('details.content summary').waitFor();
  await settle();
};
const file = (id: string) => `studio/variants/dnd-5e-2024/${id}/files/scenarios/ravine-bridge.yaml`;
const written = async (id: string) => {
  await page.waitForFunction((path) => studio.state.project!.has(path), file(id));
  return page.evaluate((path) => studio.state.project!.text(path)!, file(id));
};
const client = (point: BoardPoint) => page.evaluate((at) => boards.get('main')!.toClient(at), point);
const drag = async (from: BoardPoint, to: BoardPoint) => {
  const [a, b] = [await client(from), await client(to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
};

test('the ring round a selected creature of size 2 goes round its four cells', async () => {
  for (const tilt of [false, true]) {
    await build('@ravine-bridge', tilt);
    await page.evaluate(() => studio.selectEntity('ettin'));
    await settle();
    const ring = await page.evaluate(() => {
      const { layers } = boards.get('main') as unknown as { layers: { selection: { children: { position: { x: number; y: number; z: number }; geometry: { parameters: { innerRadius: number; outerRadius: number } } }[] } } };
      const [mesh] = layers.selection.children;
      return { x: mesh.position.x, y: mesh.position.z, inner: mesh.geometry.parameters.innerRadius, outer: mesh.geometry.parameters.outerRadius };
    });
    // Its cells are (11, 4) to (12, 5): the ring's middle is their shared corner, and it is as wide as they are.
    expect([ring.x, ring.y]).toEqual([12, 5]);
    expect(ring.inner).toBeGreaterThan(0.9);
    expect(ring.outer).toBeLessThan(1.1);
    await page.screenshot({ path: `${shots}building-ring${tilt ? '-tilted' : ''}.png` });
  }
});

describe('a creature of size 2 dragged by its far corner', () => {
  for (const [name, tilt] of [['from', false], ['tilted', true]] as const) {
    test(`moves as far as the pointer did, ${tilt ? 'with the board tilted' : 'from the top'}`, async () => {
      await build('@ravine-bridge', tilt);
      answer(`drag-${name}`);
      // The ettin covers (11, 4) to (12, 5): grabbed at (12, 5), one cell to the east.
      await drag({ x: 12.5, y: 5.5, h: 3 }, { x: 13.5, y: 5.5, h: 3 });
      expect(await written(`drag-${name}`)).toMatch(/id: ettin,.*pos: \[12, 4, 3\]/);
      expect(errors).toEqual([]);
    });
  }
});

const inspector = page.locator('.inspector');
const rows = inspector.locator('table.fields th');
const filter = page.getByRole('searchbox', { name: 'Filter fields' });
const all = page.getByRole('checkbox', { name: 'All fields' });

describe('Build’s inspector', () => {
  test('opens a creature with a short list, a filter and All fields', async () => {
    await build('@ravine-bridge');
    await page.evaluate(() => studio.selectEntity('ettin'));
    const total = await page.evaluate(() => Object.keys(studio.startState(studio.state.compiled!).entities.ettin.fields).length);
    const short = await rows.count();
    expect(total).toBeGreaterThan(300);
    expect(short).toBeLessThan(total / 4);
    await filter.fill('pos');
    expect(await rows.allInnerTexts()).toContain('pos');
    await filter.fill('no such field');
    expect(await inspector.innerText()).toContain('No field matches.');
    await filter.fill('');
    await all.check();
    expect(await rows.count()).toBe(total);
    // Another entity starts over.
    await page.evaluate(() => studio.selectEntity('haldo'));
    expect(await all.isChecked()).toBe(false);
  });

  test('INV-1: the filter and All fields change no variant and no hash', async () => {
    await build('@ravine-bridge');
    await page.evaluate(() => studio.selectEntity('ettin'));
    const held = () => page.evaluate(() => [studio.state.variant, studio.state.hash, studio.state.match!.record.logHash, studio.state.cursor, studio.state.revision]);
    const before = await held();
    await filter.fill('pos');
    await all.check();
    await filter.fill('');
    await all.uncheck();
    await settle();
    expect(await held()).toEqual(before);
  });

  test('is worked by keyboard, and stays on the screen at 390 px', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await build('@ravine-bridge');
    await page.evaluate(() => studio.selectEntity('ettin'));
    const short = await rows.count();
    await filter.focus();
    await page.keyboard.type('pos');
    expect(await rows.count()).toBeLessThan(short);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    expect(await all.isChecked()).toBe(true);
    for (const control of [filter, all]) {
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await page.screenshot({ path: `${shots}building-inspector-390.png` });
    await page.setViewportSize({ width: 1500, height: 900 });
  });
});

describe('a creature from content placed by keyboard', () => {
  const press = async (locator: ReturnType<typeof page.locator>, key = 'Enter') => {
    await locator.focus();
    await page.keyboard.press(key);
  };
  const choose = async () => {
    // The list stays open from one variant to the next.
    if (!await page.getByRole('textbox', { name: 'Find content' }).isVisible()) await press(page.locator('details.content summary'));
    await page.getByRole('textbox', { name: 'Find content' }).focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('worg');
    await press(page.locator('[data-kind="creature"] [data-entry="worg"]'));
    await page.getByRole('combobox', { name: 'Place seat' }).focus();
    await page.keyboard.type('brutes');
    await page.getByRole('combobox', { name: 'Place side' }).focus();
    await page.keyboard.type('raiders');
  };
  const at = async (x: string, y: string, level: string) => {
    for (const [part, value] of [['x', x], ['y', y], ['level', level]]) await page.getByRole('spinbutton', { name: `Place pos ${part}` }).fill(value);
    await press(page.getByRole('spinbutton', { name: 'Place pos level' }));
  };
  const refusal = page.locator('[data-testid="placing"] [role="alert"]');

  test('is added at the x, y and level typed, and a cell the map lacks is refused with a reason', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await build('@ravine-bridge');
    answer('keyed');
    await choose();
    for (const [x, y, level, reason] of [['99', '1', '3', 'x runs from 0'], ['1', '-1', '3', 'y runs from 0'], ['1', '1', '99', 'level runs from 0'], ['1', '1', '', 'whole number']]) {
      await at(x, y, level);
      expect(await refusal.innerText()).toContain(reason);
    }
    expect(await page.evaluate((path) => studio.state.project!.has(path), file('keyed'))).toBe(false);
    for (const name of ['Place pos x', 'Place pos level']) {
      const box = (await page.getByRole('spinbutton', { name }).boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await page.screenshot({ path: `${shots}building-place-390.png` });
    await at('5', '2', '3');
    expect(await written('keyed')).toContain('{ id: worg, from: worg, fields: { seat: brutes, side: raiders, pos: [5, 2, 3] } }');
    await page.setViewportSize({ width: 1500, height: 900 });
    expect(errors).toEqual([]);
  });

  test('is still added by a click on the board', async () => {
    await build('@ravine-bridge');
    answer('clicked');
    await choose();
    const spot = await client({ x: 5.5, y: 2.5, h: 3 });
    await page.mouse.click(spot.x, spot.y);
    expect(await written('clicked')).toMatch(/from: worg, fields: \{ seat: brutes, side: raiders, pos: \[5, 2, \d\] \}/);
    expect(errors).toEqual([]);
  });
});

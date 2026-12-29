// Placing creatures from content, in the built site.

import { describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;

const { page, errors, answer, select, cell, settle } = await openSite();

const worg = 'studio/variants/dnd-5e-2024/pack/files/scenarios/worg-vs-scout.yaml';
const text = (path: string) => page.evaluate((file) => studio.state.project!.text(file)!, path);
const entities = async (variant: string) => {
  await select('dnd-5e-2024', variant);
  await page.evaluate(() => studio.set({ mode: 'build' }));
  await page.locator('.tabs button', { hasText: 'Entities' }).click();
};
const played = () => page.waitForFunction(() => !studio.state.running && studio.state.match?.hash === studio.state.hash && studio.state.hash !== null);
const click = async (x: number, y: number) => {
  const at = await cell(x, y);
  await page.mouse.click(at.x, at.y);
};
const drag = async (from: [number, number], to: [number, number]) => {
  const [a, b] = [await cell(...from), await cell(...to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
};

describe('a creature from content', () => {
  test('is found by name and by id, picked without changing the match (INV-1), placed by a click and played', async () => {
    await entities('@worg-vs-scout');
    const match = () => page.evaluate(() => [studio.state.variant, studio.state.hash, studio.state.match!.record.logHash, studio.state.cursor, JSON.stringify([...(studio.state.project!.files as unknown as { files: Map<string, string> }).files.keys()])]);
    const before = await match();
    const scenario = await text('rulesets/dnd-5e-2024/scenarios/worg-vs-scout.yaml');
    await page.locator('details.content summary').click();
    const find = page.getByRole('textbox', { name: 'Find content' });
    await find.fill('Priest Acolyte');
    await expect.poll(() => page.locator('[data-kind="creature"] [data-entry="priest-acolyte"]').count()).toBe(1);
    await find.fill('patrol-sco');
    expect(await page.locator('[data-entry]').evaluateAll((found) => found.map((button) => button.getAttribute('data-entry')))).toEqual(['patrol-scout']);
    await find.fill('worg');
    await page.locator('[data-kind="creature"] [data-entry="worg"]').click();
    expect(await match()).toEqual(before);

    await page.getByRole('combobox', { name: 'Place seat' }).selectOption('wild');
    await page.getByRole('combobox', { name: 'Place side' }).fill('monsters');
    answer('pack');
    await click(4, 6);
    await page.waitForFunction((file) => studio.state.project!.has(file), worg);
    const after = await text(worg);
    const line = after.split('\n').find((held) => held.includes('worg-2'))!;
    expect(line).toBe('  - { id: worg-2, from: worg, fields: { seat: wild, side: monsters, pos: [4, 6, 0] } }');
    expect(after.replace(`${line}\n`, '')).toBe(scenario);
    await played();
    expect(await page.evaluate(() => studio.state.match!.log.some((entry) => entry.t === 'intent' && JSON.stringify(entry).includes('worg-2')))).toBe(true);
  });

  test('shows what it overrides apart from what it inherits, and takes an override back', async () => {
    const plain = await text(worg);
    await page.locator('[data-entity="worg-2"]').click();
    const inherited = page.locator('[data-testid="fields-inherited"]');
    expect(await page.locator('[data-testid="entity"]').innerText()).toContain('from the content entry worg');
    expect(await inherited.innerText()).toContain('name');
    expect(await page.locator('[data-testid="fields-overridden"]').count()).toBe(0);
    const name = page.getByRole('textbox', { name: 'worg-2 name' });
    await name.fill('Old Grey');
    await name.press('Enter');
    await expect.poll(() => text(worg)).toContain('name: Old Grey');
    expect(await page.locator('[data-testid="fields-overridden"]').innerText()).toContain('name');
    await page.getByRole('button', { name: 'Take back name' }).click();
    await expect.poll(() => text(worg)).toBe(plain);
    await expect.poll(() => inherited.innerText()).toContain('name');
  });

  test('shows core’s refusal on the entity when it has no seat', async () => {
    await played();
    await page.getByRole('combobox', { name: 'worg-2 seat' }).selectOption('');
    await expect.poll(() => page.locator('[data-testid="entity-refusals"]').innerText()).toContain('seat');
    expect(await page.locator('[data-entity="worg-2"]').innerText()).toContain('refused');
    await page.screenshot({ path: `${shots}placing-refused.png` });
    await page.getByRole('combobox', { name: 'worg-2 seat' }).selectOption('wild');
    await expect.poll(() => page.locator('[data-testid="entity-refusals"]').count()).toBe(0);
  });

  test('loses the links that name it when it is deleted', async () => {
    await played();
    await page.evaluate((file) => studio.writeDocument('scenarios/worg-vs-scout.yaml', `${studio.state.project!.text(file)}links:\n  - { rel: wields, from: worg-2, to: worg-2/nothing }\n`), worg);
    await page.locator('[data-entity="worg-2"]').click();
    await page.getByRole('button', { name: 'Delete this entity' }).click();
    await expect.poll(() => text(worg)).not.toContain('worg-2');
  });
});

describe('on a map with levels', () => {
  const gate = 'studio/variants/dnd-5e-2024/gate/files/scenarios/gatehouse.yaml';

  test('a creature dragged from the yard to the ledge takes the ledge’s level, which can also be typed', async () => {
    await entities('@gatehouse');
    await settle();
    answer('gate');
    // The scout starts in the yard at level 2; the goblins stand on the ledge at level 3.
    await drag([1, 2], [13, 3]);
    await page.waitForFunction((file) => studio.state.project!.has(file), gate);
    expect(await text(gate)).toMatch(/id: scout,.*pos: \[13, 3, 3\]/);
    await played();
    await page.locator('[data-entity="scout"]').click();
    const level = page.getByRole('spinbutton', { name: 'scout pos level' });
    await level.fill('4');
    await level.press('Enter');
    await expect.poll(() => text(gate)).toMatch(/id: scout,.*pos: \[13, 3, 4\]/);
    await page.screenshot({ path: `${shots}placing-ledge.png` });
  });

  test('the map tab says why it can’t edit the map, and opens the file', async () => {
    await page.locator('.tabs button', { hasText: 'Map' }).click();
    expect(await page.locator('[data-testid="map-readonly"]').innerText()).toContain('a map with levels');
    await page.getByRole('button', { name: 'Edit the map as text' }).click();
    await expect.poll(() => page.locator('[data-testid="editing"]').innerText()).toContain('maps/gatehouse.yaml');
    expect(errors).toEqual([]);
  });
});

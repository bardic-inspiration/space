// Where a creature may be put, and what a look notes, in the built site.

import { expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;

const { page, errors, answer, select, cell, settle } = await openSite();

const text = (path: string) => page.evaluate((file) => studio.state.project!.text(file)!, path);
const entities = async (variant: string) => {
  await select('dnd-5e-2024', variant);
  await page.evaluate(() => studio.set({ mode: 'build' }));
  await page.locator('.tabs button', { hasText: 'Entities' }).click();
  await settle();
};
const played = () => page.waitForFunction(() => !studio.state.running && studio.state.match?.hash === studio.state.hash && studio.state.hash !== null && studio.state.issues.length === 0);
const drag = async (from: [number, number], to: [number, number]) => {
  const [a, b] = [await cell(...from), await cell(...to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
};

test('a large creature dragged by each of its cells to each edge stays on the map, and the variant plays', async () => {
  await entities('@worg-vs-scout');
  answer('edges');
  const file = 'studio/variants/dnd-5e-2024/edges/files/scenarios/worg-vs-scout.yaml';
  const map = await page.evaluate(() => ({ width: studio.state.compiled!.scenario.map!.width, height: studio.state.compiled!.scenario.map!.height }));
  const stood = async () => {
    const held = await page.evaluate((path) => studio.state.project!.text(path) ?? studio.document('scenarios/worg-vs-scout.yaml').text!, file);
    return held.match(/id: worg,.*pos: \[ ?(-?\d+), (-?\d+)/)!.slice(1).map(Number) as [number, number];
  };
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    for (const to of [[0, 5], [map.width - 1, 5], [6, 0], [6, map.height - 1]] as [number, number][]) {
      const [x, y] = await stood();
      await drag([x + dx, y + dy], to);
      const after = await stood();
      expect(after[0] >= 0 && after[1] >= 0 && after[0] + 2 <= map.width && after[1] + 2 <= map.height, `grabbed (${dx}, ${dy}), dropped on (${to}): at (${after})`).toBe(true);
      await played();
    }
  }
  expect(await page.evaluate(() => studio.state.error)).toBeNull();
});

test('a solid cell typed is refused with the reason, and a creature typed above the level is shown', async () => {
  await entities('@ravine-bridge');
  await page.locator('details.content summary').click();
  await page.getByRole('textbox', { name: 'Find content' }).fill('worg');
  await page.locator('[data-kind="creature"] [data-entry="worg"]').click();
  await page.getByRole('combobox', { name: 'Place seat' }).selectOption({ index: 1 });
  await page.getByRole('combobox', { name: 'Place side' }).fill('monsters');
  await page.evaluate(() => studio.set({ level: 2 }));
  const type = async (x: number, y: number, level: number) => {
    for (const [part, value] of [['x', x], ['y', y], ['level', level]] as const) await page.getByRole('spinbutton', { name: `Place pos ${part}` }).fill(String(value));
    await page.getByRole('button', { name: 'Add it' }).click();
  };
  await type(13, 7, 4);
  await expect.poll(() => page.locator('[data-testid="placing"] [role="alert"]').innerText()).toContain('solid');
  expect(await page.evaluate(() => studio.state.variant)).toBe('@ravine-bridge');
  answer('typed');
  await type(5, 4, 3);
  await page.waitForFunction(() => studio.state.variant === 'typed');
  await expect.poll(() => page.evaluate(() => [studio.state.level, studio.state.selection?.entity])).toEqual([null, 'worg']);
  await played();

  // The same for a cell typed on an entity that is there.
  await page.evaluate(() => studio.set({ level: null }));
  const before = await text('studio/variants/dnd-5e-2024/typed/files/scenarios/ravine-bridge.yaml');
  // It stands on the bridge, so two levels down is inside it.
  await page.getByRole('spinbutton', { name: 'worg pos level' }).fill('1');
  await page.getByRole('spinbutton', { name: 'worg pos level' }).press('Enter');
  await expect.poll(() => page.evaluate(() => studio.state.error)).toContain('solid');
  expect(await text('studio/variants/dnd-5e-2024/typed/files/scenarios/ravine-bridge.yaml')).toBe(before);
});

test('a large creature put half into rock is refused, with no id typed or its seat not yet chosen', async () => {
  await entities('@ravine-bridge');
  const listed = () => page.locator('[data-testid="entity-list"] li').count();
  const before = await listed();
  answer('halfrock');
  // (8, 0, 0) is open, and two of the four cells a large creature covers from there are the bank.
  await page.getByRole('combobox', { name: 'Kind' }).selectOption('creature');
  await page.locator('[aria-label="pos"]').fill('8,0,0');
  await page.locator('[aria-label="size"]').selectOption('large');
  for (const id of ['big', '']) {
    await page.evaluate(() => studio.set({ error: null }));
    await page.getByRole('textbox', { name: 'Entity id' }).fill(id);
    await page.getByRole('button', { name: 'Add the creature' }).click();
    await expect.poll(() => page.evaluate(() => studio.state.error), { message: `with the id “${id}”` }).toContain('partly solid');
  }
  // From the content, with no seat chosen yet and no side filled in. The list is left open or shut by what ran before.
  if (!(await page.locator('details.content').getAttribute('open') !== null)) await page.locator('details.content summary').click();
  await page.getByRole('textbox', { name: 'Find content' }).fill('worg');
  await page.locator('[data-kind="creature"] [data-entry="worg"]').click();
  for (const [part, value] of [['x', 8], ['y', 0], ['level', 0]] as const) await page.getByRole('spinbutton', { name: `Place pos ${part}` }).fill(String(value));
  await page.getByRole('button', { name: 'Add it' }).click();
  await expect.poll(() => page.locator('[data-testid="placing"] [role="alert"]').innerText()).toContain('partly solid');
  expect(await listed()).toBe(before);
  expect(await page.evaluate(() => studio.state.variant)).toBe('@ravine-bridge');
});

test('with a content file in error, a creature is still added both ways, unmeasured, and the page doesn’t throw', async () => {
  await entities('@ravine-bridge');
  const file = 'content/armor.yaml';
  const sound = await page.evaluate((rel) => studio.document(rel).text!, file);
  const write = (written: string) => page.evaluate(([rel, text]) => { studio.writeDocument(rel, text); }, [file, written]);
  const listed = () => page.locator('[data-testid="entity-list"] li').count();
  const before = await listed();
  answer('broken');
  await write(`${sound}zzz: 1\n`);
  await page.waitForFunction(() => studio.state.variant === 'broken' && studio.state.issues.length > 0);
  await page.evaluate(() => studio.set({ error: null, notice: null }));
  await page.getByRole('combobox', { name: 'Kind' }).selectOption('creature');
  await page.locator('[aria-label="pos"]').fill('5,4,3');
  await page.getByRole('textbox', { name: 'Entity id' }).fill('typed-in');
  await page.getByRole('button', { name: 'Add the creature' }).click();
  await expect.poll(listed).toBe(before + 1);
  expect(await page.evaluate(() => [studio.state.error, studio.state.notice])).toEqual([null, expect.stringContaining('size can’t be worked out')]);
  if (!(await page.locator('details.content').getAttribute('open') !== null)) await page.locator('details.content summary').click();
  await page.getByRole('textbox', { name: 'Find content' }).fill('worg');
  await page.locator('[data-kind="creature"] [data-entry="worg"]').click();
  await page.getByRole('combobox', { name: 'Place seat' }).selectOption({ index: 1 });
  await page.getByRole('combobox', { name: 'Place side' }).fill('monsters');
  for (const [part, value] of [['x', 3], ['y', 4], ['level', 3]] as const) await page.getByRole('spinbutton', { name: `Place pos ${part}` }).fill(String(value));
  await page.getByRole('button', { name: 'Add it' }).click();
  await expect.poll(listed).toBe(before + 2);
  expect(errors).toEqual([]);
});

test.each([
  ['international-draughts', '@standard', 'piece'],
  ['pathfinder-2e-slice', '@roadside', 'creature'],
])('%s %s: a %s added with only its cell is checked on that cell and gets no size warning', async (ruleset, variant, kind) => {
  // A variant of its own from the start: making one as the entity is added would take the notice away with it.
  await page.evaluate(async ([r, v, id]) => {
    const project = studio.state.project!;
    project.createVariant(r, id, project.variant(r, v)!);
    await studio.select(r, id);
  }, [ruleset, variant, `one-cell-${kind}`]);
  await page.evaluate(() => studio.set({ mode: 'build', error: null, notice: null }));
  await page.locator('.tabs button', { hasText: 'Entities' }).click();
  await settle();
  const listed = () => page.locator('[data-testid="entity-list"] li').count();
  const before = await listed();
  // A cell on the map that is not solid and that nothing stands on.
  const at = await page.evaluate(() => {
    const { compiled } = studio.state;
    const map = compiled!.scenario.map!;
    const taken = new Set(compiled!.scenario.setup.flatMap((event) => (event.t === 'create' ? [JSON.stringify(Object.values(event.fields.pos ?? {}).slice(0, 2))] : [])));
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!taken.has(JSON.stringify([x, y])) && !map.blocksMove.some((cell) => cell.x === x && cell.y === y && (cell.z ?? 0) === 0)) return map.levels === undefined ? [x, y] : [x, y, 0];
      }
    }
    throw new Error('no cell is free');
  });
  await page.getByRole('combobox', { name: 'Kind' }).selectOption(kind);
  await page.locator('[aria-label="pos"]').fill(at.join(','));
  await page.getByRole('button', { name: `Add the ${kind}` }).click();
  await expect.poll(listed).toBe(before + 1);
  expect(await page.evaluate(() => [studio.state.error, studio.state.notice])).toEqual([null, null]);
  const written = await page.evaluate(() => studio.document(`scenarios/${studio.state.resolved!.variant.scenario}.yaml`).text!);
  expect(written.replace(/\s/g, '')).toContain(`-{kind:${kind},fields:{pos:[${at.join(',')}]}}`);
  expect(errors).toEqual([]);
});

test('INV-1: choosing an entry from content keeps the match, the variant hash and the cursor', async () => {
  await select('dnd-5e-2024', '@worg-vs-scout');
  await played();
  await page.evaluate(() => studio.setCursor(studio.state.match!.log.length - 3));
  await page.evaluate(() => studio.set({ mode: 'build', error: null, notice: null }));
  await page.locator('.tabs button', { hasText: 'Entities' }).click();
  await settle();
  const held = () => page.evaluate(() => {
    const { variant, hash, match, cursor, project } = studio.state;
    const files = [...(project!.files as unknown as { files: Map<string, string> }).files].map(([path, text]) => `${path}:${text.length}`);
    return JSON.stringify([variant, hash, match!.hash, match!.record.logHash, JSON.stringify(match!.record).length, cursor, project!.revision, files]);
  });
  const before = await held();
  expect(JSON.parse(before)[5]).toBeGreaterThan(10);
  if (!(await page.locator('details.content').getAttribute('open') !== null)) await page.locator('details.content summary').click();
  const find = page.getByRole('textbox', { name: 'Find content' });
  // A Large creature, then a Medium one: what would be measured differs, and nothing is until it is put down.
  for (const entry of ['worg', 'priest-acolyte']) {
    await find.fill(entry);
    await page.locator(`[data-kind="creature"] [data-entry="${entry}"]`).click();
    await expect.poll(() => page.locator('[data-testid="placing"]').count()).toBe(1);
    expect(await held()).toBe(before);
  }
  expect(await page.evaluate(() => [studio.state.error, studio.state.notice])).toEqual([null, null]);
  expect(errors).toEqual([]);
});

test('an expression that can’t be worked out is noted, and is not an error', async () => {
  await select('dnd-5e-2024', '@worg-vs-scout');
  await page.evaluate(() => {
    const path = studio.presentationPath();
    studio.writeFile(path, studio.state.project!.text(path)!.replace(/(\n {2}creature:\n(?: {4}.*\n)*? {4}at: )"self\.pos"/, '$1"[self.pos][1]"'));
  });
  const note = page.locator('[data-testid="look-note"]');
  await expect.poll(() => note.count()).toBe(1);
  expect(await note.innerText()).toContain('instruments.creature.at');
  expect(await page.locator('.issue-head').count()).toBe(0);
  await played();
  expect(errors).toEqual([]);
});

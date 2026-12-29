// What agents are told, and the fields worth reading, as a tester sees them
// (`docs/inspecting.md`).

import { describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;

const site = await openSite();
const { page, errors } = site;

const toggle = page.locator('.log button.told-rows');
const toldRows = page.locator('.log-row.t-observe, .log-row.t-withdraw, .log-row.t-memory');
const held = () => page.evaluate(() => [studio.state.hash, studio.state.match!.record.logHash, studio.state.cursor]);
const inspector = page.locator('.inspector');

describe('the log', () => {
  test('leaves out what agents are told until asked, and keeps the cursor', async () => {
    await site.select('dnd-5e-2024', '@sunken-crypt');
    // A cursor on a row the log leaves out: just after what an agent is told.
    const { cursor, before } = await page.evaluate(() => {
      const log = studio.watched!.log;
      const told = (seq: number) => ['observe', 'withdraw', 'memory'].includes(log[seq].t);
      const seq = log.findIndex((entry, index) => index > 300 && told(index) && entry.cause !== undefined);
      let shown = seq;
      while (told(shown)) shown -= 1;
      studio.set({ panel: 'log' });
      studio.setCursor(seq + 1, false, false);
      return { cursor: seq + 1, before: shown };
    });
    await expect.poll(() => page.locator('.log-row.at').getAttribute('data-seq')).toBe(String(before));
    expect(await toggle.getAttribute('aria-pressed')).toBe('false');
    expect(await toldRows.count()).toBe(0);
    await toggle.click();
    await expect.poll(() => page.locator('.log-row.at').getAttribute('data-seq')).toBe(String(cursor - 1));
    expect(await toldRows.count()).toBeGreaterThan(0);
    expect(await toldRows.first().innerText()).toMatch(/is told|no longer holds|forgets/);
    expect((await held())[2]).toBe(cursor);
    await page.screenshot({ path: `${shots}told-log.png` });
  });

  test('INV-1: showing and hiding the rows changes neither the match, the variant hash nor the replay position', async () => {
    const was = await held();
    await toggle.click();
    await expect.poll(() => toldRows.count()).toBe(0);
    await toggle.click();
    await expect.poll(() => toldRows.count()).toBeGreaterThan(0);
    await toggle.click();
    expect(await held()).toEqual(was);
  });
});

describe('a D&D creature in the inspector', () => {
  const entity = inspector.locator('.entity');
  const rows = entity.locator(':scope > table.fields tr');
  let total = 0;

  test('opens with the fields away from their default and those just changed', async () => {
    const found = await page.evaluate(() => {
      const watched = studio.watched!;
      const hit = watched.log.find((entry) => entry.t === 'set' && entry.field === 'hp' && entry.seq > 300)! as { seq: number; id: string };
      studio.setCursor(hit.seq + 1, false, false);
      studio.selectEntity(hit.id);
      return { fields: Object.keys(watched.cache.at(hit.seq + 1).entities[hit.id].fields).length };
    });
    total = found.fields;
    expect(total).toBeGreaterThan(400);
    await expect.poll(() => rows.count()).toBeGreaterThan(3);
    expect(await rows.count()).toBeLessThan(100);
    expect(await entity.locator(':scope > table.fields tr.changed th').allInnerTexts()).toEqual(['hp']);
    // Derived values aren't worked out, or drawn, until opened.
    expect(await entity.locator('.derived table').count()).toBe(0);
    await page.screenshot({ path: `${shots}told-inspector.png` });
  });

  test('INV-1: the filter finds any field and the switch lists every one, and neither changes the match, the variant hash nor the replay position', async () => {
    const before = await held();
    const absent = await page.evaluate(() => {
      const watched = studio.watched!;
      const id = studio.state.selection!.entity!;
      const kind = watched.compiled.registry.kinds.get(watched.cache.at(studio.state.cursor).entities[id].kind)!;
      const fields = watched.cache.at(studio.state.cursor).entities[id].fields;
      return [...kind.fields.values()].find((field) => field.default !== undefined && JSON.stringify(field.default) === JSON.stringify(fields[field.name]))!.name;
    });
    const listed = await rows.locator('th').allInnerTexts();
    expect(listed).not.toContain(absent);
    const filter = entity.getByRole('searchbox', { name: 'Filter fields' });
    await filter.fill(absent);
    await expect.poll(() => rows.locator('th').allInnerTexts()).toContain(absent);
    await filter.fill('no such field');
    await expect.poll(() => entity.innerText()).toContain('No field matches');
    await filter.press('Escape');
    await entity.getByRole('checkbox', { name: 'All fields' }).check();
    await expect.poll(() => rows.count()).toBe(total);
    await entity.getByRole('checkbox', { name: 'All fields' }).uncheck();
    expect(await held()).toEqual(before);
  });

  test('INV-1: opening the derived values works them out and changes neither the match, the variant hash nor the replay position', async () => {
    const before = await held();
    await entity.locator('.derived > summary').click();
    await expect.poll(() => entity.locator('.derived tr').count()).toBeGreaterThan(300);
    await entity.locator('.derived > summary').click();
    expect(await held()).toEqual(before);
  });

  test('INV-1: lists what the agent holds and recalls, by type and key, and opening a report changes neither the match nor the replay position', async () => {
    const expected = await page.evaluate(() => {
      const watched = studio.watched!;
      const experience = watched.cache.at(studio.state.cursor).experience[studio.state.selection!.entity!];
      const label = (type: string, key: string) => (key === type ? type : `${type} ${key}`);
      return Object.entries(experience).flatMap(([type, keys]) => Object.entries(keys).filter(([, entry]) => entry.current).map(([key]) => label(type, key))).sort();
    });
    expect(expected.length).toBeGreaterThan(0);
    const holds = entity.locator('[data-told="Holds"]');
    expect((await holds.locator('summary').allInnerTexts()).sort()).toEqual(expected);
    expect(await entity.locator('[data-told="Recalls"] summary').count()).toBeGreaterThan(0);
    const before = await held();
    await holds.locator('summary').first().click();
    await expect.poll(() => holds.locator('details[open] tr').count()).toBeGreaterThan(0);
    expect(await held()).toEqual(before);
    await holds.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}told-holds.png` });
  });

});

test('a field that holds cards shows them as cards', async () => {
  await site.select('holdem', '@four-handed');
  const { id, cards } = await page.evaluate(() => {
    const watched = studio.watched!;
    const dealt = watched.log.find((entry) => entry.t === 'set' && entry.field === 'hole' && (entry.value as number[]).length > 0)! as { seq: number; id: string; value: number[] };
    studio.setCursor(dealt.seq + 1, false, false);
    studio.selectEntity(dealt.id);
    return { id: dealt.id, cards: dealt.value.length };
  });
  await expect.poll(() => inspector.locator('h3', { hasText: id }).count()).toBe(1);
  const row = inspector.locator('.entity > table.fields tr', { has: page.locator('th', { hasText: /^hole$/ }) });
  expect(await row.locator('.i-cards > *').count()).toBe(cards);
});

test('draws no error', () => expect(errors).toEqual([]));

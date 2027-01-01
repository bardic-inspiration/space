// Two matches side by side, in the built site (`docs/studio.md`): opened from
// Run and from a batch's row, focused by a click, stepped together and apart.

import { beforeAll, expect, test } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots, type Site } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;

let site: Site;
beforeAll(async () => { site = await openSite(); });

const board = (name: string) => site.page.locator(`[data-board="${name}"]`);
const caption = (name: string) => board(name).locator('.board-caption');
const bar = (name: string) => site.page.getByRole('group', { name: 'Two matches' }).getByRole('button', { name, exact: true });
const cursors = () => site.page.evaluate(() => ({ focus: studio.state.focus, cursor: studio.state.cursor, other: studio.state.otherCursor }));
const kept = () => site.page.evaluate(() => {
  const { match, hash, focus, cursor, otherCursor } = studio.state;
  return { record: JSON.stringify(match!.record), variant: match!.hash, inHand: hash, cursor: focus === 'beside' ? otherCursor : cursor };
});

test('INV-1: Run’s Beside puts a second seed beside the first; a click focuses a board, the keys step the focused one, and the first match’s record, hash and cursor stay', async () => {
  const { page } = site;
  const first = await site.select('checkers', '@standard');
  await page.evaluate(() => {
    studio.set({ mode: 'run', panel: null });
    studio.setCursor(studio.state.match!.decisions[6], false, false);
  });
  const before = await kept();
  await page.locator('.match-menu summary').click();
  const ask = page.getByRole('button', { name: 'Beside', exact: true });
  expect(await ask.isDisabled()).toBe(true);
  await page.getByLabel('Seed of the second match').fill('2');
  expect(await page.getByLabel('Variant of the second match').inputValue()).toBe('@standard');
  await ask.click();
  await page.waitForFunction(() => studio.state.beside !== null && !studio.state.running);
  await page.waitForSelector('[data-board="partner"] canvas');
  expect(await kept()).toEqual(before);
  const second = await page.evaluate(() => studio.state.beside!.record.logHash);
  expect(second).not.toBe(first);
  // Each caption names its variant, seed and log hash, and who is to decide on its own log.
  expect(await caption('main').innerText()).toMatch(new RegExp(`^1 · .+ · seed 1 · ${first}\\s+To decide: `));
  expect(await caption('partner').innerText()).toMatch(new RegExp(`^2 · .+ · seed 2 · ${second}\\s+To decide: `));
  expect(await site.inked('main')).toBeGreaterThan(20);
  expect(await site.inked('partner')).toBeGreaterThan(20);
  expect([await board('main').getAttribute('data-focused'), await board('partner').getAttribute('data-focused')]).toEqual(['true', 'false']);

  // Together: a step of the focused match brings the other to the decision of the same number.
  await page.keyboard.press('Shift+ArrowRight');
  expect(await page.evaluate(() => [studio.state.cursor, studio.state.otherCursor])).toEqual(await page.evaluate(() => [studio.state.match!.decisions[7], studio.state.beside!.decisions[7]]));
  expect(await page.getByTestId('other-cursor').innerText()).toBe(await page.evaluate(() => `Match 2 at event ${studio.state.otherCursor} / ${studio.state.beside!.log.length}`));

  // Apart: a click on the other board focuses it and moves neither, and the keys step it alone.
  await bar('Together').click();
  expect(await bar('Together').getAttribute('aria-pressed')).toBe('false');
  const stood = await cursors();
  await board('partner').click({ position: { x: 30, y: 200 } });
  expect(await cursors()).toEqual({ focus: 'beside', cursor: stood.other, other: stood.cursor });
  expect([await board('main').getAttribute('data-focused'), await board('partner').getAttribute('data-focused')]).toEqual(['false', 'true']);
  expect([await bar('Match 1').getAttribute('aria-pressed'), await bar('Match 2').getAttribute('aria-pressed')]).toEqual(['false', 'true']);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect(await cursors()).toEqual({ focus: 'beside', cursor: stood.other + 2, other: stood.cursor });
  expect(await kept()).toEqual({ ...before, cursor: stood.cursor });
  // The timeline draws the focused log, and marks where the other stands on it.
  const timeline = page.getByRole('slider', { name: 'Timeline' });
  expect(await timeline.getAttribute('aria-valuemax')).toBe(String(await page.evaluate(() => studio.state.beside!.log.length)));
  expect(await timeline.getAttribute('data-other')).toBe(String(await page.evaluate(() => studio.otherMark())));
  expect(await page.getByTestId('other-cursor').innerText()).toContain(`Match 1 at event ${stood.cursor} /`);
  await page.screenshot({ path: `${shots}compare-apart.png` });

  // First difference puts both where the two seeds part, and says where.
  await bar('First difference').click();
  const at = await page.evaluate(() => studio.state.cursor);
  expect(await cursors()).toEqual({ focus: 'beside', cursor: at, other: at });
  expect(await page.evaluate((seq) => JSON.stringify(studio.state.match!.log[seq]) !== JSON.stringify(studio.state.beside!.log[seq])
    && JSON.stringify(studio.state.match!.log.slice(1, seq)) === JSON.stringify(studio.state.beside!.log.slice(1, seq)), at)).toBe(true);
  expect(await page.locator('.notice').innerText()).toContain(`The two logs first differ at entry ${at}.`);

  // Closing it leaves the first match, at its own cursor.
  await bar('Match 1').click();
  await page.evaluate((to) => studio.setCursor(to, false, false), before.cursor);
  await bar('Match 2').click();
  await bar('Close match 2').click();
  expect(await board('partner').count()).toBe(0);
  expect(await page.evaluate(() => [studio.state.beside, studio.state.focus])).toEqual([null, 'match']);
  expect(await kept()).toEqual(before);
  expect(await caption('main').innerText()).toMatch(/^To decide: /);
  expect(site.errors).toEqual([]);
});

test('a batch row’s Beside opens it beside the watched match, and a fork takes the second match’s place', async () => {
  const { page } = site;
  const first = await site.select('checkers', '@standard');
  const path = await page.evaluate(async () => {
    const batch = (await studio.runBatch({ from: 1, to: 3 }))!;
    studio.set({ mode: 'analyze', selectedBatches: [batch.path] });
    return batch.path;
  });
  const row = page.locator('[data-testid="batch-table"] tbody tr').nth(2);
  await row.getByRole('button', { name: 'Beside' }).click();
  await page.waitForFunction(() => studio.state.beside !== null && !studio.state.running);
  expect(await page.evaluate(() => [studio.state.mode, studio.state.match!.record.logHash, studio.state.beside!.seed, studio.state.focus])).toEqual(['run', first, '3', 'match']);
  expect(await page.evaluate((held) => (studio.state.batches.find((batch) => batch.path === held)!.records[2] as { logHash?: string }).logHash === studio.state.beside!.record.logHash, path)).toBe(true);
  await page.waitForSelector('[data-board="partner"] canvas');
  expect(await caption('partner').innerText()).toMatch(/^2 · .+ · seed 3 · /);
  // A fork and a second match are not open together.
  await page.evaluate(async () => { await studio.runFork({}, studio.state.match!.decisions[5]); });
  expect(await page.evaluate(() => [studio.state.beside, studio.state.branch !== null, studio.state.focus])).toEqual([null, true, 'branch']);
  expect(await page.locator('.notice').innerText()).toContain('The second match was closed: a fork takes its place beside the first.');
  expect(await caption('partner').innerText()).toMatch(/^(Fork|Parent)\s/);
  expect(await page.getByRole('group', { name: 'Two matches' }).count()).toBe(0);
  expect(site.errors).toEqual([]);
});

test('INV-1: Beside from a fork stepped past its fork point, and Close the fork, leave the first match’s board on the entry it showed', async () => {
  const { page } = site;
  await site.select('checkers', '@standard');
  const stepped = () => page.evaluate(async () => {
    studio.set({ mode: 'run', panel: null, notice: null, error: null });
    const match = studio.state.match!;
    await studio.runFork({ bind: { red: 'random', black: 'random' } }, match.decisions[5]);
    for (let i = 0; i < 14; i++) studio.stepDecision(1);
    return { focus: studio.state.focus, fork: studio.state.cursor, parent: studio.partnerCursor(), record: JSON.stringify(match.record), variant: match.hash };
  });
  const first = () => page.evaluate(() => ({ focus: studio.state.focus, parent: studio.state.cursor, record: JSON.stringify(studio.state.match!.record), variant: studio.state.match!.hash, branch: studio.state.branch }));

  let before = await stepped();
  expect(before.focus).toBe('branch');
  expect(before.parent).not.toBe(before.fork);
  // The parent's board says which entry it shows, and the first match's board says the same after.
  expect(await caption('partner').innerText()).toMatch(/^Parent\s/);
  await page.evaluate(async () => { await studio.openBeside(2); });
  expect(await first()).toEqual({ focus: 'match', parent: before.parent, record: before.record, variant: before.variant, branch: null });
  await page.evaluate(() => studio.closeBeside());

  before = await stepped();
  await page.evaluate(() => studio.set({ panel: 'log' }));
  await page.getByRole('button', { name: 'Close the fork' }).click();
  await page.evaluate(() => studio.set({ panel: null }));
  expect(await first()).toEqual({ focus: 'match', parent: before.parent, record: before.record, variant: before.variant, branch: null });
  expect(site.errors).toEqual([]);
}, 120000);

// What real play looks like in two boards: a crowded D&D fight, a map whose terrain changes in play, and a card table.
const SUBJECTS: [name: string, ruleset: string, variant: string, at: 'last-terrain' | 'middle'][] = [
  ['dense', 'dnd-5e-2024', '@sunken-crypt', 'middle'],
  ['terrain', 'dnd-5e-2024', '@ravine-bridge', 'last-terrain'],
  ['cards', 'holdem', '@four-handed', 'middle'],
];

test.each(['log', 'inspect'] as const)('at 390 px with the %s panel open, two matches keep boards a tester can read', async (panel) => {
  const { page } = site;
  await site.select('dnd-5e-2024', '@sunken-crypt');
  await page.evaluate(async () => {
    studio.set({ mode: 'run', panel: null, notice: null, together: true });
    await studio.openBeside(2);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((open) => studio.set({ panel: open }), panel);
  // **First difference** always says where it went, as a batch row's **Beside** says what it opened: the boards are measured under that notice.
  await page.evaluate(() => { studio.firstDifference(); });
  expect(await page.locator('.notice').innerText()).toContain('The two logs first differ at entry');
  await page.evaluate(() => boards.forEach((held) => held.fit()));
  await site.settle();
  // One board alone has 169 px under an open panel; each of two is held to nearly that.
  const boxOf = (which: string, inner = '') => page.evaluate((selector) => {
    const { left, right, top, bottom, width, height } = document.querySelector(selector)!.getBoundingClientRect();
    return { left, right, top, bottom, width, height };
  }, `[data-board="${which}"]${inner}`);
  for (const held of ['main', 'partner']) {
    const box = await boxOf(held);
    expect(box.height, held).toBeGreaterThanOrEqual(160);
    expect(box.width, held).toBeGreaterThanOrEqual(160);
    // The caption lies inside its board, and the map below it.
    const [text, host] = [await boxOf(held, ' .board-caption'), await boxOf(held, ' .board-host')];
    expect(text.left >= box.left && text.right <= box.right && text.top >= box.top && text.width > 0, held).toBe(true);
    expect(host.top, held).toBeGreaterThanOrEqual(text.bottom - 1);
    expect(host.height, held).toBeGreaterThanOrEqual(120);
    expect(await site.inked(held)).toBeGreaterThan(20);
  }
  // The panel keeps room to read, and its close button lies on it.
  const aside = await page.evaluate(() => document.querySelector('aside:not([hidden])')!.getBoundingClientRect().toJSON() as { top: number; height: number });
  expect(aside.height).toBeGreaterThanOrEqual(240);
  const close = await page.evaluate(() => document.querySelector('.close-panel')!.getBoundingClientRect().top);
  expect(close).toBeGreaterThan(aside.top);
  await page.screenshot({ path: `${shots}compare-panel-${panel}-390.png` });
  await page.evaluate(() => { studio.set({ panel: null }); studio.closeBeside(); });
  await page.setViewportSize({ width: 1500, height: 900 });
  expect(site.errors).toEqual([]);
}, 120000);

// The longest the Studio says with two boards up: a batch row opened beside from a fork, a row that no longer plays as recorded, and an error of that length.
const LONG: [what: string, set: { notice?: string; error?: string }][] = [
  ['the notice of a batch row opened beside from a fork', { notice: 'The fork was closed: a second match takes its place beside the first. Seed 2 regenerated to its record\'s logHash, cfa93185a1b2c3d4.' }],
  ['a longer notice', { notice: 'Seed 2 no longer plays as its record says (cfa93185a1b2c3d4 then, 0f1e2d3c4b5a6978 now): the core commit has changed since. The fork was closed: a second match takes its place.' }],
  ['an error as long', { error: 'Seed 2 of this run cannot be opened beside: its variant no longer resolves to the hash it was played on, 7c1b204daa1662b4, so the record is not its match.' }],
  ['a notice and an error together', { notice: 'The fork was closed: a second match takes its place beside the first. Seed 2 regenerated to its record\'s logHash, cfa93185a1b2c3d4.', error: 'Seed 2 of this run cannot be opened beside: its variant no longer resolves to the hash it was played on, 7c1b204daa1662b4, so the record is not its match.' }],
];

test.each(LONG)('at 390 px with a panel open and two matches, %s is held to two lines with Dismiss in sight, and the boards keep their floor', async (_what, said) => {
  const { page } = site;
  await site.select('dnd-5e-2024', '@sunken-crypt');
  await page.evaluate(async () => {
    studio.set({ mode: 'run', panel: null, notice: null, error: null, together: true });
    await studio.openBeside(2);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((set) => { studio.set({ panel: 'inspect', notice: null, error: null, ...set }); }, said);
  await page.evaluate(() => boards.forEach((held) => held.fit()));
  await site.settle();
  const measured = () => page.evaluate(() => {
    const strip = document.querySelector('.issues')!;
    const box = (element: Element) => { const { top, bottom, left, right, height } = element.getBoundingClientRect(); return { top, bottom, left, right, height }; };
    return {
      strip: box(strip), shown: strip.clientHeight, whole: strip.scrollHeight,
      line: parseFloat(getComputedStyle(strip).lineHeight),
      dismiss: [...strip.querySelectorAll('button')].map(box),
      boards: ['main', 'partner'].map((held) => [box(document.querySelector(`[data-board="${held}"]`)!).height, box(document.querySelector(`[data-board="${held}"] .board-host`)!).height]),
    };
  });
  const inSight = (held: Awaited<ReturnType<typeof measured>>, button = held.dismiss[0]) => button.top >= held.strip.top && button.bottom <= held.strip.bottom && button.left >= held.strip.left && button.right <= held.strip.right;
  const first = await measured();
  // More is written than shows: two whole lines of it do, and the rest is scrolled to.
  expect(first.whole).toBeGreaterThan(first.shown);
  expect(first.shown).toBeGreaterThanOrEqual(2 * first.line);
  expect(first.shown).toBeLessThan(3 * first.line);
  expect(inSight(first)).toBe(true);
  // As large a target as it is with one board.
  expect(first.dismiss[0].height).toBeGreaterThanOrEqual(28);
  for (const [board, map] of first.boards) {
    expect(board).toBeGreaterThanOrEqual(160);
    expect(map).toBeGreaterThanOrEqual(120);
  }
  await page.screenshot({ path: `${shots}compare-long-${Object.keys(said).join('-')}-${first.whole}-390.png` });
  // Scrolled to its end, the strip still shows a Dismiss: the last one's.
  await page.evaluate(() => { const strip = document.querySelector('.issues')!; strip.scrollTop = strip.scrollHeight; });
  const last = await measured();
  expect(inSight(last, last.dismiss.at(-1))).toBe(true);
  await page.evaluate(() => { document.querySelector('.issues')!.scrollTop = 0; });
  // And it is the button a tester reaches: a click there dismisses.
  for (const _ of first.dismiss) await page.locator('.issues button', { hasText: 'Dismiss' }).first().click();
  expect(await page.evaluate(() => [studio.state.notice, studio.state.error])).toEqual([null, null]);
  await page.evaluate(() => { studio.set({ panel: null }); studio.closeBeside(); });
  await page.setViewportSize({ width: 1500, height: 900 });
  expect(site.errors).toEqual([]);
}, 120000);

test.each(SUBJECTS)('two seeds of a %s position show side by side at desktop width and at 390 px, in both themes, with each caption inside its board', async (name, ruleset, variant, at) => {
  const { page } = site;
  await site.select(ruleset, variant);
  await page.evaluate(async (where) => {
    studio.set({ mode: 'run', panel: null, notice: null, together: true });
    await studio.openBeside(2);
    const match = studio.state.match!;
    const changed = match.log.findLastIndex((entry) => entry.t === 'ground' && (entry as { layer?: string }).layer === 'terrain');
    studio.setCursor(where === 'last-terrain' && changed > 0 ? changed + 1 : match.decisions[Math.floor(match.decisions.length / 2)], false, false);
  }, at);
  expect(await page.evaluate(() => studio.state.beside !== null && studio.state.error === null)).toBe(true);
  if (at === 'last-terrain') {
    // The ground under the first match is no longer the map as written, and the board draws it as it stands.
    expect(await page.evaluate(() => {
      const { match, cursor } = studio.state;
      return match!.compiled.scenario.mapAt(match!.cache.at(cursor)) !== match!.compiled.scenario.map;
    })).toBe(true);
  }
  for (const [width, height] of [[1500, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((to) => studio.setTheme(to), theme);
      await page.evaluate(() => boards.forEach((held) => held.fit()));
      await site.settle();
      for (const held of ['main', 'partner']) {
        expect(await site.inked(held)).toBeGreaterThan(20);
        // The caption, with its variant, seed and log hash, lies inside its own board.
        const inside = await page.evaluate((which) => {
          const [box, text] = [document.querySelector(`[data-board="${which}"]`)!.getBoundingClientRect(), document.querySelector(`[data-board="${which}"] .board-caption`)!.getBoundingClientRect()];
          return text.left >= box.left && text.right <= box.right && text.top >= box.top && text.bottom <= box.bottom && text.width > 0;
        }, held);
        expect(inside).toBe(true);
        expect(await caption(held).innerText()).toMatch(/^[12] · .+ · seed [12] · [0-9a-f]{8}/);
      }
      // The two-match bar stays inside the page.
      expect(await page.evaluate(() => [...document.querySelectorAll('.beside-bar > *')].every((element) => element.getBoundingClientRect().right <= window.innerWidth + 1))).toBe(true);
      await page.screenshot({ path: `${shots}compare-${name}-${theme}-${width}.png` });
    }
  }
  // Under zoom, at the phone's width: the zoom buttons act on both boards.
  await page.evaluate(() => studio.setTheme('light'));
  for (let step = 0; step < 4; step += 1) await page.getByTitle('Zoom in').click();
  await site.settle();
  expect(await site.inked('main')).toBeGreaterThan(20);
  expect(await site.inked('partner')).toBeGreaterThan(20);
  await page.screenshot({ path: `${shots}compare-${name}-zoomed-390.png` });
  await page.evaluate(() => { studio.setTheme('light'); studio.closeBeside(); });
  await page.setViewportSize({ width: 1500, height: 900 });
  expect(site.errors).toEqual([]);
}, 240000);

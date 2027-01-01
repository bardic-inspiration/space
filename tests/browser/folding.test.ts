// Folding the log by selection, and an inspector that stays put while
// stepping (`docs/inspecting.md`).

import { describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;

const site = await openSite();
const { page, errors } = site;

const view = page.locator('.log-view');
const rowCount = async () => Number(await view.getAttribute('data-rows'));
const tool = (name: string) => page.locator('.log-tools').getByRole('button', { name, exact: true });
const picks = page.locator('.log-row .pick');
const selectedText = page.locator('[data-testid="log-selected"]');
const head = (id: string) => page.locator(`.inspector [data-section="${id}"] button[aria-expanded]`);
const held = () => page.evaluate(() => [studio.state.hash, studio.state.match!.record, studio.state.cursor]);
const files = () => page.evaluate(async () => {
  const held = studio.state.project!.files;
  const paths = await held.list(['kit', 'rulesets', 'studio']);
  return Promise.all(paths.map(async (path) => [path, await held.read(path)]));
});
/** How many rows the whole tree has, and how many it has at the top. */
const sizes = () => page.evaluate(() => {
  const count = (nodes: { children: unknown[] }[]): number => nodes.reduce((sum, node) => sum + 1 + count(node.children as { children: unknown[] }[]), 0);
  const tree = studio.watched!.tree;
  return { all: count(tree.roots), top: tree.roots.length };
});
/** The ids of the first top-level rows on show that have rows under them, past Setup. */
const someGroups = (many: number) => page.evaluate((wanted) => studio.watched!.tree.roots.filter((node) => node.kind !== 'setup' && node.children.length > 0).slice(3, 3 + wanted)
  .map((node) => ({ id: node.id, under: (function under(one: typeof node): number { return one.children.reduce((sum, child) => sum + 1 + under(child), 0); })(node) })), many);

/** A row of the log by its id, scrolled to: only the rows in view are drawn, a moment after the view scrolls. */
async function row(id: string) {
  const found = page.locator(`.log-row[data-row="${id}"]`);
  const drawn = (timeout: number) => found.waitFor({ state: 'attached', timeout }).then(() => true, () => false);
  await page.evaluate(() => { document.querySelector('.log-view')!.scrollTop = 0; });
  for (let step = 0; step < 400 && !await drawn(step === 0 ? 1000 : 250); step += 1) await page.evaluate(() => { document.querySelector('.log-view')!.scrollTop += 300; });
  return found;
}

async function standAt(seq: number): Promise<void> {
  await page.evaluate((at) => studio.setCursor(at), seq);
  await page.waitForFunction((at) => studio.state.decision?.seq === at && studio.state.decision.info, seq);
}

let base: Awaited<ReturnType<typeof files>>;

describe('a long replay’s log', () => {
  test('folds only the two groups selected, then every group and back, Setup and rows out of view included, and the cursor stays', async () => {
    await site.select('dnd-5e-2024', '@sunken-crypt');
    base = await files();
    // With what agents are told on show, every entry has a row.
    await page.evaluate(() => { studio.set({ panel: 'log', told: true }); studio.setCursor(475, false, false); });
    const cursor = 475;
    const { all, top } = await sizes();
    expect(all).toBeGreaterThan(2000);
    const setup = await page.evaluate(() => studio.watched!.tree.roots[0].children.length);
    await expect.poll(rowCount).toBe(all - setup);

    const [first, second] = await someGroups(2);
    for (const { id } of [first, second]) {
      const pick = (await row(id)).locator('.pick');
      await pick.click();
      expect(await pick.getAttribute('aria-checked')).toBe('true');
    }
    expect(await selectedText.innerText()).toBe('2 selected');
    expect(await page.evaluate(() => studio.state.cursor)).toBe(cursor);
    await page.screenshot({ path: `${shots}folding-selected-1500.png` });

    await tool('Fold').click();
    await expect.poll(rowCount).toBe(all - setup - first.under - second.under);
    expect(await page.evaluate(() => [...studio.foldsOf(studio.watched!).closed].sort())).toEqual([first.id, second.id].sort());
    await tool('Unfold').click();
    await expect.poll(rowCount).toBe(all - setup);

    await tool('Clear').click();
    expect(await selectedText.innerText()).toBe('every group');
    expect(await picks.evaluateAll((found) => found.filter((one) => one.getAttribute('aria-checked') === 'true').length)).toBe(0);
    await tool('Fold').click();
    await expect.poll(rowCount).toBe(top);
    await tool('Unfold').click();
    await expect.poll(rowCount).toBe(all);
    expect(await (await row('setup')).locator('.fold').getAttribute('aria-expanded')).toBe('true');
    expect(await page.evaluate(() => studio.state.cursor)).toBe(cursor);
  });

  test('marks the nearest row above a cursor that is folded away, and scrolls to it', async () => {
    const { seq, parent, top } = await page.evaluate(() => {
      const tree = studio.watched!.tree;
      const deep = tree.bySeq.findLast((node) => node?.parent?.kind === 'entry' && node.children.length === 0)!;
      let top = deep;
      while (top.parent) top = top.parent;
      studio.setCursor(deep.first + 1, false, false);
      return { seq: deep.first, parent: deep.parent!.id, top: top.id };
    });
    expect(top).not.toBe(parent);
    await expect.poll(() => page.locator('.log-row.at').getAttribute('data-seq')).toBe(String(seq));
    await page.evaluate((id) => studio.setFolds(studio.watched!, { ...studio.foldsOf(studio.watched!), selected: new Set([id]) }), parent);
    await tool('Fold').click();
    await expect.poll(() => page.locator('.log-row.at').getAttribute('data-row')).toBe(parent);
    await tool('Clear').click();
    await tool('Fold').click();
    await expect.poll(() => page.locator('.log-row.at').getAttribute('data-row')).toBe(top);
    const [marked, box] = [await page.locator('.log-row.at').boundingBox(), await view.boundingBox()];
    expect(marked!.y).toBeGreaterThanOrEqual(box!.y);
    expect(marked!.y + marked!.height).toBeLessThanOrEqual(box!.y + box!.height);
    expect(await page.evaluate(() => studio.state.cursor)).toBe(seq + 1);
    await tool('Unfold').click();
    await expect.poll(() => page.locator('.log-row.at').getAttribute('data-seq')).toBe(String(seq));
  });

  test('stays where the tester scrolled it when the panel changes height, and is at the cursor again when the panel reopens', async () => {
    const top = () => page.evaluate(() => document.querySelector('.log-view')!.scrollTop);
    const at = await top();
    expect(at).toBeGreaterThan(1000);
    await page.evaluate(() => { document.querySelector('.log-view')!.scrollTop = 0; });
    await site.settle();
    for (const height of [700, 880, 900]) {
      await page.setViewportSize({ width: 1500, height });
      await site.settle();
      await site.settle();
      expect(await top()).toBe(0);
    }
    await page.evaluate(() => studio.set({ panel: null }));
    await page.evaluate(() => studio.set({ panel: 'log' }));
    await expect.poll(top).toBe(at);
    await expect.poll(() => page.locator('.log-row.at').count()).toBe(1);
  });

  test('the match and a fork beside it keep their own selection and folds, through stepping and closing the panel, until another match opens, and no file changes', async () => {
    const [first, second, third] = await someGroups(3);
    await page.evaluate(([a, b]) => {
      const watched = studio.watched!;
      studio.setFolds(watched, { closed: new Set([a]), opened: new Set(), selected: new Set([a, b]) });
    }, [first.id, second.id]);
    const state = () => page.evaluate(() => {
      const folds = studio.foldsOf(studio.watched!);
      return { closed: [...folds.closed].sort(), setup: folds.opened.has('setup'), selected: [...folds.selected].sort() };
    });
    const parent = { closed: [first.id], setup: false, selected: [first.id, second.id].sort() };
    expect(await state()).toEqual(parent);

    await page.evaluate(() => studio.runFork({}, studio.state.match!.decisions[40]));
    await page.waitForFunction(() => studio.state.branch !== null && !studio.state.running && studio.state.focus === 'branch');
    expect(await state()).toEqual({ closed: [], setup: false, selected: [] });
    await (await row(third.id)).locator('.pick').click();
    await (await row('setup')).locator('.fold').click();
    const fork = { closed: [], setup: true, selected: [third.id] };
    expect(await state()).toEqual(fork);

    await page.getByRole('button', { name: 'Parent', exact: true }).click();
    expect(await state()).toEqual(parent);
    expect(await selectedText.innerText()).toBe('2 selected');
    await page.evaluate(() => { studio.step(1); studio.stepDecision(1); studio.set({ panel: null }); });
    await page.evaluate(() => studio.set({ panel: 'log' }));
    expect(await state()).toEqual(parent);
    expect(await (await row(first.id)).locator('.fold').getAttribute('aria-expanded')).toBe('false');
    await page.getByRole('button', { name: 'Fork', exact: true }).click();
    expect(await state()).toEqual(fork);
    expect(await selectedText.innerText()).toBe('1 selected');

    await page.evaluate(() => studio.play('2'));
    await page.evaluate(() => studio.setFolds(studio.watched!, studio.foldsOf(studio.watched!)));
    expect(await state()).toEqual({ closed: [], setup: false, selected: [] });
    expect(await page.evaluate(() => studio.state.folds.size)).toBe(1);
    expect(await selectedText.innerText()).toBe('every group');
    expect(await files()).toEqual(base);
    await page.evaluate(() => studio.play('1'));
  });
});

describe('the inspector', () => {
  const sections = ['decision', 'fork', 'overlay', 'entity', 'match'];
  const piece = () => page.evaluate(() => {
    const state = studio.watched!.cache.at(studio.state.cursor);
    return Object.keys(state.entities).find((id) => studio.watched!.compiled.registry.kinds.get(state.entities[id].kind)!.agent)!;
  });

  test('folds each section on its own, and they stay folded while stepping and changing the selection', async () => {
    await site.select('dnd-5e-2024', '@sunken-crypt');
    await standAt(475);
    const id = await piece();
    await page.evaluate((entity) => studio.selectEntity(entity), id);
    for (const section of sections) expect(await head(section).getAttribute('aria-expanded')).toBe('true');
    await head('fork').click();
    await head('entity').click();
    const open = async () => Object.fromEntries(await Promise.all(sections.map(async (section) => [section, await head(section).getAttribute('aria-expanded')])));
    const some = { decision: 'true', fork: 'false', overlay: 'true', entity: 'false', match: 'true' };
    expect(await open()).toEqual(some);
    expect(await page.locator('.inspector .fork').isVisible()).toBe(false);
    expect(await page.locator('.inspector .entity').isVisible()).toBe(false);
    expect(await page.locator('.inspector [data-testid="options"]').isVisible()).toBe(true);

    await page.evaluate(() => studio.stepDecision(1));
    await page.waitForFunction(() => studio.state.decision?.info && studio.state.decision.seq !== 475);
    expect(await open()).toEqual(some);
    // A cell, then another piece.
    await page.evaluate(() => studio.selectEntity(undefined, { x: 2, y: 2 }));
    expect(await head('cell').getAttribute('aria-expanded')).toBe('true');
    await head('cell').click();
    const other = await page.evaluate((one) => Object.keys(studio.watched!.cache.at(studio.state.cursor).entities).find((entity) => entity !== one)!, id);
    await page.evaluate((entity) => studio.selectEntity(entity), other);
    expect(await open()).toEqual(some);
    await page.evaluate(() => studio.selectEntity(undefined, { x: 3, y: 2 }));
    expect(await head('cell').getAttribute('aria-expanded')).toBe('false');
    for (const section of ['decision', 'overlay', 'match']) await head(section).click();
    await page.evaluate(() => studio.stepDecision(-1));
    await page.waitForFunction(() => studio.state.decision?.seq === 475 && studio.state.decision.info);
    await page.evaluate((entity) => studio.selectEntity(entity), id);
    expect(await open()).toEqual({ decision: 'false', fork: 'false', overlay: 'false', entity: 'false', match: 'false' });
    for (const section of sections) await head(section).click();
    await head('cell').count();
  });

  test('keeps the Decision header in view while it scrolls, with the seat, the agent and the options, and bounds what is under it', async () => {
    await page.evaluate(() => studio.set({ foldedSections: new Set() }));
    await standAt(475);
    const facts = await page.evaluate(() => {
      const entry = studio.watched!.log[475] as { seat: string; agent: string; of: number };
      return { seat: entry.seat, name: studio.agentName(studio.watched!, entry.agent), of: entry.of };
    });
    const note = page.locator('.inspector [data-section="decision"] .note');
    expect(await note.innerText()).toBe(`${facts.seat} · ${facts.name} · ${facts.of} options`);
    const measured = await page.evaluate(() => {
      const scroller = document.querySelector('.right')!;
      scroller.scrollTop = scroller.scrollHeight;
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const box = document.querySelector('.inspector .decision')!;
      return {
        scrolled: scroller.scrollTop, title: rect('.inspector h2').bottom, head: rect('.inspector [data-section="decision"]'), panel: rect('.right'),
        box: { height: box.clientHeight, inside: box.scrollHeight, overflow: getComputedStyle(box).overflowY, options: getComputedStyle(box.querySelector('.options')!).overflowY },
      };
    });
    expect(measured.scrolled).toBeGreaterThan(200);
    expect(Math.abs(measured.head.top - measured.title)).toBeLessThanOrEqual(1);
    expect(measured.head.bottom).toBeLessThan(measured.panel.bottom);
    expect(measured.box.height).toBeLessThanOrEqual(420);
    expect(measured.box.inside).toBeGreaterThan(measured.box.height);
    expect(measured.box).toMatchObject({ overflow: 'auto', options: 'visible' });
    await page.screenshot({ path: `${shots}folding-inspector-scrolled.png` });
    await page.evaluate(() => { document.querySelector('.right')!.scrollTop = 0; });
  });

  test('leaves the top of a selected piece’s section where it was from one decision to the next, before the options load and after', async () => {
    const id = await piece();
    await page.evaluate((entity) => studio.selectEntity(entity), id);
    const from = await page.evaluate(() => studio.watched!.decisions[studio.watched!.decisions.indexOf(475) - 1]);
    await standAt(from);
    const top = () => page.evaluate(() => Math.round(document.querySelector('.inspector [data-section="entity"]')!.getBoundingClientRect().top));
    const was = await top();
    // Every state the store passes through on the way, each measured once it is drawn.
    const seen = await page.evaluate(async () => {
      const found: { loaded: boolean; top: number }[] = [];
      const frames: Promise<void>[] = [];
      const off = studio.subscribe(() => {
        const loaded = Boolean(studio.state.decision?.info);
        frames.push(new Promise((resolve) => requestAnimationFrame(() => {
          found.push({ loaded, top: Math.round(document.querySelector('.inspector [data-section="entity"]')!.getBoundingClientRect().top) });
          resolve();
        })));
      });
      studio.stepDecision(1);
      while (!studio.state.decision?.info) await new Promise((resolve) => setTimeout(resolve, 5));
      await Promise.all(frames);
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      off();
      return found;
    });
    expect(await page.evaluate(() => studio.state.decision!.seq)).toBe(475);
    expect(seen.some((one) => !one.loaded)).toBe(true);
    expect(seen.some((one) => one.loaded)).toBe(true);
    expect(seen.map((one) => one.top)).toEqual(seen.map(() => was));
    expect(await top()).toBe(was);
  });
});

test('with both panels closed the board has the full width of the work area', async () => {
  const widths = () => page.evaluate(() => [document.querySelector('.boards')!.getBoundingClientRect().width, document.querySelector('.work')!.getBoundingClientRect().width]);
  await page.evaluate(() => studio.set({ panel: null }));
  const [board, work] = await widths();
  expect(board).toBe(work);
  expect(work).toBe(1500);
  for (const panel of ['log', 'inspect'] as const) {
    await page.evaluate((one) => studio.set({ panel: one }), panel);
    expect((await widths())[0]).toBeLessThan(work);
  }
  await page.evaluate(() => studio.set({ panel: null }));
  expect((await widths())[0]).toBe(work);
});

describe('by keyboard', () => {
  test('every new control is a button in the Tab order, worked with Space or Enter, and says its state', async () => {
    await page.evaluate(() => { studio.set({ panel: 'log' }); studio.setCursor(475, false, false); });
    const cursor = await page.evaluate(() => studio.state.cursor);
    const rows = await rowCount();
    // Fold, Unfold and Clear follow one another.
    await tool('Fold').focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement!.textContent)).toBe('Unfold');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await expect.poll(rowCount).toBeLessThan(rows);
    await tool('Unfold').focus();
    await page.keyboard.press('Space');
    await expect.poll(rowCount).toBeGreaterThan(rows);

    await page.evaluate(() => { document.querySelector('.log-view')!.scrollTop = 0; });
    const setup = await row('setup');
    const [fold, pick] = [setup.locator('.fold'), setup.locator('.pick')];
    expect(await fold.getAttribute('aria-expanded')).toBe('true');
    await fold.focus();
    await page.keyboard.press('Enter');
    expect(await fold.getAttribute('aria-expanded')).toBe('false');
    await page.keyboard.press('Space');
    expect(await fold.getAttribute('aria-expanded')).toBe('true');
    // The select control comes next.
    await page.keyboard.press('Tab');
    expect(await pick.evaluate((element) => element === document.activeElement && element.getAttribute('role'))).toBe('checkbox');
    expect(await pick.getAttribute('aria-checked')).toBe('false');
    await page.keyboard.press('Space');
    expect(await pick.getAttribute('aria-checked')).toBe('true');
    expect(await tool('Clear').isDisabled()).toBe(false);
    await page.keyboard.press('Enter');
    expect(await pick.getAttribute('aria-checked')).toBe('false');
    expect(await tool('Clear').isDisabled()).toBe(true);

    await standAt(475);
    await page.evaluate(() => studio.set({ panel: 'inspect' }));
    for (const section of ['decision', 'fork', 'overlay', 'match']) {
      await head(section).focus();
      await page.keyboard.press('Space');
      expect(await head(section).getAttribute('aria-expanded')).toBe('false');
      await page.keyboard.press('Enter');
      expect(await head(section).getAttribute('aria-expanded')).toBe('true');
    }
    const controls = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.log-tools button, .log-row .fold[aria-expanded], .log-row .pick, .inspector .sec-head button')]
      .filter((element) => element.tagName !== 'BUTTON' || element.tabIndex < 0).length);
    expect(controls).toBe(0);
    expect(await page.evaluate(() => [studio.state.cursor, studio.state.playing])).toEqual([cursor, false]);
  });

  test.each([[1500, 900], [390, 844]])('the fork controls and the timeline work at %i px', async (width, height) => {
    await page.setViewportSize({ width, height });
    await site.select('dnd-5e-2024', '@worg-vs-scout');
    const seq = await page.evaluate(() => {
      const match = studio.state.match!;
      return match.decisions.find((at) => (match.log[at] as { intent?: string; of?: number }).intent === 'move' && (match.log[at] as { of: number }).of > 3)!;
    });
    await standAt(seq);
    expect(await page.evaluate(() => studio.state.panel)).toBe('inspect');
    const seat = await page.evaluate(() => Object.keys(studio.state.compiled!.scenario.doc.seats)[0]);
    await page.getByRole('combobox', { name: `Bind ${seat}` }).selectOption('random');
    await page.locator('[data-testid="options"] .option:not(.chosen)').first().click();
    const run = page.getByRole('button', { name: 'Run the fork' });
    const overflow = await page.evaluate(() => {
      const panel = document.querySelector('.inspector')!;
      const right = panel.getBoundingClientRect().right;
      return [...panel.querySelectorAll('.sec-head, .decision, .fork .bind, .fork button')].filter((element) => element.getBoundingClientRect().right > right + 1).length
        + (document.documentElement.scrollWidth - innerWidth);
    });
    expect(overflow).toBe(0);
    await run.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}folding-fork-${width}.png` });
    await run.click();
    await page.waitForFunction(() => studio.state.branch !== null && !studio.state.running);
    expect(await page.evaluate(() => [studio.state.branch!.fork!.at, studio.state.branch!.binds])).toEqual([seq, { [seat]: 'random' }]);

    const timeline = page.getByRole('slider', { name: 'Timeline' });
    const box = (await timeline.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const length = await page.evaluate(() => studio.watched!.log.length);
    await timeline.click({ position: { x: box.width / 4, y: box.height / 2 } });
    expect(await page.evaluate(() => studio.state.cursor)).toBe(Math.round(length / 4));
    await timeline.focus();
    await page.keyboard.press('ArrowRight');
    expect(await page.evaluate(() => studio.state.cursor)).toBe(Math.round(length / 4) + 1);
    await page.evaluate(() => studio.set({ panel: 'log' }));
    await page.evaluate(() => { document.querySelector('.log-view')!.scrollTop = 0; });
    await page.locator('.log-row .pick').first().click();
    await page.screenshot({ path: `${shots}folding-log-${width}.png` });
    await page.evaluate(() => studio.closeBranch());
    await page.setViewportSize({ width: 1500, height: 900 });
  });
});

test('INV-1: selecting, folding and unfolding, in the log and in the inspector, keep the record, the variant hash and the cursor', async () => {
  await site.select('dnd-5e-2024', '@sunken-crypt');
  await standAt(475);
  await page.evaluate(() => studio.set({ panel: 'log' }));
  const before = await held();
  await (await row('setup')).locator('.pick').click();
  await tool('Unfold').click();
  await tool('Fold').click();
  await tool('Clear').click();
  await tool('Fold').click();
  await tool('Unfold').click();
  await page.locator('.log-row .fold[aria-expanded]').nth(1).click();
  expect(await held()).toEqual(before);
  await page.evaluate(() => studio.set({ panel: 'inspect' }));
  for (const section of ['decision', 'fork', 'overlay', 'match']) {
    await head(section).click();
    expect(await head(section).getAttribute('aria-expanded')).toBe('false');
  }
  for (const section of ['decision', 'fork', 'overlay', 'match']) await head(section).click();
  expect(await held()).toEqual(before);
  expect(errors).toEqual([]);
});

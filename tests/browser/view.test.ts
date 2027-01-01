// **View as** in the built site: what the page draws and says as one agent.

import { beforeAll, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, type Site } from './site.ts';

declare const studio: Studio;

let site: Site;
beforeAll(async () => { site = await openSite(); });

const viewAs = (value: string) => site.page.selectOption('[aria-label="View as"]', value);
const seek = (cursor: number) => site.page.evaluate((to) => studio.setCursor(to, false, false), cursor);

/** A cursor so many entries into play. */
const played = (entries: number) => site.page.evaluate((by) => 1 + studio.state.match!.compiled.scenario.setup.length + by, entries);

/** What a tester must find as it was. */
const held = () => site.page.evaluate(() => ({ hash: studio.state.hash, log: studio.state.match!.record.logHash, cursor: studio.state.cursor }));

/** The id of the player in a seat, or the first creature that matches. */
const agentIn = (seat: string) => site.page.evaluate((wanted) => {
  const { match } = studio.state;
  const state = match!.cache.at(1 + match!.compiled.scenario.setup.length);
  return Object.entries(state.entities).find(([, entity]) => entity.fields.seat === wanted)![0];
}, seat);

/** All the text of the page, and every title and label. */
const words = () => site.page.evaluate(() => [
  document.body.innerText,
  ...[...document.querySelectorAll('[title], [aria-label]')].map((element) => `${element.getAttribute('title')} ${element.getAttribute('aria-label')}`),
].join('\n'));

test('INV-1: View as changes no record, variant hash or replay position', async () => {
  await site.select('spades', '@partnership');
  await seek(120);
  const before = await held();
  const first = await agentIn(await site.page.evaluate(() => Object.keys(studio.state.compiled!.scenario.doc.seats)[0]));
  for (const value of [first, 'decider', 'all', first]) {
    await viewAs(value);
    await site.settle();
    expect(await held()).toEqual(before);
  }
  await viewAs('all');
  expect(site.errors).toEqual([]);
});

test.each([
  ['holdem', '@four-handed', 'hole'],
  ['spades', '@partnership', 'cards'],
  ['gin-rummy', '@to-100', 'hand'],
])('%s as one player: no other’s card is in the page’s text or titles', async (ruleset, variant, field) => {
  await site.select(ruleset, variant);
  // The third decision that finds every hand dealt.
  const cursor = await site.page.evaluate((name) => {
    const { match } = studio.state;
    return match!.decisions.filter((seq) => Object.values(match!.cache.at(seq).entities).every((entity) => !(name in entity.fields) || (entity.fields[name] as number[]).length > 0))[2];
  }, field);
  await seek(cursor);
  const players = await site.page.evaluate((name) => Object.entries(studio.state.match!.cache.at(studio.state.cursor).entities)
    .filter(([, entity]) => name in entity.fields).map(([id, entity]) => [id, (entity.fields[name] as number[]).map((card) => `${['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'][Math.floor(card / 4)]}${'♣♦♥♠'[card % 4]}`)] as const), field);
  const [me] = players[0];
  const secret = players.slice(1).flatMap(([, cards]) => cards);
  expect(secret.length).toBeGreaterThan(0);
  await site.page.evaluate(() => studio.set({ panel: 'log', told: true }));
  // As things are, the log names them: that is what the view takes away.
  await expect.poll(async () => secret.some((card) => words().then((text) => text.includes(card)))).toBe(true);
  await viewAs(me);
  await site.settle();
  const clean = async () => {
    const text = await words();
    expect(secret.flatMap((card) => text.split('\n').filter((line) => line.includes(card)))).toEqual([]);
  };
  await clean();
  // Another's hand in the inspector, and the decision it stands at.
  await site.page.evaluate((id) => studio.selectEntity(id), players[1][0]);
  await site.page.locator('.inspector .entity').waitFor();
  await site.settle();
  await clean();
  await site.page.evaluate(() => studio.set({ panel: null, told: false, selection: null }));
  await viewAs('all');
  expect(site.errors).toEqual([]);
});

test('a private field that no `visible` hides is marked in the inspector, of a view only', async () => {
  await site.select('spades', '@partnership');
  await seek(await played(40));
  const seats = await site.page.evaluate(() => Object.keys(studio.state.compiled!.scenario.doc.seats));
  const [me, other] = [await agentIn(seats[0]), await agentIn(seats[1])];
  await site.page.evaluate((id) => studio.selectEntity(id), other);
  await site.page.getByLabel('Filter fields').fill('told');
  const row = site.page.locator('.inspector .fields tr', { hasText: 'told' }).first();
  await row.waitFor();
  expect(await row.innerText()).not.toContain('private, not hidden');
  await viewAs(me);
  await expect.poll(() => row.innerText()).toContain('private, not hidden');
  // Its cards are hidden, not leaked: they read as unknown.
  await site.page.getByLabel('Filter fields').fill('cards');
  await expect.poll(() => site.page.locator('.inspector .fields tr', { hasText: 'cards' }).first().innerText()).toMatch(/cards\s+\?$/);
  await viewAs('all');
  await site.page.evaluate(() => studio.set({ panel: null, selection: null }));
  expect(site.errors).toEqual([]);
});

test('the one deciding follows the decisions while stepping', async () => {
  await site.select('spades', '@partnership');
  await seek(0);
  await viewAs('decider');
  const names: string[] = [];
  for (let step = 0; step < 4; step++) {
    await site.page.getByTitle('Next decision (Shift+→)').click();
    await site.settle();
    const [agent, seen] = await site.page.evaluate(() => {
      const { match, cursor } = studio.state;
      return [(match!.log[cursor] as { agent: string }).agent, studio.viewer().agent];
    });
    expect(seen).toBe(agent);
    names.push(await site.page.locator('.view-as .hint').innerText());
  }
  expect(new Set(names).size).toBeGreaterThan(1);
  await viewAs('all');
});

test('an agent that has died, or isn’t there yet, falls back to Everything, and the control says so', async () => {
  await site.select('dnd-5e-2024', '@worg-vs-scout');
  const length = await site.page.evaluate(() => studio.state.match!.log.length);
  await seek(await played(20));
  const worg = await agentIn('wild');
  await viewAs(worg);
  const status = site.page.locator('.view-as [role="status"]');
  expect(await status.count()).toBe(0);
  for (const cursor of [length, 0]) {
    await seek(cursor);
    await expect.poll(() => status.textContent()).toContain('showing everything');
    expect(await site.page.evaluate(() => studio.viewer().agent)).toBeUndefined();
  }
  await seek(await played(20));
  await expect.poll(() => status.count()).toBe(0);
  await viewAs('all');
  expect(site.errors).toEqual([]);
});

test('a second match whose board is drawn whole, because the agent in View as is not live there, says so in its caption', async () => {
  const { page } = site;
  await site.select('dnd-5e-2024', '@worg-vs-scout');
  await seek(await played(20));
  const worg = await agentIn('wild');
  const early = await page.evaluate(async () => {
    const beside = (await studio.openBeside(1, '@gatehouse'))!;
    studio.setTogether(false);
    return 1 + beside.compiled.scenario.setup.length + 20;
  });
  await viewAs(worg);
  /** Puts the second match at a cursor, and the focus back on the first. */
  const second = (cursor: number) => page.evaluate((to) => {
    studio.focusOn('beside');
    studio.setCursor(to, false, false);
    studio.focusOn('match');
  }, cursor);
  const said = (board: string) => page.locator(`[data-board="${board}"] .board-caption [role="status"]`);
  // Both have a live worg: each board is its view, and neither says otherwise.
  await second(early);
  await site.settle();
  expect(await page.evaluate(([id]) => [studio.viewer().agent === id, studio.wholeFor(studio.state.beside!, studio.state.otherCursor)], [worg])).toEqual([true, null]);
  expect([await said('main').count(), await said('partner').count()]).toEqual([0, 0]);
  // The second match's worg has died by its end: its board is the whole state, and its caption says so.
  await second(await page.evaluate(() => studio.state.beside!.log.length));
  await expect.poll(() => said('partner').count()).toBe(1);
  expect(await said('partner').innerText()).toBe(`${worg} is not live here: showing everything`);
  expect(await said('main').count()).toBe(0);
  expect(await page.evaluate(([id]) => [studio.viewer().agent === id, studio.wholeFor(studio.state.beside!, studio.state.otherCursor)], [worg])).toEqual([true, worg]);
  // At 390 px with a panel open the boards stand side by side, and the sentence is whole inside its own board.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const panel of ['log', 'inspect'] as const) {
    await page.evaluate((open) => studio.set({ panel: open }), panel);
    await site.settle();
    const [sentence, board, other] = await page.evaluate(() => {
      const box = (selector: string) => {
        const element = document.querySelector(selector)!;
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return { left, right, top, bottom, cut: element.scrollWidth > element.clientWidth + 1 };
      };
      return [box('[data-board="partner"] .board-caption [role="status"]'), box('[data-board="partner"]'), box('[data-board="main"]')];
    });
    expect(board.left, panel).toBeGreaterThanOrEqual(other.right - 1);
    expect(sentence.left, panel).toBeGreaterThanOrEqual(board.left);
    expect(sentence.right, panel).toBeLessThanOrEqual(board.right);
    expect(sentence.bottom, panel).toBeLessThanOrEqual(board.bottom);
    expect(sentence.cut, panel).toBe(false);
    expect(await said('partner').innerText()).toBe(`${worg} is not live here: showing everything`);
  }
  await page.evaluate(() => studio.set({ panel: null }));
  // With room, it stays on the caption's one line: a window wide enough for the whole caption in any font.
  await page.setViewportSize({ width: 3200, height: 900 });
  await site.settle();
  expect(await page.evaluate(() => {
    const top = (selector: string) => Math.round(document.querySelector(`[data-board="partner"] .board-caption ${selector}`)!.getBoundingClientRect().bottom);
    return top('[role="status"]') - top('.to-decide');
  })).toBeLessThanOrEqual(3);
  await page.setViewportSize({ width: 1500, height: 900 });
  await site.settle();
  // The board in focus says it by the control, as before, and not twice.
  await page.evaluate(() => studio.focusOn('beside'));
  await expect.poll(() => page.locator('.view-as [role="status"]').count()).toBe(1);
  expect([await said('main').count(), await said('partner').count()]).toEqual([0, 0]);
  await page.evaluate(() => studio.closeBeside());
  await viewAs('all');
  expect(site.errors).toEqual([]);
});

test('both boards of a fork take the view', async () => {
  await site.select('battleship', '@harbor');
  const red = await agentIn('red').catch(() => null);
  const forked = await site.page.evaluate(async () => {
    const at = studio.state.match!.decisions[10];
    studio.setCursor(at, false, false);
    await studio.runFork({ bind: { red: 'random' } }, at);
    studio.setCursor(studio.state.match!.decisions[20], false, false);
    return Object.entries(studio.state.match!.cache.at(studio.state.cursor).entities).find(([, entity]) => entity.kind === 'player' && entity.fields.seat === 'red')![0];
  });
  await viewAs(red ?? forked);
  await site.settle();
  // Blue's fleet is on neither board.
  const ships = await site.page.evaluate(() => [studio.state.match!, studio.state.branch!].map((watched) => {
    const at = watched === studio.watched ? studio.state.cursor : studio.partnerCursor();
    return Object.values(studio.seen(watched, at).entities).filter((entity) => entity.kind === 'ship' && entity.fields.owner === 'blue').length;
  }));
  expect(ships).toEqual([0, 0]);
  expect(await site.page.locator('[data-board]').count()).toBe(2);
  await viewAs('all');
  await site.page.evaluate(() => studio.closeBranch());
  expect(site.errors).toEqual([]);
});

test('a creature out of sight is absent from the board and the tray, and the log marks an entry about it', async () => {
  await site.select('dnd-5e-2024', '@worg-vs-scout');
  site.answer('out-of-sight');
  const base = (await held()).hash;
  await site.page.evaluate(async () => {
    const path = 'modules/core.yaml';
    const text = studio.document(path).text!;
    const hidden = text.replace(/\n {2}creature:\r?\n {4}agent:/, '\n  creature:\n    visible: "viewer.seat == self.seat"\n    agent:');
    if (hidden === text) throw new Error('the creature kind has moved');
    studio.writeDocument(path, hidden);
  });
  await site.page.waitForFunction((old) => !studio.state.running && studio.state.hash !== old && studio.state.match?.hash === studio.state.hash, base);
  expect(await site.page.evaluate(() => studio.state.issues)).toEqual([]);
  await seek(await played(1));
  const [scout, worg] = [await agentIn('ranger'), await agentIn('wild')];
  const drawn = () => site.page.evaluate(() => studio.state.presentation!.layout(studio.seen(studio.state.match!, studio.state.cursor))
    .flatMap(({ items }) => items.flatMap((item) => item.entity ?? [])));
  expect(await drawn()).toContain(worg);
  await viewAs(scout);
  await site.settle();
  expect(await drawn()).not.toContain(worg);
  expect(await site.page.locator('.tray').allInnerTexts()).not.toContain(expect.stringContaining(worg));
  await site.page.evaluate((id) => studio.selectEntity(id), worg);
  await expect.poll(() => site.page.locator('.inspector').innerText()).toContain('Not known to');
  await site.page.evaluate(() => studio.set({ panel: 'log' }));
  await expect.poll(() => site.page.locator('.log-row.beyond').count()).toBeGreaterThan(0);
  await viewAs('all');
  await expect.poll(() => site.page.locator('.log-row.beyond').count()).toBe(0);
  expect(site.errors).toEqual([]);
});

test('a look’s note goes when another ruleset is opened, though its variant doesn’t compile', async () => {
  await site.select('checkers', '@standard');
  site.answer('broken');
  await site.page.evaluate(() => {
    const path = 'scenarios/standard.yaml';
    studio.writeDocument(path, studio.document(path).text!.replace(/kind: piece/, 'kind: nothing'));
  });
  await expect.poll(() => site.page.evaluate(() => studio.state.variant === 'broken' && studio.state.issues.length > 0)).toBe(true);
  await site.select('chess', '@standard');
  await site.page.evaluate(() => studio.set({ notes: [{ file: 'studio/presentation/chess/default.yaml', path: 'x', message: 'a note' }] }));
  await site.page.getByTestId('look-note').waitFor();
  await site.select('checkers', 'broken');
  await expect.poll(() => site.page.evaluate(() => studio.state.issues.length)).toBeGreaterThan(0);
  expect(await site.page.getByTestId('look-note').count()).toBe(0);
});

test('another’s count of options waits for the tester to ask for them', async () => {
  await site.select('spades', '@partnership');
  // A decision with more than one option, seen as the player after the one deciding.
  const [seq, me] = await site.page.evaluate(() => {
    const { match } = studio.state;
    const at = match!.decisions.find((held) => (match!.log[held] as { of?: number }).of! > 1 && (match!.log[held] as { intent: string }).intent === 'play')!;
    const agent = (match!.log[at] as { agent: string }).agent;
    return [at, Object.entries(match!.cache.at(at).entities).find(([id, entity]) => entity.kind === 'player' && id !== agent)![0]] as const;
  });
  await viewAs(me);
  await seek(seq);
  await site.page.evaluate(() => studio.set({ panel: 'log' }));
  const count = site.page.locator(`.log-row[data-seq="${seq}"] .of`);
  await site.page.locator(`.log-row[data-seq="${seq}"]`).waitFor();
  expect(await count.count()).toBe(0);
  await site.page.evaluate(() => studio.set({ panel: 'inspect' }));
  const show = site.page.getByRole('button', { name: 'Show them, to fork' });
  await show.waitFor();
  expect(await site.page.locator('.inspector .decision').innerText()).not.toMatch(/options\s+\d/);
  await show.click();
  await expect.poll(() => site.page.locator('.inspector .decision').innerText()).toMatch(/options\s+\d/);
  await site.page.evaluate(() => studio.set({ panel: 'log' }));
  await expect.poll(() => count.count()).toBe(1);
  await viewAs('all');
  await site.page.evaluate(() => studio.set({ panel: null }));
  expect(site.errors).toEqual([]);
});

test('agents with one name carry their ids, and the text under the pointer goes with a change of view', async () => {
  await site.select('pathfinder-2e-slice', '@roadside');
  await seek(await played(1));
  const names = await site.page.locator('[aria-label="View as"] option').allInnerTexts();
  expect(new Set(names).size).toBe(names.length);
  expect(names.filter((name) => /^Goblin Warrior \(goblins, goblin\d\)$/.test(name)).length).toBeGreaterThan(1);

  await site.page.evaluate(() => studio.set({ hover: 'hand of another' }));
  await viewAs(await agentIn('goblins'));
  await expect.poll(() => site.page.evaluate(() => studio.state.hover)).toBeNull();
  await viewAs('all');
  expect(site.errors).toEqual([]);
});

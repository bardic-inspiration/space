// Who is to decide, in each board's caption, and the cards agents are told, in
// the built site (`docs/studio.md`, `docs/inspecting.md`).

import { beforeAll, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots, type Site } from './site.ts';

declare const studio: Studio;

let site: Site;
beforeAll(async () => { site = await openSite(); });

const caption = (board = 'main') => site.page.locator(`[data-board="${board}"] .board-caption`);
const seek = (cursor: number) => site.page.evaluate((to) => studio.setCursor(to, false, false), cursor);
const held = () => site.page.evaluate(() => ({ hash: studio.state.hash, variant: studio.state.match!.hash, record: JSON.stringify(studio.state.match!.record), events: studio.state.match!.log.length, cursor: studio.state.cursor }));
const viewAs = (value: string) => site.page.selectOption('[aria-label="View as"]', value);

test('INV-1: draughts’ caption names who is to decide and then how the match ended, under each View as, and reading it so changes no record, hash or cursor', async () => {
  await site.select('international-draughts', '@standard');
  await site.page.evaluate(() => studio.set({ mode: 'run' }));
  const { decisions, agents, end, names } = await site.page.evaluate(() => {
    const match = studio.state.match!;
    const agentsOf = match.decisions.map((seq) => (match.log[seq] as { agent: string }).agent);
    return { decisions: match.decisions, agents: agentsOf, end: match.log.length, names: agentsOf.map((agent, index) => studio.agentName(match, agent, match.decisions[index])) };
  });
  for (const index of [0, Math.floor(decisions.length / 2), decisions.length - 1]) {
    await seek(decisions[index]);
    // Taken before the caption is drawn for this cursor, and compared after each view has drawn it.
    const before = await held();
    expect(before.cursor).toBe(decisions[index]);
    for (const view of ['all', 'decider', agents[index], agents.find((agent) => agent !== agents[index])!, 'all']) {
      await viewAs(view);
      expect(await site.page.evaluate(() => studio.state.viewAs)).toBe(view);
      await expect.poll(() => caption().locator('[data-deciding]').getAttribute('data-deciding')).toBe(agents[index]);
      expect(await caption().innerText()).toBe(`To decide: ${names[index]}`);
      // The dot is in the seat's color.
      expect(await caption().locator('.i-dot').count()).toBe(1);
      expect(await held(), view).toEqual(before);
    }
    if (index > 0) await site.page.screenshot({ path: `${shots}deciding-draughts.png` });
  }
  await seek(end);
  const ended = await held();
  for (const view of ['all', agents[0], 'all']) {
    await viewAs(view);
    await expect.poll(() => caption().locator('[data-ended]').count()).toBe(1);
    expect(await caption().innerText()).toMatch(/^Ended: .*winner (white|black)/);
    expect(await caption().locator('[data-deciding]').count()).toBe(0);
    expect(await held(), view).toEqual(ended);
  }
  await site.page.screenshot({ path: `${shots}deciding-ended.png` });
});

test('with a fork open, each board’s caption reads its own log at its own cursor', async () => {
  const { page } = site;
  await site.select('dnd-5e-2024', '@worg-vs-scout');
  await page.evaluate(() => {
    studio.set({ mode: 'run' });
    const match = studio.state.match!;
    studio.setCursor(match.decisions.find((seq) => (match.log[seq] as { intent?: string; of?: number }).intent === 'move' && (match.log[seq] as { of: number }).of > 3)!);
  });
  await page.waitForFunction(() => studio.state.decision?.info);
  await page.locator('[data-testid="options"] .option:not(.chosen)').first().click();
  await page.getByRole('button', { name: 'Run the fork' }).click();
  await page.waitForFunction(() => studio.state.branch !== null && !studio.state.running);
  // What each log gives at each cursor past the fork, read apart from the page.
  const cursors = await page.evaluate(() => {
    const { match, branch } = studio.state;
    const watched = studio.watched!;
    return watched.decisions.filter((seq) => seq > branch!.fork!.at).map((seq) => {
      studio.setCursor(seq, false, false);
      const other = watched === branch ? match! : branch!;
      const at = studio.partnerCursor();
      const next = (log: typeof watched, cursor: number) => {
        const found = log.decisions.find((held) => held >= cursor);
        return found === undefined ? null : (log.log[found] as { agent: string }).agent;
      };
      return { seq, main: next(watched, seq), partner: next(other, at) };
    });
  });
  expect(cursors.length).toBeGreaterThan(2);
  // Where the two matches have parted: a different agent decides in each, or one has ended.
  const apart = cursors.find((held) => held.main !== held.partner) ?? cursors.at(-1)!;
  for (const { seq, main, partner } of [cursors[0], apart]) {
    await seek(seq);
    for (const [board, agent] of [['main', main], ['partner', partner]] as const) {
      if (agent === null) await expect.poll(() => caption(board).locator('[data-ended]').count()).toBe(1);
      else await expect.poll(() => caption(board).locator('[data-deciding]').getAttribute('data-deciding')).toBe(agent);
    }
  }
  expect(await caption('main').innerText()).toMatch(/^(Fork|Parent)\s/);
  expect(await caption('partner').innerText()).toMatch(/^(Fork|Parent)\s/);
  await page.screenshot({ path: `${shots}deciding-fork.png` });
});

test('hold ’em: a report’s cards read by rank and suit in its Told row, and the inspector’s Told list draws them as cards', async () => {
  const { page } = site;
  await site.select('holdem', '@four-handed');
  const { agent, faces } = await page.evaluate(() => {
    studio.set({ mode: 'run', panel: 'log', told: true, viewAs: 'all' });
    const watched = studio.watched!;
    const told = watched.log.find((entry) => entry.t === 'observe' && entry.report === 'hole') as unknown as { seq: number; agent: string; fields: { cards: number[] } };
    studio.setCursor(told.seq + 1, false, false);
    return { agent: told.agent, faces: told.fields.cards.map((card) => `${['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'][Math.floor(card / 4)]}${'♣♦♥♠'[card % 4]}`) };
  });
  await expect.poll(() => page.locator('.log-row.at').innerText()).toContain(`is told their hole cards: ${faces.join(' ')}`);
  await page.screenshot({ path: `${shots}told-cards-row.png` });
  await page.evaluate((id) => studio.selectEntity(id), agent);
  const report = page.locator('.inspector [data-told="Holds"] details', { has: page.locator('summary', { hasText: /^hole$/ }) });
  await expect.poll(() => page.locator('.inspector h3', { hasText: agent }).count()).toBe(1);
  await report.locator('summary').click();
  await expect.poll(() => report.locator('tr .i-cards .i-card').allInnerTexts()).toEqual(faces);
  await report.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}told-cards-list.png` });
  // As that player, it knows its own cards still.
  await page.selectOption('[aria-label="View as"]', agent);
  await expect.poll(() => report.locator('tr .i-cards .i-card').allInnerTexts()).toEqual(faces);
  await page.selectOption('[aria-label="View as"]', 'all');
  await page.evaluate(() => studio.set({ panel: null, told: false, selection: null }));
});

test('draws no error', () => expect(site.errors).toEqual([]));

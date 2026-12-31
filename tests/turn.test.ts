// Who is to decide (`docs/studio.md`): what a board's caption reads from the log.

import { beforeAll, describe, expect, test, vi } from 'vitest';
import type { GameEvent } from '../src/core.ts';
import { decidingAt } from '../src/log/cursor.ts';
import { isLive, viewFor } from '../src/present/view.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { studio } from '../src/ui/studio.ts';
import { exampleFiles } from './helpers.ts';
import { KIT_DECK, keepTricks } from './deck-variants.ts';
import { useThreads } from './threads.ts';
import { hideCreatures } from './view-variant.ts';

const DRAUGHTS = 'international-draughts';
const LOOK = `studio/presentation/${DRAUGHTS}/default.yaml`;
const project = await Project.open(new MemoryFiles(exampleFiles()));
const firstOf = (ruleset: string) => (ruleset === 'dnd-5e-2024' ? '@worg-vs-scout' : project.variants(ruleset).find((held) => held.base)!.id);

/** Opens files with a variant in hand, and waits for its match. */
async function open(files: Record<string, string>, ruleset: string, variant = firstOf(ruleset)) {
  await studio.open(new MemoryFiles(files), { ruleset, variant });
  await vi.waitFor(() => {
    expect(studio.state.error).toBeNull();
    expect(studio.state.running).toBe(false);
    expect(studio.state.match?.hash).toBe(studio.state.hash);
  }, { timeout: 100000, interval: 20 });
  studio.set({ mode: 'run', viewAs: 'all' });
  return studio.state.match!;
}

const agentAt = (log: readonly GameEvent[], seq: number) => (log[seq] as Extract<GameEvent, { t: 'intent' }>).agent;
const seek = (cursor: number) => studio.setCursor(cursor, false, false);

beforeAll(() => useThreads());

test('decidingAt gives the decision at the cursor or the next after it, and none past the last', () => {
  const log = [{ t: 'seed' }, { t: 'intent', agent: 'a' }, { t: 'set' }, { t: 'intent', agent: 'b' }, { t: 'end' }] as unknown as GameEvent[];
  const at = (cursor: number) => decidingAt(log, [1, 3], cursor);
  expect([at(0), at(1), at(2), at(3)]).toEqual([{ seq: 1, agent: 'a' }, { seq: 1, agent: 'a' }, { seq: 3, agent: 'b' }, { seq: 3, agent: 'b' }]);
  expect([at(4), at(5)]).toEqual([null, null]);
  expect(decidingAt(log, [], 0)).toBeNull();
});

describe.each([
  ['its look', (files: Record<string, string>) => files, { white: '#f4f1ea', black: '#2b2f36' } as Record<string, string>],
  ['no look', (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([path]) => path !== LOOK)), undefined],
])('draughts with %s', (_, files, colors) => {
  test('the caption names the agent of the next decision at the first, a middle and the last decision, and how the match ended after it', async () => {
    const match = await open(files(exampleFiles()), DRAUGHTS);
    expect(match.presentation.id === 'default' && studio.state.project!.text(LOOK) !== undefined).toBe(colors !== undefined);
    const { decisions, log } = match;
    expect(decisions.length).toBeGreaterThan(10);
    const seats = new Set<string>();
    for (const seq of [decisions[0], decisions[Math.floor(decisions.length / 2)], decisions.at(-1)!]) {
      // At the decision, and between it and the one before.
      for (const cursor of [seq, seq - 1]) {
        seek(cursor);
        const found = studio.toDecide(match, cursor) as { agent: string; name: string; color?: string };
        const seat = String(match.cache.at(cursor).entities[agentAt(log, seq)].fields.seat);
        expect(found.agent).toBe(agentAt(log, seq));
        expect(found.name).toContain(seat);
        // The seat's color: the look's, or the palette's by default, a different one for each side.
        if (colors) expect(found.color).toBe(colors[seat]);
        else expect(found.color).toMatch(/^#/);
        seats.add(`${seat} ${found.color}`);
      }
    }
    expect(seats.size).toBe(2);
    expect(new Set([...seats].map((held) => held.split(' ')[1])).size).toBe(2);
    const end = log.at(-1) as Extract<GameEvent, { t: 'end' }>;
    for (const cursor of [decisions.at(-1)! + 1, log.length]) {
      seek(cursor);
      expect(studio.toDecide(match, cursor)).toEqual({ ended: `Ended: result ${end.outcome.result}, winner ${end.outcome.winner}` });
    }
  });
});

test.each(project.rulesets())('%s: the caption and The one deciding name the same agent at every decision', async (ruleset) => {
  const match = await open(exampleFiles(), ruleset);
  expect(match.decisions.length).toBeGreaterThan(0);
  const differ: string[] = [];
  for (const seq of match.decisions) {
    seek(seq);
    studio.set({ viewAs: 'all' });
    const caption = studio.toDecide(match, seq);
    studio.set({ viewAs: 'decider' });
    const { agent, gone } = studio.viewer();
    const named = 'agent' in caption ? caption.agent : undefined;
    if (named !== agentAt(match.log, seq) || (agent ?? gone) !== named) differ.push(`${seq}: ${named} and ${agent ?? gone}`);
    // As the one deciding it sees itself, so the caption stays.
    if (agent && JSON.stringify(studio.toDecide(match, seq)) !== JSON.stringify(caption)) differ.push(`${seq}: as ${agent}`);
  }
  expect(differ).toEqual([]);
});

describe('D&D with creatures out of sight', () => {
  let match: Awaited<ReturnType<typeof open>>;
  beforeAll(async () => { match = await open(hideCreatures(exampleFiles()), 'dnd-5e-2024'); }, 120000);

  test('in a view, the caption names no agent the viewer can’t see', () => {
    const { compiled, log, cache, decisions } = match;
    let [hidden, shown] = [0, 0];
    for (const seq of decisions) {
      const decider = agentAt(log, seq);
      const truth = cache.at(seq);
      // Only its own seat sees a creature here: the one deciding sees itself, and its enemy doesn't.
      for (const viewer of Object.keys(truth.entities).filter((id) => isLive(compiled.registry, truth, id))) {
        const sees = Object.hasOwn(viewFor(compiled, truth, viewer).entities, decider);
        if (sees ? shown > 3 : hidden > 3) continue;
        seek(seq);
        studio.set({ viewAs: viewer });
        const caption = studio.toDecide(match, seq);
        if (sees) expect(caption).toMatchObject({ agent: decider });
        else {
          expect(caption).toEqual({ unknown: true });
          expect(JSON.stringify(caption)).not.toContain(decider);
        }
        if (sees) shown += 1;
        else hidden += 1;
      }
    }
    expect(hidden).toBeGreaterThan(0);
    expect(shown).toBeGreaterThan(0);
    studio.set({ viewAs: 'all' });
  });

  test('INV-1: reading who is to decide changes no record, variant hash or cursor', () => {
    seek(match.decisions[3]);
    const held = () => JSON.stringify({ hash: studio.state.hash, record: studio.state.match!.record, log: studio.state.match!.log.length, cursor: studio.state.cursor });
    const before = held();
    for (const viewAs of ['all', 'decider', agentAt(match.log, match.decisions[0])]) {
      studio.set({ viewAs });
      for (const cursor of [0, ...match.decisions, match.log.length]) studio.toDecide(match, cursor);
      studio.set({ viewAs: 'all' });
      expect(held()).toBe(before);
    }
    expect(studio.state.match).toBe(match);
  });
});

// What agents are told, in the inspector's list (`docs/inspecting.md`).
describe('spades whose tricks are kept into the next hand', () => {
  let match: Awaited<ReturnType<typeof open>>;
  beforeAll(async () => { match = await open(keepTricks(exampleFiles()), 'spades'); }, 120000);
  const textOf = (node: unknown): string => (typeof node === 'string' ? node : ((node as { children?: unknown[] }).children ?? []).map(textOf).join(''));

  test('the Told list draws a report’s cards as cards, and in View as a card the agent no longer knows reads `?`', () => {
    const { log, cache } = match;
    const full = log.filter((entry) => KIT_DECK.holds(entry) && KIT_DECK.cards(cache.at(entry.seq + 1)).length === 52).map((entry) => entry.seq);
    const trick = log.find((entry) => entry.t === 'observe' && entry.report === 'trick' && entry.agent === 'p-north') as Extract<GameEvent, { t: 'observe' }>;
    const cards = cache.at(trick.seq + 1).experience['p-north'].trick[trick.key].current!.fields.cards as number[];
    expect(cards).toHaveLength(4);
    // In its own hand the agent knows the trick, and the list draws it.
    seek(trick.seq + 1);
    for (const viewAs of ['all', 'p-north']) {
      studio.set({ viewAs });
      const drawn = studio.toldField(match, 'trick', 'cards', cards, studio.viewer().agent);
      expect(drawn).toMatchObject({ class: 'i-cards' });
      expect(textOf(drawn)).toMatch(/^(?:(?:10|[2-9JQKA])[♣♦♥♠]){4}$/);
    }
    // A number that is no card's stays a number.
    expect(studio.toldField(match, 'trick', 'number', 1, 'p-north')).toBeNull();
    // Once the deck has taken them back it still holds the report, and no longer knows where the cards are.
    seek(full[1] + 1);
    expect(cache.at(full[1] + 1).experience['p-north'].trick[trick.key].current!.fields.cards).toEqual(cards);
    expect(studio.toldField(match, 'trick', 'cards', cards, 'p-north')).toBe('?');
    studio.set({ viewAs: 'all' });
    expect(studio.toldField(match, 'trick', 'cards', cards, studio.viewer().agent)).toMatchObject({ class: 'i-cards' });
  });
});

// Seeing as one agent (`docs/inspecting.md`): that the state drawn for an agent
// is core's, what a view draws in the shipped looks, what it leaves out, what
// reads as unknown, and what the log may say. Each match is played once.

import { describe, expect, test } from 'vitest';
import { Match, type GameEvent } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import type { CardsItem } from '../src/forms/cards.ts';
import { decisionsOf, StateCache } from '../src/log/cursor.ts';
import { buildTree } from '../src/log/tree.ts';
import { secretCards, unseenIn } from '../src/log/unseen.ts';
import { bindPresentation, type Presentation } from '../src/present/presentation.ts';
import { sentenceOf, textOf } from '../src/present/sentences.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { hiddenField, leaks, viewFor } from '../src/present/view.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleFiles } from './helpers.ts';
import { hideCreatures } from './view-variant.ts';

const project = await Project.open(new MemoryFiles(exampleFiles()));

/** The scenario a ruleset is tried on. D&D's first is its longest by far. */
const scenarioOf = (ruleset: string): string => (ruleset === 'dnd-5e-2024' ? '@worg-vs-scout' : project.variants(ruleset).find((held) => held.base)!.id);

/** Seed 1 of a shipped scenario, stepped once: its log, and each decision where the state drawn isn't `match.agentView`. */
const stepped = new Map<string, { compiled: Compiled; log: GameEvent[]; decisions: number; differ: number[] }>();
function step(ruleset: string, variant: string) {
  let found = stepped.get(`${ruleset}/${variant}`);
  if (found) return found;
  const compiled = compiledOf(project, ruleset, variant);
  const match = new Match(compiled.registry, compiled.scenario, 1);
  const seats = compiled.seats();
  const differ: number[] = [];
  let decisions = 0;
  for (let decision = match.advance(); decision; decision = match.advance()) {
    // As text: `toEqual` over a whole state at every decision is slow.
    if (JSON.stringify(viewFor(compiled, match.state, decision.agent)) !== JSON.stringify(match.agentView(decision.agent))) differ.push(decisions);
    decisions += 1;
    match.step(seats);
  }
  stepped.set(`${ruleset}/${variant}`, found = { compiled, log: match.log, decisions, differ });
  return found;
}

test.each(project.rulesets())('%s: the state drawn for the deciding agent equals match.agentView of it', (ruleset) => {
  const { decisions, differ } = step(ruleset, scenarioOf(ruleset));
  expect(decisions).toBeGreaterThan(0);
  expect(differ).toEqual([]);
});

/** A match to look at: a shipped one, or one of another project's. */
function watch(ruleset: string, variant = scenarioOf(ruleset), from = project) {
  const { compiled, log } = from === project ? step(ruleset, variant) : ((held: Compiled) => ({ compiled: held, log: play(held, 1).log }))(compiledOf(from, ruleset, variant));
  const cache = new StateCache(log);
  const rows = new StateCache(log);
  const look = () => bindPresentation(from.doc<PresentationDoc>(`studio/presentation/${ruleset}/default.yaml`), compiled);
  const presentation = look();
  const tree = buildTree(log, 1 + compiled.scenario.setup.length);
  /** A row's text as `agent` may read it, or as it is. */
  const row = (entry: GameEvent, agent?: string, cursor = log.length) => textOf(sentenceOf(entry, {
    registry: compiled.registry, presentation, tree, stateAt: (count) => rows.at(count),
    ...(agent === undefined ? {} : {
      unseen: (one: GameEvent) => unseenIn(compiled, tree, one, (count) => rows.at(count), agent),
      secret: entry.seq < cursor ? undefined : secretCards(compiled.registry, viewFor(compiled, cache.at(cursor), agent), cache.at(cursor)),
    }),
  }));
  const unseen = (entry: GameEvent, agent: string) => unseenIn(compiled, tree, entry, (count) => rows.at(count), agent);
  return { compiled, log, cache, presentation, look, row, unseen };
}

const items = (presentation: Presentation, state: Parameters<Presentation['layout']>[0], name: string) =>
  presentation.layout(state).find(({ instrument }) => instrument.name === name)!.items;

const SUITS = ['♣', '♦', '♥', '♠'];
const faceOf = (card: number) => `${['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'][Math.floor(card / 4)]}${SUITS[card % 4]}`;

test('harbor as red: blue’s sea has red’s shots and no ship, and red’s sea its fleet and no shot', () => {
  const { compiled, log, cache, presentation } = watch('battleship', '@harbor');
  const end = cache.at(log.length);
  const red = Object.entries(end.entities).find(([, entity]) => entity.kind === 'player' && entity.fields.seat === 'red')![0];
  const view = viewFor(compiled, end, red);
  const on = (name: string, board: string) => items(presentation, view, name).filter((item) => item.board === board).length;
  expect(on('fleet', 'red')).toBeGreaterThan(0);
  expect(on('fleet', 'blue')).toBe(0);
  expect(on('shots', 'blue')).toBeGreaterThan(0);
  expect(on('shots', 'red')).toBe(0);
  // Everything still has both.
  expect(items(presentation, end, 'shots').filter((item) => item.board === 'red').length).toBeGreaterThan(0);
});

// What each look calls the hand it holds back.
describe.each([
  { ruleset: 'holdem', field: 'hole', instrument: 'hole' },
  { ruleset: 'seven-card-stud', field: 'down', instrument: 'down' },
  { ruleset: 'gin-rummy', field: 'hand', instrument: 'hand' },
  { ruleset: 'spades', field: 'cards', instrument: 'hand' },
])('$ruleset as one player', ({ ruleset, field, instrument }) => {
  test('draws the others’ cards face down, and no log row names one', () => {
    const { compiled, log, cache, presentation, row, unseen } = watch(ruleset);
    const players = Object.entries(cache.at(log.length).entities).filter(([, entity]) => entity.kind === 'player').map(([id]) => id);
    const [me] = players;
    let downs = 0;
    for (const seq of decisionsOf(log).slice(0, 60)) {
      const truth = cache.at(seq);
      const view = viewFor(compiled, truth, me);
      for (const item of items(presentation, view, instrument) as CardsItem[]) {
        if (!hiddenField(view, item.entity!, field)) continue;
        downs += 1;
        expect([item.back, item.faces, item.unknown]).toEqual([true, [{}], true]);
      }
      expect(JSON.stringify(presentation.layout(view))).not.toContain('could not');
    }
    expect(downs).toBeGreaterThan(0);
    // A card in another's hand, unseen then, is named by no row up to there.
    for (const seq of decisionsOf(log).slice(0, 12)) {
      const truth = cache.at(seq);
      const view = viewFor(compiled, truth, me);
      const secret = players.filter((id) => hiddenField(view, id, field)).flatMap((id) => truth.entities[id].fields[field] as number[]).map(faceOf);
      // Rows past the cursor too: the log lists the whole match.
      const said = log.filter((entry) => !((entry.t === 'observe' || entry.t === 'withdraw' || entry.t === 'memory') && entry.agent !== me))
        .map((entry) => row(entry, me, seq)).join('\n');
      // The top of the pile, and a card played or laid down, everyone has seen.
      const open = JSON.stringify([view.game, view.entities]);
      for (const card of new Set(secret)) {
        if (!open.includes(card)) expect(said.includes(card), `${card} before entry ${seq}: ${said.split('\n').find((line) => line.includes(card))}`).toBe(false);
      }
    }
    expect(log.some((entry) => unseen(entry, me).beyond)).toBe(true);
  });
});

test('a view raises no note, and leaves none that would hide a real one', () => {
  for (const ruleset of project.rulesets()) {
    const { compiled, log, cache, look } = watch(ruleset);
    const presentation = look();
    const noted: string[] = [];
    presentation.onNote = (note) => noted.push(`${note.path} ${note.message}`);
    for (const seq of decisionsOf(log).filter((_, index) => index % 10 === 0)) {
      const truth = cache.at(seq);
      const view = viewFor(compiled, truth, (log[seq] as { agent: string }).agent);
      for (const { items: laid } of presentation.layout(view)) for (const item of laid) if (item.entity) presentation.tracked(view, item.entity);
    }
    expect(noted, ruleset).toEqual([]);
  }
});

test('the private fields of the shipped rulesets that no `visible` hides are these', () => {
  const found = Object.fromEntries(project.rulesets().map((ruleset) => {
    const { registry } = step(ruleset, scenarioOf(ruleset)).compiled;
    return [ruleset, [...registry.kinds.values()].flatMap((kind) => [...kind.fields.keys()].filter((field) => leaks(registry, kind.name, field)).map((field) => `${kind.name}.${field}`))];
  }));
  const { 'dnd-5e-2024': dnd, ...others } = found;
  // D&D declares no `visible`, so every private field of its is one.
  expect(dnd.length).toBeGreaterThan(400);
  expect(Object.fromEntries(Object.entries(others).filter(([, fields]) => fields.length > 0))).toEqual({
    holdem: ['player.actedCount'], junkyard: ['part.drives'], spades: ['player.told'],
  });
});

test('one cursor and agent give one view, so that a page that selects it settles', () => {
  const { compiled, cache } = watch('spades');
  const truth = cache.at(40);
  const agent = Object.entries(truth.entities).find(([, entity]) => entity.kind === 'player')![0];
  expect(viewFor(compiled, truth, agent)).toBe(viewFor(compiled, truth, agent));
  expect(viewFor(compiled, truth, agent)).not.toBe(truth);
});

test('a creature out of sight in a D&D match is absent from the view, and the log marks an entry about it', async () => {
  const hiding = await Project.open(new MemoryFiles(hideCreatures(exampleFiles())));
  const { compiled, log, cache, presentation, unseen } = watch('dnd-5e-2024', '@worg-vs-scout', hiding);
  let found: { seq: number; agent: string; other: string } | undefined;
  for (const seq of decisionsOf(log)) {
    const truth = cache.at(seq);
    const agent = (log[seq] as { agent: string }).agent;
    const view = viewFor(compiled, truth, agent);
    const other = Object.entries(truth.entities).find(([id, entity]) => entity.kind === 'creature' && !view.entities[id])?.[0];
    if (other) {
      found = { seq, agent, other };
      break;
    }
  }
  expect(found).toBeDefined();
  const { seq, agent, other } = found!;
  const view = viewFor(compiled, cache.at(seq), agent);
  const drawn = presentation.layout(view).flatMap(({ items: laid }) => laid.map((item) => item.entity));
  expect(drawn).toContain(agent);
  expect(drawn).not.toContain(other);
  expect(log.some((entry) => entry.t === 'set' && entry.id === other && unseen(entry, agent).beyond)).toBe(true);
});

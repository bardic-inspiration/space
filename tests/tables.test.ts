// Card tables and piece games (`docs/board.md`): the `table` form, a counted
// pile face down, chess symbols, and the looks of five games.

import { beforeAll, describe, expect, test } from 'vitest';
import type { SpaceMap, State } from '../src/core.ts';
import { play } from '../src/engine/session.ts';
import type { CardsItem } from '../src/forms/cards.ts';
import { ICONS } from '../src/forms/icons.ts';
import type { TokenItem } from '../src/forms/token.ts';
import { decisionsOf, StateCache } from '../src/log/cursor.ts';
import { buildTree } from '../src/log/tree.ts';
import { bindPresentation, type Presentation } from '../src/present/presentation.ts';
import { sentenceOf, textOf, titleOf } from '../src/present/sentences.ts';
import type { ItemBase, PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import { checkDoc } from '../src/project/schemas.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const GAMES = { chess: 'standard', 'international-draughts': 'standard', spades: 'partnership', 'gin-rummy': 'to-100', 'seven-card-stud': 'six-handed' };
type Game = keyof typeof GAMES;

const lookOfGame = (ruleset: Game) => project.doc<PresentationDoc>(`studio/presentation/${ruleset}/default.yaml`)!;
const played = (ruleset: Game, doc: PresentationDoc = lookOfGame(ruleset)) => {
  const compiled = compiledOf(project, ruleset, `@${GAMES[ruleset]}`);
  const { log } = play(compiled, 1);
  return { compiled, log, cache: new StateCache(log), presentation: bindPresentation(doc, compiled) };
};
type Match = ReturnType<typeof played>;
const laid = (presentation: Presentation, state: State) => presentation.layout(state).flatMap(({ instrument, items }) => (instrument.form.role === 'component' ? items : []));
const named = <T = CardsItem>(items: ItemBase[], name: string) => items.filter((item) => item.instrument === name) as T[];

/** Every card list an entity or the match holds, by where its look draws it. */
function holdings(ruleset: Game, state: State): { at: string; cards: number }[] {
  const of = (kind: string) => Object.entries(state.entities).filter(([, entity]) => entity.kind === kind);
  const list = (value: unknown) => (value as number[] | undefined)?.length ?? 0;
  const held = (name: string, kind: string, field: string) => of(kind).map(([id, entity]) => ({ at: `${name}:${id}`, cards: list(entity.fields[field]) }));
  if (ruleset === 'spades') {
    return [...held('hand', 'player', 'cards'), ...held('passing', 'player', 'passing'),
      ...of('player').map(([id, entity]) => ({ at: `played:${id}`, cards: Number(entity.fields.played) >= 0 ? 1 : 0 })),
      { at: 'deck:', cards: list(state.game.deck) }];
  }
  if (ruleset === 'gin-rummy') {
    return [...held('hand', 'player', 'hand'), ...of('meld').map(([, entity], index) => ({ at: `meld-${index + 1}:`, cards: list(entity.fields.cards) })),
      { at: 'stock:', cards: list(state.game.stock) }, { at: 'pile:', cards: Math.min(1, list(state.game.discard)) }];
  }
  return [...held('down', 'player', 'down'), ...held('up', 'player', 'up'), { at: 'deck:', cards: list(state.game.deck) }, { at: 'community:', cards: list(state.game.board) }];
}

describe.each(Object.keys(GAMES) as Game[])('%s', (ruleset) => {
  let match: Match;
  let states: State[];
  beforeAll(() => {
    match = played(ruleset);
    states = decisionsOf(match.log).map((seq) => match.cache.at(seq));
  }, 60_000);

  test('has a look that binds with no issue', () => {
    expect(checkDoc('presentation', lookOfGame(ruleset))).toEqual([]);
    expect(match.presentation.issues).toEqual([]);
  });

  test('puts everything the state holds at a place, at every decision of seed 1', () => {
    expect(states.length).toBeGreaterThan(40);
    const cards = ['spades', 'gin-rummy', 'seven-card-stud'].includes(ruleset);
    for (const state of states) {
      const items = laid(match.presentation, state);
      expect(items.filter((item) => !item.point)).toEqual([]);
      if (!cards) {
        const pieces = Object.keys(state.entities).filter((id) => state.entities[id].kind === 'piece');
        expect(named(items, 'piece').map((item) => item.entity)).toEqual(pieces);
        continue;
      }
      for (const { at, cards: count } of holdings(ruleset, state)) {
        if (count === 0) continue;
        const item = items.find((candidate) => candidate.key === at) as CardsItem | undefined;
        expect(item?.count ?? item?.faces.length, at).toBe(count);
      }
    }
    expect(match.presentation.issues).toEqual([]);
  });

  // Draughts has no turn marker (#69): neither its players nor its globals say
  // whose turn it is, and it reports a capture only when there is one.
  test('marks who is to decide, and no one else, where the state says who', () => {
    if (ruleset === 'international-draughts') {
      expect(Object.keys(lookOfGame(ruleset).instruments!)).not.toContain('turn');
      expect([...match.compiled.registry.globals.keys()]).not.toContain('turn');
      return;
    }
    for (const [index, state] of states.entries()) {
      const entry = match.log[decisionsOf(match.log)[index]] as { agent: string; intent: string };
      // A hand is laid down and laid off out of turn, and a passed card may be the partner's.
      if (['arrange', 'layOff', 'stand', 'acceptDraw', 'declineDraw', 'pass'].includes(entry.intent) && !(ruleset === 'gin-rummy' && entry.intent === 'pass')) continue;
      const marked = named(laid(match.presentation, state), 'turn').filter((item) => item.faces.some((face) => ['move', 'turn', 'to act'].includes(face.text!)));
      expect(marked.map((item) => item.entity), `${entry.intent} at decision ${index}`).toEqual([entry.agent]);
    }
  });

  test('has a section for each hand, or none where the game has no hands', () => {
    const { presentation, compiled, log, cache } = match;
    const stateAt = (count: number) => cache.at(count);
    const openers = presentation.sections.map((section) => ({ on: section.on, title: (entry: Parameters<typeof titleOf>[1]) => titleOf(section.title, entry, { registry: compiled.registry, presentation, stateAt }) }));
    const titles = buildTree(log, 1 + compiled.scenario.setup.length, openers).sections.map((section) => section.title);
    const hands = Number(cache.at(log.length).game.hand ?? 0);
    expect(titles).toEqual(Array.from({ length: hands }, (_, index) => `Hand ${index + 1}`));
  });

  test('reads every intent of seed 1 as a sentence', () => {
    const { presentation, compiled, log, cache } = match;
    expect([...compiled.registry.intents.keys()].filter((name) => !presentation.sentences.intent.has(name))).toEqual([]);
    const tree = buildTree(log, 1 + compiled.scenario.setup.length);
    for (const seq of decisionsOf(log)) {
      const entry = log[seq] as { params: Record<string, unknown> };
      const text = textOf(sentenceOf(log[seq], { registry: compiled.registry, presentation, tree, stateAt: (count) => cache.at(count) }));
      expect(text).not.toMatch(/undefined|null|\bcard \d|: (move|play|step|capture|discard|knock|raise)\b/);
      // A card is its rank and suit, never its number.
      if (typeof entry.params.card === 'number') expect(text).toMatch(/(10|[2-9JQKA])[♣♦♥♠]/);
    }
  });
});

test('a chess piece shows its symbol, and a pawn that promotes changes it', () => {
  const { log, cache, presentation } = played('chess');
  const at = log.findIndex((entry) => entry.t === 'set' && entry.field === 'type');
  const { id } = log[at] as { id: string };
  const icon = (count: number) => named<TokenItem>(laid(presentation, cache.at(count)), 'piece').find((item) => item.entity === id)!.icon;
  expect(icon(at)).toBe('pawn');
  expect(['queen', 'rook', 'bishop', 'knight']).toContain(icon(at + 1));
  const first = named<TokenItem>(laid(presentation, cache.at(log.length - log.length + 40)), 'piece');
  expect(new Set(first.map((item) => item.icon))).toEqual(new Set(['king', 'queen', 'rook', 'bishop', 'knight', 'pawn']));
  for (const name of ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn', 'crown']) expect(ICONS).toHaveProperty(name);
});

test("gin's stock is face down with its count", () => {
  const { log, cache, presentation } = played('gin-rummy');
  for (const seq of decisionsOf(log)) {
    const state = cache.at(seq);
    const [stock] = named(laid(presentation, state), 'stock');
    expect([stock.back, stock.count, stock.faces]).toEqual([true, (state.game.stock as number[]).length, []]);
  }
});

describe('a table', () => {
  const stageOf = (match: Match) => match.presentation.stage(match.compiled.scenario.mapAt(match.cache.at(match.log.length)))!;
  const withTable = (ruleset: Game, table: Record<string, unknown>) => {
    const doc = structuredClone(lookOfGame(ruleset));
    doc.instruments = { table: { form: 'table', ...table } };
    return played(ruleset, doc);
  };

  test('with a size and places gives stud a board', () => {
    const match = withTable('seven-card-stud', { size: [12, 8], places: { chair0: { at: [6, 0.5] } } });
    expect(match.presentation.issues).toEqual([]);
    expect(stageOf(match)).toMatchObject({ grid: 'none', width: 12, height: 8, places: { chair0: { x: 6, y: 0.5 } } });
    expect(match.presentation.stage(undefined)).toBe(stageOf(match));
  });

  test('with places alone adds to spades’ map, and the map’s own position stands', () => {
    const match = withTable('spades', { places: { table: { at: [0, 0] }, chair0: { at: [6, 0.5] } } });
    expect(match.presentation.issues).toEqual([]);
    const map = match.compiled.scenario.mapAt(match.cache.at(match.log.length)) as SpaceMap;
    const stage = stageOf(match);
    expect(stage).toMatchObject({ width: map.width, height: map.height });
    expect(stage.places.table).toEqual(map.places.table);
    expect(stage.places.chair0).toEqual({ x: 6, y: 0.5 });
    // One map for one map, so that the ground is drawn once.
    expect(match.presentation.stage(map)).toBe(stage);
    expect(match.presentation.stage(stage)).toBe(stage);
  });

  test('for a ruleset with a grid is an issue, and the map stands', () => {
    const match = withTable('chess', { size: [12, 8] });
    expect(match.presentation.issues.map((issue) => issue.path)).toEqual(['instruments.table']);
    expect(match.presentation.container!.form.id).toBe('map');
  });

  test.each([
    ['seven-card-stud', {}, 'instruments.table.size'],
    ['seven-card-stud', { size: [12, 8], places: { nowhere: { label: 'x' } } }, 'instruments.table.places.nowhere'],
    ['spades', { size: [12, 8] }, 'instruments.table.size'],
  ] as const)('refuses what it cannot draw: %s %j', (ruleset, table, path) => {
    expect(withTable(ruleset, table).presentation.issues.map((issue) => issue.path)).toContain(path);
  });

  test('a count without `back` is an issue', () => {
    const doc = structuredClone(lookOfGame('gin-rummy'));
    delete doc.instruments!.stock.back;
    expect(played('gin-rummy', doc).presentation.issues.map((issue) => issue.path)).toEqual(['instruments.stock.count']);
  });
});

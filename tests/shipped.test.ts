// Every shipped look over seed 1 of every scenario, each match played once. A
// look never takes the page down (`docs/board.md`): it is laid out on the
// states a match and an agent's view give. It draws what has a place, and tells
// the colors of its legend apart (`docs/examples.md`).

import { describe, expect, test } from 'vitest';
import { agentViewOf, showType, type State } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import type { CardsItem } from '../src/forms/cards.ts';
import { legendOf, type BoundMap } from '../src/forms/map.ts';
import { decisionsOf, StateCache } from '../src/log/cursor.ts';
import { bindPresentation, defaultInstruments, type Presentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { baseId, Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

/** What the board and the tokens' readouts ask of a look for one state. */
function draw(presentation: Presentation, state: State): void {
  for (const { items } of presentation.layout(state)) {
    for (const item of items) if (item.entity) presentation.tracked(state, item.entity);
  }
}

/** Every entry of a short match; of a long one the first 40, the last, and about 100 between. */
function sampled(length: number): number[] {
  const step = Math.max(1, Math.ceil((length - 40) / 100));
  const counts = Array.from({ length: length + 1 }, (_, count) => count);
  return counts.filter((count) => count < 40 || count === length || count % step === 0);
}

/** Kinds that have a place and that a ruleset's looks leave off the board on purpose, with why. */
const LEFT_OUT: Record<string, Record<string, string>> = {
  'dnd-5e-2024': {
    effect: 'a condition or a bonus on a creature: its one cell, `home`, is a place a prison spell remembers, and the creature is drawn where it is',
    ongoing: 'a spell in effect is not a thing that stands somewhere: what it does to the ground shows in the map\'s layers',
  },
};

/**
 * How close two colors of one legend may be, as their distance in OKLab times
 * 100. D&D's stairs (#c9722e) and raiders (#c2762c) were 1.5 apart, and the
 * closest pair told apart at a glance, monsters and ladder, is 8.9.
 */
const TOO_CLOSE = 8;

function oklab(hex: string): number[] {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const apart = (a: string, b: string) => Math.hypot(...oklab(a).map((value, index) => value - oklab(b)[index])) * 100;

/** Whether an entity has a place: a cell, or a list of them, that says more than the field's default. */
function placed(compiled: Compiled, entity: State['entities'][string]): boolean {
  return [...compiled.registry.kinds.get(entity.kind)!.fields.values()].some((field) => {
    const value = entity.fields[field.name];
    return ['cell', 'list<cell>'].includes(showType(field.type)) && value != null && !(Array.isArray(value) && value.length === 0)
      && JSON.stringify(value) !== JSON.stringify(field.default);
  });
}

/** The legend's entries, as the board lists them: the colors its pieces are told apart by, then the ground's. */
function legend(presentation: Presentation, state: State): [string, string][] {
  const frame = presentation.frame(state);
  const sides = presentation.components.flatMap(({ bound }) => {
    const by = bound.doc.color;
    if (!by || typeof by === 'string') return [];
    const values = new Set(Object.values(state.entities).filter((entity) => entity.kind === bound.of).map((entity) => entity.fields[by.by]));
    return [...values].map((value): [string, string] => [String(value), frame.colorBy(by.by, value)]);
  });
  const ground = presentation.container && frame.map ? legendOf(presentation.container.bound as BoundMap, frame.map) : [];
  return [...sides, ...ground.map(({ layer, value, look }): [string, string] => [`${layer} ${value}`, look.color])];
}

const rulesets = project.rulesets().flatMap((ruleset) => {
  const looks = project.under(`studio/presentation/${ruleset}`);
  return looks.length === 0 ? [] : [{ ruleset, looks }];
});
const scenarios = rulesets.flatMap(({ ruleset, looks }) => project.variants(ruleset).filter((variant) => variant.base).map((variant) => ({ ruleset, variant: variant.id, looks })));

test('there are scenarios with looks to lay out, and every scenario is one of them', () => {
  expect(scenarios.length).toBeGreaterThan(10);
  for (const { ruleset } of rulesets) {
    expect(scenarios.filter((held) => held.ruleset === ruleset).map((held) => held.variant).sort()).toEqual(project.ids(ruleset, undefined, 'scenarios').map(baseId).sort());
  }
});

describe.each(rulesets.flatMap(({ ruleset, looks }) => looks.map((path) => ({ ruleset, path }))))('$path', ({ ruleset, path }) => {
  test('draws every kind that no look at all would, or says why not', () => {
    const doc = project.doc<PresentationDoc>(path)!;
    const compiled = compiledOf(project, ruleset, baseId(project.ids(ruleset, undefined, 'scenarios')[0]));
    const drawn = Object.values(doc.instruments ?? defaultInstruments(compiled.registry)).map((instrument) => instrument.of);
    const unlooked = Object.values(defaultInstruments(compiled.registry)).flatMap((instrument) => instrument.of ?? []);
    expect(unlooked.filter((kind) => !drawn.includes(kind) && !(kind in (LEFT_OUT[ruleset] ?? {})))).toEqual([]);
  });
});

/** The match from the first entry to the last, with no error and nothing noted. */
function stands(presentation: Presentation, cache: StateCache): void {
  for (const count of sampled(cache.log.length)) expect(() => draw(presentation, cache.at(count)), `entry ${count}`).not.toThrow();
  expect(presentation.issues).toEqual([]);
  expect(presentation.notes).toEqual([]);
}

/** What the deciding agent may know, at every tenth decision. */
function standsForAgents(presentation: Presentation, compiled: Compiled, cache: StateCache): void {
  for (const seq of decisionsOf(cache.log).filter((_, index) => index % 10 === 0)) {
    const { agent } = cache.log[seq] as { agent: string };
    const view = agentViewOf(compiled.registry, cache.at(seq), compiled.scenario.world, agent);
    expect(() => draw(presentation, view), `decision at ${seq}`).not.toThrow();
  }
  expect(presentation.issues).toEqual([]);
}

/** Every tenth entry: what has a place is drawn, and the legend's colors are told apart. */
function draws(presentation: Presentation, compiled: Compiled, cache: StateCache, left: Record<string, string>): void {
  const missing = new Set<string>();
  const close = new Set<string>();
  for (let count = 10; count <= cache.log.length; count += 10) {
    const state = cache.at(count);
    const there = Object.entries(state.entities).filter(([, entity]) => placed(compiled, entity) && !(entity.kind in left));
    // A look with nothing to place is not laid out: a card table's waits for its globals.
    if (there.length > 0) {
      const drawn = new Set(presentation.layout(state).flatMap(({ items }) => items.map((item) => item.entity)));
      for (const [id, entity] of there) if (!drawn.has(id)) missing.add(`${entity.kind} ${id}`);
    }
    const entries = legend(presentation, state);
    for (const [index, [name, color]] of entries.entries()) {
      for (const [other, its] of entries.slice(index + 1)) if (apart(color, its) < TOO_CLOSE) close.add(`${name} ${color} and ${other} ${its}`);
    }
  }
  expect([...missing]).toEqual([]);
  expect([...close]).toEqual([]);
}

test.each(scenarios)('$ruleset $variant: its looks stand, and draw what is there', ({ ruleset, variant, looks }) => {
  const compiled = compiledOf(project, ruleset, variant);
  const cache = new StateCache(play(compiled, 1).log);
  for (const path of looks) {
    const bound = () => bindPresentation(project.doc<PresentationDoc>(path)!, compiled);
    stands(bound(), cache);
    standsForAgents(bound(), compiled, cache);
    draws(bound(), compiled, cache, LEFT_OUT[ruleset] ?? {});
  }
});

describe('a look of one’s own', () => {
  // Each reads past the end of a list, which compiles and can't be worked out.
  const never = '[0][5]';
  const doc: PresentationDoc = {
    format: 1,
    presentation: { ruleset: 'chess' },
    instruments: {
      board: { form: 'map' },
      dimmed: { form: 'token', of: 'piece', at: 'self.pos', dim: `${never} == 0` },
      sized: { form: 'token', of: 'piece', at: 'self.pos', size: never },
      placed: { form: 'token', of: 'piece', at: '[cell(0, 0)][5]' },
      pile: { form: 'chips', at: { cell: 'cell(0, 0)' }, count: never },
      stack: { form: 'cards', at: { cell: 'cell(0, 0)' }, back: true, count: never },
      hand: { form: 'cards', at: { cell: 'cell(0, 0)' }, cards: '[[0]][5]' },
      worded: { form: 'cards', at: { cell: 'cell(0, 0)' }, cards: '[1]', face: { text: `string(${never})` } },
      ranked: { form: 'cards', at: { cell: 'cell(0, 0)' }, cards: '[1]', face: { rank: never, suit: never } },
    },
    tracked: { piece: { default: [{ label: 'x', value: never, max: never, display: 'bar' }] } },
  };

  test('leaves what can’t be worked out undrawn or unknown', () => {
    const compiled = compiledOf(project, 'chess', '@standard');
    const presentation = bindPresentation(doc, compiled);
    expect(presentation.issues).toEqual([]);
    const state = new StateCache(play(compiled, 1).log).at(1 + compiled.scenario.setup.length);
    const items = Object.fromEntries(presentation.layout(state).map(({ instrument, items }) => [instrument.name, items]));
    const pieces = items.dimmed.length;
    expect(pieces).toBe(32);
    expect(items.dimmed.every((item) => !item.dim && item.point)).toBe(true);
    expect(items.sized.length).toBe(pieces);
    expect(items.placed.every((item) => !item.point)).toBe(true);
    for (const name of ['pile', 'stack', 'hand']) expect(items[name], name).toEqual([]);
    expect((items.worded[0] as CardsItem).faces).toEqual([{ text: '?' }]);
    expect((items.ranked[0] as CardsItem).faces).toEqual([{ rank: '?', suit: '?' }]);
    expect(presentation.tracked(state, items.dimmed[0].entity!)[0].text).toBe('—');
  });

  test('notes each expression that can’t be worked out, once, with core’s reason and the entry, and no issue', () => {
    const compiled = compiledOf(project, 'chess', '@standard');
    const presentation = bindPresentation(doc, compiled);
    const told: string[] = [];
    presentation.onNote = (note) => told.push(note.path);
    const cache = new StateCache(play(compiled, 1).log);
    const start = 1 + compiled.scenario.setup.length;
    for (const count of [start, start + 1]) draw(presentation, cache.at(count));
    expect(presentation.issues).toEqual([]);
    expect(told).toEqual(presentation.notes.map((note) => note.path));
    expect(new Set(told).size).toBe(told.length);
    expect(told).toContain('instruments.placed.at');
    expect(told).toContain('instruments.ranked.face.rank');
    expect(presentation.notes[0].message).toMatch(new RegExp(`^could not be worked out at entry ${start}, and shows as unknown: .+`));
  });

  test('notes nothing before setup has run, when a global may not be there yet', () => {
    const compiled = compiledOf(project, 'chess', '@standard');
    const presentation = bindPresentation(doc, compiled);
    const cache = new StateCache(play(compiled, 1).log);
    for (let count = 0; count <= compiled.scenario.setup.length; count++) draw(presentation, cache.at(count));
    expect(presentation.notes).toEqual([]);
  });

  test('leaves a stored flag that is unknown unknown when it is negated', () => {
    const compiled = compiledOf(project, 'chess', '@standard');
    const state = structuredClone(new StateCache(play(compiled, 1).log).at(1 + compiled.scenario.setup.length));
    for (const entity of Object.values(state.entities)) delete entity.fields.moved;
    // The first is read straight from the state, the second evaluated.
    for (const dim of ['!self.moved', '(!self.moved)']) {
      const presentation = bindPresentation({ ...doc, instruments: { piece: { form: 'token', of: 'piece', at: 'self.pos', dim } } }, compiled);
      expect(presentation.issues).toEqual([]);
      const pieces = presentation.layout(state).find(({ instrument }) => instrument.name === 'piece')!.items;
      expect(pieces.length).toBe(32);
      expect(pieces.filter((item) => item.dim), dim).toEqual([]);
    }
  });

  test('puts what has an unknown board on none, with no issue', () => {
    const compiled = compiledOf(project, 'battleship', project.variants('battleship')[0].id);
    const presentation = bindPresentation({
      format: 1,
      presentation: { ruleset: 'battleship' },
      boards: { red: 'Red', blue: 'Blue' },
      instruments: {
        sea: { form: 'map' },
        fleet: { form: 'area', of: 'ship', cells: 'self.cells', board: `["red"][5]` },
        shots: { form: 'mark', report: 'shot', at: 'at', board: `["red"][5]`, glyph: 'dot' },
      },
    }, compiled);
    const { log } = play(compiled, 1);
    const laid = presentation.layout(new StateCache(log).at(log.length));
    expect(laid.filter(({ instrument }) => instrument.name !== 'sea').flatMap(({ items }) => items)).toEqual([]);
    expect(presentation.issues).toEqual([]);
  });

  test('still reports an expression that names what isn’t there', () => {
    const compiled = compiledOf(project, 'chess', '@standard');
    const { issues } = bindPresentation({ ...doc, instruments: { piece: { form: 'token', of: 'piece', at: 'self.pos', dim: 'self.nowhere' } } }, compiled);
    expect(issues.map((issue) => issue.path)).toEqual(['instruments.piece.dim']);
  });
});

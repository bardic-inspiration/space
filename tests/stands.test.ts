// A look never takes the page down (`docs/board.md`): every shipped look is
// laid out on the states a match and an agent's view give, and an expression
// that can't be worked out leaves its instrument undrawn or unknown.

import { describe, expect, test } from 'vitest';
import { agentViewOf, type State } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import type { CardsItem } from '../src/forms/cards.ts';
import { decisionsOf, StateCache } from '../src/log/cursor.ts';
import { bindPresentation, type Presentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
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

const scenarios = project.rulesets().flatMap((ruleset) => {
  const looks = project.under(`studio/presentation/${ruleset}`);
  return looks.length === 0 ? [] : project.variants(ruleset).filter((variant) => variant.base).map((variant) => ({ ruleset, variant: variant.id, looks }));
});

test('there are scenarios with looks to lay out', () => expect(scenarios.length).toBeGreaterThan(10));

describe.each(scenarios)('$ruleset $variant', ({ ruleset, variant, looks }) => {
  let held: { compiled: Compiled; cache: StateCache } | undefined;
  const match = () => {
    if (held) return held;
    const compiled = compiledOf(project, ruleset, variant);
    return (held = { compiled, cache: new StateCache(play(compiled, 1).log) });
  };
  const bound = (path: string) => bindPresentation(project.doc<PresentationDoc>(path)!, match().compiled);

  test.each(looks)('%s lays out from the first entry to the last', (path) => {
    const presentation = bound(path);
    const { cache } = match();
    for (const count of sampled(cache.log.length)) expect(() => draw(presentation, cache.at(count)), `entry ${count}`).not.toThrow();
    expect(presentation.issues).toEqual([]);
  });

  test.each(looks)('%s lays out what the deciding agent may know', (path) => {
    const presentation = bound(path);
    const { compiled, cache } = match();
    for (const seq of decisionsOf(cache.log).filter((_, index) => index % 10 === 0)) {
      const { agent } = cache.log[seq] as { agent: string };
      const view = agentViewOf(compiled.registry, cache.at(seq), compiled.scenario.world, agent);
      expect(() => draw(presentation, view), `decision at ${seq}`).not.toThrow();
    }
    expect(presentation.issues).toEqual([]);
  });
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

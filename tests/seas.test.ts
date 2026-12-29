// Battleship as two seas (`docs/board.md`): the `area` and `mark` forms and
// the `boards` key.

import { describe, expect, test } from 'vitest';
import type { State } from '../src/core.ts';
import { play } from '../src/engine/session.ts';
import { shapeOf, type AreaItem } from '../src/forms/area.ts';
import type { MarkItem } from '../src/forms/mark.ts';
import { StateCache } from '../src/log/cursor.ts';
import { bindPresentation, defaultInstruments, type Presentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import { checkDoc } from '../src/project/schemas.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const path = 'studio/presentation/battleship/default.yaml';
const look = project.doc<PresentationDoc>(path)!;

const played = (scenario: string) => {
  const compiled = compiledOf(project, 'battleship', `@${scenario}`);
  const match = play(compiled, 1);
  return { compiled, log: match.log, cache: new StateCache(match.log) };
};
const bound = (compiled: ReturnType<typeof compiledOf>, doc: PresentationDoc = look) => bindPresentation(doc, compiled);
const itemsOf = <T>(presentation: Presentation, state: State, name: string) =>
  presentation.layout(state).find(({ instrument }) => instrument.name === name)!.items as T[];
const fleet = (presentation: Presentation, state: State) => itemsOf<AreaItem>(presentation, state, 'fleet');
const shots = (presentation: Presentation, state: State) => itemsOf<MarkItem>(presentation, state, 'shots');
const covers = (ship: AreaItem, mark: MarkItem) => ship.board === mark.board && ship.cells.some((cell) => cell.x === mark.point!.x && cell.y === mark.point!.y);

test('the look binds with no issue', () => {
  expect(checkDoc('presentation', look)).toEqual([]);
  const { compiled } = played('harbor');
  const presentation = bound(compiled);
  expect(presentation.issues).toEqual([]);
  expect(presentation.boards).toEqual([{ key: 'red', title: "Red's sea" }, { key: 'blue', title: "Blue's sea" }]);
});

describe.each(['harbor', 'coast'])('%s, seed 1', (scenario) => {
  const { compiled, log, cache } = played(scenario);
  const presentation = bound(compiled);
  const end = cache.at(log.length);

  test('each sea holds three ships, and a mark for each report the other player holds', () => {
    for (const [sea, other] of [['red', 'blue'], ['blue', 'red']]) {
      const ships = fleet(presentation, end).filter((ship) => ship.board === sea);
      expect(ships.map((ship) => end.entities[ship.entity!].fields.owner)).toEqual([sea, sea, sea]);
      const agent = Object.keys(end.entities).find((id) => end.entities[id].fields.seat === other)!;
      const told = Object.values(end.experience[agent].shot).map((held) => held.current!.fields);
      const marks = shots(presentation, end).filter((mark) => mark.board === sea);
      expect(marks.map((mark) => [mark.point!.x - 0.5, mark.point!.y - 0.5, mark.glyph]).sort())
        .toEqual(told.map(({ at, hit }) => [(at as { x: number }).x, (at as { y: number }).y, hit ? 'cross' : 'dot']).sort());
      expect(marks.length).toBeGreaterThan(0);
    }
    expect(presentation.issues).toEqual([]);
  });

  test('every cross lies on a ship of its sea, and no dot does', () => {
    const ships = fleet(presentation, end);
    const glyphs = new Set<string>();
    for (const mark of shots(presentation, end)) {
      glyphs.add(mark.glyph);
      expect(ships.some((ship) => covers(ship, mark))).toBe(mark.glyph === 'cross');
    }
    expect([...glyphs].sort()).toEqual(['cross', 'dot']);
  });

  test('a ship is dimmed from the entry that sinks it, and rewinding takes marks away', () => {
    let sunk = 0;
    let before = 0;
    for (let cursor = 1; cursor <= log.length; cursor++) {
      const state = cache.at(cursor);
      for (const ship of fleet(presentation, state)) {
        const entity = state.entities[ship.entity!].fields as { cells: unknown[]; hits: unknown[] };
        expect(ship.dim).toBe(entity.hits.length === entity.cells.length);
      }
      const now = shots(presentation, state).length;
      expect(now).toBeGreaterThanOrEqual(before);
      before = now;
    }
    sunk = fleet(presentation, end).filter((ship) => ship.dim).length;
    expect(sunk).toBeGreaterThanOrEqual(3);
    const start = cache.at(1 + compiled.scenario.setup.length);
    expect(fleet(presentation, start).filter((ship) => ship.dim)).toEqual([]);
    expect(shots(presentation, start)).toEqual([]);
  });
});

test('with no look, ships show, each as one shape over its cells', () => {
  const { compiled, log, cache } = played('harbor');
  expect(defaultInstruments(compiled.registry).ship).toEqual({ form: 'area', of: 'ship', cells: 'self.cells', color: { by: 'owner' } });
  const presentation = bindPresentation(undefined, compiled);
  expect(presentation.boards).toBeUndefined();
  const ships = itemsOf<AreaItem>(presentation, cache.at(log.length), 'ship');
  expect(ships).toHaveLength(6);
  expect(ships.map((ship) => ship.cells.length).sort()).toEqual([2, 2, 2, 2, 3, 3]);
  expect(presentation.issues).toEqual([]);
});

test('the outline of a shape runs round the outside of its cells alone', () => {
  // A ship of three: two long sides of three bars each, and two ends.
  expect(shapeOf([{ x: 0.5, y: 0.5 }, { x: 1.5, y: 0.5 }, { x: 2.5, y: 0.5 }]).edge).toHaveLength(8);
});

describe('a refused part', () => {
  const { compiled, log, cache } = played('harbor');
  const end = cache.at(log.length);
  const changed = (change: (doc: PresentationDoc) => void) => {
    const doc = structuredClone(look);
    change(doc);
    return bound(compiled, doc);
  };

  test.each([
    ['report', 'splash'], ['at', 'where'], ['at', 'hit'],
  ] as const)('a mark’s `%s: %s` is an issue with its path, and the rest still draws', (key, value) => {
    const presentation = changed((doc) => { doc.instruments!.shots[key] = value; });
    expect(presentation.issues.map((issue) => issue.path)).toEqual([`instruments.shots.${key}`]);
    expect(fleet(presentation, end)).toHaveLength(6);
    expect(presentation.layout(end).map(({ instrument }) => instrument.name)).toEqual(['sea', 'fleet']);
  });

  test('a board key that isn’t listed draws nothing there, and is one issue', () => {
    const presentation = changed((doc) => { doc.instruments!.shots.board = "agent.seat == 'red' ? 'green' : 'red'"; });
    expect(presentation.issues).toEqual([]);
    const told: string[] = [];
    presentation.onIssue = (issue) => told.push(issue.path);
    for (let cursor = 1; cursor <= log.length; cursor++) presentation.layout(cache.at(cursor));
    expect(presentation.issues).toEqual([{ path: 'instruments.shots.board', message: 'there is no board "green": the boards are red, blue' }]);
    expect(told).toEqual(['instruments.shots.board']);
    expect(new Set(shots(presentation, end).map((mark) => mark.board))).toEqual(new Set(['red']));
    expect(fleet(presentation, end)).toHaveLength(6);
  });

  test('a board on the map, or with no boards listed, is an issue', () => {
    expect(changed((doc) => { doc.instruments!.sea.board = "'red'"; }).issues.map((issue) => issue.path)).toEqual(['instruments.sea.board']);
    expect(changed((doc) => { delete doc.boards; }).issues.map((issue) => issue.path)).toEqual(['instruments.fleet.board', 'instruments.shots.board']);
  });

  test('a glyph the studio doesn’t have is an issue', () => {
    expect(changed((doc) => { doc.instruments!.shots.glyph = 'star'; }).issues.map((issue) => issue.path)).toEqual(['instruments.shots.glyph']);
  });
});

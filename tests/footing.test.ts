// Where an entity may be put (`docs/building.md`): on the map with all of its
// footprint, and not in solid ground.

import { describe, expect, test } from 'vitest';
import { apply, emptyState, type Cell, type SpaceMap, type State } from '../src/core.ts';
import { movedTo, placement, refusedCell } from '../src/build/footing.ts';
import type { TokenItem } from '../src/forms/token.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const mapOf = (scenario: string): SpaceMap => compiledOf(project, 'dnd-5e-2024', scenario).scenario.map!;

describe('a creature two cells on a side', () => {
  const map = mapOf('@worg-vs-scout');
  const stood: Cell = { x: 2, y: 6, z: 0 };
  const grabbed = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]): Cell => ({ x: stood.x + dx, y: stood.y + dy, z: 0 }));
  const edges: Cell[] = [{ x: 0, y: 5, z: 0 }, { x: map.width - 1, y: 5, z: 0 }, { x: 6, y: 0, z: 0 }, { x: 6, y: map.height - 1, z: 0 }];

  test.each(grabbed)('grabbed by (%o) and dropped on each edge stays on the map, clear of rock', (from) => {
    for (const to of edges) {
      const moved = movedTo(stood, from, to, map, 2);
      expect(moved && refusedCell(moved, map, 2), JSON.stringify(to)).toBeNull();
    }
  });

  test('is refused where part of it would leave the map', () => {
    expect(refusedCell({ x: map.width - 1, y: 0, z: 0 }, map, 2)).toContain('leaves the map');
    expect(refusedCell({ x: map.width - 1, y: 0, z: 0 }, map, 1)).toBeNull();
    expect(refusedCell({ x: -1, y: 6, z: 0 }, map, 2)).toContain('x runs from 0');
  });
});

test('a solid cell, or a space that is partly solid, is refused with the reason', () => {
  const map = mapOf('@ravine-bridge');
  expect(refusedCell({ x: 13, y: 7, z: 4 }, map)).toBe('The cell (13, 7, 4) is solid.');
  // The floor of the ravine is open.
  expect(refusedCell({ x: 5, y: 2, z: 0 }, map)).toBeNull();
  const rock = map.blocksMove.find((cell) => cell.x > 0 && !map.blocksMove.some((held) => held.z === cell.z && held.x === cell.x - 1 && held.y === cell.y))!;
  expect(refusedCell({ x: rock.x - 1, y: rock.y, z: rock.z }, map, 2)).toContain('partly solid');
});

test('a drag never ends inside rock', () => {
  const map = mapOf('@ravine-bridge');
  const open: Cell = { x: 0, y: 0, z: map.levels! - 1 };
  for (const rock of map.blocksMove) {
    // With a level chosen, both cells are on it, and the one dropped on may be cut rock.
    const moved = movedTo(open, { ...open, z: rock.z }, rock, map);
    if (moved) expect(refusedCell(moved, map)).toBeNull();
  }
  expect(movedTo({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 2, y: 2, z: 0 }, map)).toBeNull();
});

test('every shipped scenario stands its creatures where they could be put', () => {
  for (const id of project.ids('dnd-5e-2024', undefined, 'scenarios')) {
    const compiled = compiledOf(project, 'dnd-5e-2024', `@${id.slice(id.lastIndexOf('/') + 1).replace(/^@/, '')}`);
    for (const event of compiled.scenario.setup) {
      const pos = event.t === 'create' ? (event.fields.pos as unknown as Cell | undefined) : undefined;
      if (pos) expect(refusedCell(pos, compiled.scenario.map), `${id} ${(event as { id: string }).id}`).toBeNull();
    }
  }
});

describe('the square a piece covers, as its look gives it', () => {
  const lookOf = (ruleset: string, variant: string) => {
    const compiled = compiledOf(project, ruleset, variant);
    const look = bindPresentation(project.doc<PresentationDoc>(`studio/presentation/${ruleset}/default.yaml`), compiled);
    const start = compiled.scenario.setup.reduce<State>((state, event) => apply(state, event), emptyState());
    return { compiled, look, start };
  };
  /** A state with one more entity that has its cell and nothing else. */
  const withBare = (start: State, kind: string, field: string): State => ({ ...start, entities: { ...start.entities, bare: { kind, fields: { [field]: { x: 1, y: 1 } } } } }) as State;

  test.each([
    ['international-draughts', '@standard', 'piece'],
    ['pathfinder-2e-slice', '@roadside', 'creature'],
  ])('%s %s: a look that gives no size covers one cell, for a %s that has only its cell too', (ruleset, variant, kind) => {
    const { look, start } = lookOf(ruleset, variant);
    expect(look.sizes(kind)).toBe(false);
    const ids = Object.keys(start.entities).filter((id) => start.entities[id].kind === kind);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(look.footprint(start, id)).toEqual({ size: 1 });
    expect(look.footprint(withBare(start, kind, 'pos'), 'bare')).toEqual({ size: 1 });
    expect(look.notes).toEqual([]);
  });

  test('D&D: a Large creature covers two cells on a side, and one whose size can’t be worked out yet is told apart', () => {
    const { look, start } = lookOf('dnd-5e-2024', '@worg-vs-scout');
    expect(look.sizes('creature')).toBe(true);
    expect(look.footprint(start, 'worg')).toEqual({ size: 2 });
    expect(look.footprint(start, 'scout')).toEqual({ size: 1 });
    // Its size is an expression over what it doesn't have yet.
    expect(look.footprint(withBare(start, 'creature', 'pos'), 'bare')).toEqual({ size: 1, unresolved: true });
    // The board draws it over the one cell.
    const drawn = look.layout(withBare(start, 'creature', 'pos')).flatMap(({ items }) => items).find((item) => item.entity === 'bare') as TokenItem | undefined;
    expect(drawn?.foot).toBeUndefined();
  });
});

describe('the one answer Build and the board give to where a piece may be put', () => {
  const map = mapOf('@ravine-bridge');
  const solid = (cell: Cell) => map.blocksMove.some((held) => held.x === cell.x && held.y === cell.y && (held.z ?? 0) === (cell.z ?? 0));
  // A square of four cells of which one alone is solid, and not the lowest corner.
  const corner = (() => {
    for (let z = 0; z < map.levels!; z++) for (let y = 0; y < map.height - 1; y++) for (let x = 0; x < map.width - 1; x++) {
      const cells = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]): Cell => ({ x: x + dx, y: y + dy, z }));
      if (!solid(cells[0]) && cells.filter(solid).length === 1) return cells[0];
    }
    throw new Error('the map has no such square');
  })();

  test('a known two-by-two footprint is refused for one blocked corner', () => {
    expect(placement(corner, map, { size: 2 })).toEqual({ refusal: expect.stringContaining('partly solid'), warning: null });
    expect(placement(corner, map, { size: 2 }).refusal).toBe(refusedCell(corner, map, 2));
  });

  test('a size that can’t be worked out checks the one cell, and warns that it did', () => {
    const placed = placement(corner, map, { size: 1, unresolved: true });
    expect(placed.refusal).toBeNull();
    expect(placed.warning).toBe(`Its size can’t be worked out, so only the cell (${corner.x}, ${corner.y}, ${corner.z}) was checked for solid ground.`);
    // The one cell is still checked, and a refusal is not also a warning.
    const rock = map.blocksMove[0];
    expect(placement(rock, map, { size: 1, unresolved: true })).toEqual({ refusal: refusedCell(rock, map, 1), warning: null });
  });

  test('a piece of one cell is checked on its cell, with nothing to warn of', () => {
    expect(placement(corner, map, { size: 1 })).toEqual({ refusal: null, warning: null });
    expect(placement(corner, map)).toEqual({ refusal: null, warning: null });
    expect(placement(corner, undefined, { size: 2 })).toEqual({ refusal: null, warning: null });
  });
});

describe('a cell or a size that is no whole number', () => {
  const field = { id: 'field', grid: 'square', adjacency: 8, corners: 'open', unit: 5, width: 5, height: 5, defaults: {}, cells: [], blocksMove: [{ x: 2, y: 2 }], blocksSight: [], places: {} } as unknown as SpaceMap;
  const stacked = mapOf('@ravine-bridge');

  test('the solid cell of a flat map is refused, and level 0 of it is the map', () => {
    expect(refusedCell({ x: 2, y: 2 }, field)).toBe('The cell (2, 2) is solid.');
    expect(refusedCell({ x: 2, y: 2, z: 0 }, field)).toBe('The cell (2, 2) is solid.');
    expect(refusedCell({ x: 1, y: 1, z: 0 }, field)).toBeNull();
  });

  test.each([
    ['a size of 0', { x: 2, y: 2 }, 0, 'The size 0 is not a whole number of cells, one or more.'],
    ['a size of 1.5', { x: 1, y: 1 }, 1.5, 'The size 1.5 is not a whole number of cells, one or more.'],
    ['a size that is no number', { x: 2, y: 2 }, NaN, 'The size NaN is not a whole number of cells, one or more.'],
    ['a corner that is no number', { x: NaN, y: NaN }, 1, 'A cell is whole numbers: (NaN, NaN) is not.'],
    ['a corner inside the solid cell', { x: 2.5, y: 2.5 }, 1, 'A cell is whole numbers: (2.5, 2.5) is not.'],
    ['a level, on a map with none', { x: 2, y: 2, z: 1 }, 1, 'The map has no cell (2, 2, 1): it has no levels.'],
    ['a level that is no whole number, on a map with none', { x: 1, y: 1, z: 0.5 }, 1, 'A cell is whole numbers: (1, 1, 0.5) is not.'],
  ] as const)('%s is refused with the reason', (_what, at, size, why) => {
    expect(refusedCell(at, field, size)).toBe(why);
    expect(placement(at, field, { size }).refusal).toBe(why);
    expect(movedTo({ x: 0, y: 0 }, { x: 0, y: 0 }, at, field, size)).toBeNull();
  });

  test('a level that is no whole number is refused on a map with levels', () => {
    expect(refusedCell({ x: 5, y: 2, z: 0.5 }, stacked)).toBe('A cell is whole numbers: (5, 2, 0.5) is not.');
    expect(refusedCell({ x: 5, y: 2 }, stacked)).toBeNull();
  });
});

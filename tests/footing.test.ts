// Where an entity may be put (`docs/building.md`): on the map with all of its
// footprint, and not in solid ground.

import { describe, expect, test } from 'vitest';
import type { Cell, SpaceMap } from '../src/core.ts';
import { movedTo, refusedCell } from '../src/build/footing.ts';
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

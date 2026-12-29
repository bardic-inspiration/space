// The bundled examples: what the studio opens on, and a cell's level where a
// map has them.

import { describe, expect, test } from 'vitest';
import { describeCall } from '../src/board/overlay.ts';
import { entityIndex } from '../src/build/entities.ts';
import { cellOf, isCell, showCell, type Cell, type GameEvent } from '../src/core.ts';
import { play } from '../src/engine/session.ts';
import { StateCache } from '../src/log/cursor.ts';
import { buildTree } from '../src/log/tree.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import { sentenceOf, textOf } from '../src/present/sentences.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

describe('the Citadel', () => {
  const compiled = compiledOf(project, 'pathfinder-2e-slice', 'citadel');

  test('stands its five creatures each on a cell of its own that doesn\'t block movement', () => {
    const rock = new Set(compiled.scenario.map!.blocksMove.map(showCell));
    const stands = compiled.scenario.setup.flatMap((event) => (event.t === 'create' && event.kind === 'creature' ? [showCell(event.fields.pos as unknown as Cell)] : []));
    expect(stands).toHaveLength(5);
    expect(new Set(stands).size).toBe(5);
    expect(stands.filter((cell) => rock.has(cell))).toEqual([]);
  });

  test('plays to a win, and its creatures fight', () => {
    const { record, log } = play(compiled, 1);
    expect(record.outcome.result).toBe('win');
    expect(log.some((entry) => entry.t === 'signal' && entry.name === 'hp.lose')).toBe(true);
  });
});

describe('a map with levels', () => {
  const compiled = compiledOf(project, 'dnd-5e-2024', '@ravine-bridge');
  const map = compiled.scenario.map!;

  test('gives a square as the highest cell of its column that blocks movement, or level 0', () => {
    expect(map.levels).toBeGreaterThan(1);
    const top = map.blocksMove.find((cell) => (cell.z ?? 0) > 0)!;
    const highest = Math.max(...map.blocksMove.filter((cell) => cell.x === top.x && cell.y === top.y).map((cell) => cell.z!));
    expect(cellOf(map, top)).toEqual({ x: top.x, y: top.y, z: highest });
    const blocked = new Set(map.blocksMove.map((cell) => `${cell.x},${cell.y}`));
    const open = Array.from({ length: map.width * map.height }, (_, i) => ({ x: i % map.width, y: Math.floor(i / map.width) })).find((cell) => !blocked.has(`${cell.x},${cell.y}`))!;
    expect(cellOf(map, open)).toEqual({ ...open, z: 0 });
  });

  test('has a cell\'s three numbers in the log and the overlay, and a flat map two', () => {
    const played = play(compiled, 1);
    const cache = new StateCache(played.log);
    const presentation = bindPresentation(undefined, compiled);
    const tree = buildTree(played.log, 1 + compiled.scenario.setup.length);
    const sentence = (entry: GameEvent) => textOf(sentenceOf(entry, { registry: compiled.registry, presentation, tree, stateAt: (count) => cache.at(count) }));
    const ground = played.log.find((entry) => entry.t === 'ground') as Extract<GameEvent, { t: 'ground' }>;
    expect(sentence(ground)).toContain(`(${ground.at.x}, ${ground.at.y}, ${ground.at.z})`);
    const move = played.log.find((entry) => entry.t === 'intent' && isCell(entry.params.to)) as Extract<GameEvent, { t: 'intent' }>;
    const to = move.params.to as unknown as Cell;
    expect(to.z).toBeDefined();
    expect(sentence(move)).toContain(`(${to.x}, ${to.y}, ${to.z})`);
    expect(describeCall({ fn: 'distance', args: [to, { x: 1, y: 2, z: 0 }], result: 5 } as never)).toBe(`distance(${showCell(to)}, (1, 2, 0)) → 5`);
    expect(showCell({ x: 3, y: 4 })).toBe('(3, 4)');
  });
});

describe('where an entity is in its scenario\'s list', () => {
  test.each([['dnd-5e-2024', '@pack-ambush'], ['dnd-5e-2024', '@sunken-crypt'], ['pathfinder-2e-slice', 'citadel'], ['junkyard', '@yard'], ['chess', '@standard']])('%s %s: each entity it lists is found at its own index, and nothing it brings along is', (ruleset, variant) => {
    const { scenario } = compiledOf(project, ruleset, variant);
    const entities = scenario.doc.entities ?? [];
    const created = scenario.setup.flatMap((event) => (event.t === 'create' ? [event] : []));
    const found = created.map((event) => [event, entityIndex(scenario, event.id)] as const).filter(([, index]) => index >= 0);
    expect(found.map(([, index]) => index).sort((a, b) => a - b)).toEqual(entities.map((_, index) => index));
    for (const [event, index] of found) {
      const entity = entities[index];
      if (entity.id !== undefined) expect(event.id).toBe(entity.id);
      if (entity.kind !== undefined) expect(event.kind).toBe(entity.kind);
      for (const [name, value] of Object.entries(entity.fields ?? {})) if (typeof value === 'number' || typeof value === 'boolean') expect(event.fields[name]).toBe(value);
    }
  });
});

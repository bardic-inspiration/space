// Maps with levels, as they are laid out for the board (`docs/board.md`).

import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import type { SpaceMap, State } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import type { BoardKit } from '../src/forms/form.ts';
import { legendOf, type BoundMap, type MapItem } from '../src/forms/map.ts';
import { reliefOf } from '../src/forms/relief.ts';
import { valuesOn } from '../src/forms/reliefdraw.ts';
import type { TokenItem } from '../src/forms/token.ts';
import { StateCache } from '../src/log/cursor.ts';
import { bindPresentation, type Presentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import { checkDoc } from '../src/project/schemas.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const DND = 'dnd-5e-2024';
const held = new Map<string, Compiled>();
const compiledFor = (ruleset: string, variant: string): Compiled => {
  const key = `${ruleset}/${variant}`;
  if (!held.has(key)) held.set(key, compiledOf(project, ruleset, variant));
  return held.get(key)!;
};
const look = project.doc<PresentationDoc>(`studio/presentation/${DND}/default.yaml`)!;
const played = new Map<Compiled, StateCache>();
/** Seed 1 of a variant, played once for the file. */
const matchOf = (compiled: Compiled): StateCache => {
  if (!played.has(compiled)) played.set(compiled, new StateCache(play(compiled, 1).log));
  return played.get(compiled)!;
};
const setupOf = (compiled: Compiled): State => matchOf(compiled).at(1 + compiled.scenario.setup.length);
const tokensOf = (presentation: Presentation, state: State, map?: SpaceMap): TokenItem[] =>
  presentation.layout(state, map).filter(({ instrument }) => instrument.form.id === 'token').flatMap(({ items }) => items as TokenItem[]);

const bridge = compiledFor(DND, '@ravine-bridge');
const bridgeStart = setupOf(bridge);

/** The start of the ravine bridge with creatures put elsewhere, and any others left out. */
const placed = (at: Record<string, [number, number, number]>): State => ({
  ...bridgeStart,
  entities: Object.fromEntries(Object.entries(bridgeStart.entities).flatMap(([id, entity]) => {
    if (entity.kind !== 'creature') return [[id, entity]];
    if (!at[id]) return [];
    const [x, y, z] = at[id];
    return [[id, { ...entity, fields: { ...entity.fields, pos: { x, y, z } } }]];
  })),
});
/** The ravine bridge's map with cells more or fewer that block movement. */
const withSolid = (add: [number, number, number][], drop: [number, number, number][] = []): SpaceMap => {
  const map = bridge.scenario.map!;
  return {
    ...map,
    blocksMove: [...map.blocksMove.filter((cell) => !drop.some(([x, y, z]) => cell.x === x && cell.y === y && cell.z === z)), ...add.map(([x, y, z]) => ({ x, y, z }))],
  };
};
const byId = (items: TokenItem[]) => Object.fromEntries(items.map((item) => [item.entity!, item]));

describe('the relief of a map', () => {
  test('gives each column of the ravine bridge the height its document says', () => {
    const doc = project.doc<{ legend: Record<string, { levels?: number }>; rows: string[][] }>(`rulesets/${DND}/maps/ravine-bridge.yaml`)!;
    const map = bridge.scenario.map!;
    const { columns } = reliefOf(map)!;
    expect(columns).toHaveLength(map.width * map.height);
    for (const { x, y, h } of columns) expect([x, y, h]).toEqual([x, y, doc.legend[doc.rows[0][y][x]].levels ?? 0]);
  });

  test('has an edge wherever a column drops to a neighbor, with the size of the drop, and none elsewhere', () => {
    const { edges, columns } = reliefOf(bridge.scenario.map!)!;
    const at = (x: number, y: number) => edges.filter((edge) => edge.x === x && edge.y === y).map(({ side, drop }) => `${side}${drop}`).sort();
    expect(at(4, 0)).toEqual(['e3']);
    expect(at(5, 4)).toEqual(['n3']);
    expect(at(13, 1)).toEqual(['n2', 's2', 'w2']);
    expect(at(0, 0)).toEqual([]);
    const width = bridge.scenario.map!.width;
    const pairs = columns.flatMap(({ x, y, h }) => [[x + 1, y], [x, y + 1]].map(([nx, ny]) => (nx < width ? columns[ny * width + nx] : undefined)).filter((next) => next && next.h !== h));
    expect(edges).toHaveLength(pairs.length);
  });

  test('keeps a gap under a solid cell', () => {
    const relief = reliefOf(withSolid([], [[6, 4, 0], [6, 4, 1]]))!;
    expect(relief.blocks.filter(({ x, y }) => x === 6 && y === 4)).toEqual([{ x: 6, y: 4, from: 2, to: 3 }]);
    expect(relief.columns.find(({ x, y }) => x === 6 && y === 4)!.h).toBe(3);
  });

  test('is absent from a flat map', () => {
    const yard = compiledFor('junkyard', '@yard');
    expect(reliefOf(yard.scenario.map!)).toBeUndefined();
    expect(bindPresentation(undefined, yard).layout(setupOf(yard))[0].items[0]).not.toHaveProperty('relief');
  });
});

describe('every D&D scenario', () => {
  const scenarios = project.variants(DND).filter((variant) => variant.base).map((variant) => variant.id);
  test('there are seven', () => expect(scenarios).toHaveLength(7));

  test.each(scenarios)('%s draws every live creature with its base at its level, at the start, middle and end of seed 1', (variant) => {
    const compiled = compiledFor(DND, variant);
    const cache = matchOf(compiled);
    const { log } = cache;
    for (const presentation of [bindPresentation(undefined, compiled), bindPresentation(look, compiled)]) {
      for (const count of [1 + compiled.scenario.setup.length, Math.floor(log.length / 2), log.length]) {
        const state = cache.at(count);
        const items = byId(tokensOf(presentation, state));
        const creatures = Object.entries(state.entities).filter(([, entity]) => entity.kind === 'creature');
        expect(creatures.length).toBeGreaterThan(0);
        for (const [id, { fields }] of creatures) expect([id, items[id]?.point?.h]).toEqual([id, (fields.pos as { z: number }).z]);
      }
    }
  });
});

describe('a piece on a map with levels', () => {
  const presentation = bindPresentation(look, bridge);

  test('has a badge for how far it is above the top of its column, as the hippogriff has at the start', () => {
    const items = byId(tokensOf(presentation, bridgeStart));
    expect(Object.values(items).filter((item) => item.up).map((item) => [item.entity, item.up])).toEqual([['hippogriff', 1]]);
  });

  test('under a solid cell is marked as covered, and drawn', () => {
    const map = withSolid([], [[6, 4, 0], [6, 4, 1]]);
    const items = byId(tokensOf(presentation, placed({ tamsin: [6, 4, 0], vex: [6, 5, 3] }), map));
    expect(items.tamsin).toMatchObject({ covered: true, point: { x: 6.5, y: 4.5, h: 0 } });
    expect(items.vex.covered).toBeUndefined();
  });

  test('shows beside another that shares its square on a different level, the higher one uppermost', () => {
    const { tamsin, vex } = byId(tokensOf(presentation, placed({ tamsin: [6, 4, 3], vex: [6, 4, 6] })));
    expect(tamsin.scale).toBe(1);
    expect(vex.scale).toBe(1);
    expect(vex.point!.h! - tamsin.point!.h!).toBe(3);
    expect(Math.hypot(vex.point!.x - tamsin.point!.x, vex.point!.y - tamsin.point!.y)).toBeGreaterThan(0.5);
    for (const { point } of [tamsin, vex]) expect([Math.floor(point!.x), Math.floor(point!.y)]).toEqual([6, 4]);
  });

  test('fans out with those that share its cell', () => {
    const items = tokensOf(presentation, placed({ tamsin: [6, 4, 3], vex: [6, 4, 3], fenn: [6, 4, 3] }));
    expect(items.map((item) => item.scale)).toEqual([0.55, 0.55, 0.55]);
    expect(new Set(items.map((item) => `${item.point!.x},${item.point!.y}`)).size).toBe(3);
    expect(items.map((item) => item.point!.h)).toEqual([3, 3, 3]);
  });

  test('is outlined through a larger one that flies over it, and lies on a larger one beside it', () => {
    const under = byId(tokensOf(presentation, placed({ hippogriff: [6, 4, 6], vex: [7, 5, 3] })));
    expect(under.vex.covered).toBe(true);
    const beside = byId(tokensOf(presentation, placed({ hippogriff: [6, 4, 3], vex: [7, 5, 3] })));
    expect(beside.vex).toMatchObject({ over: 1 });
    expect(beside.vex.covered).toBeUndefined();
  });

  test('that is Large covers two cells on a side from its lowest corner, and a click on any of them picks it', () => {
    const items = tokensOf(presentation, placed({ ettin: [10, 3, 3] }));
    expect(items[0]).toMatchObject({ point: { x: 11, y: 4, h: 3 }, foot: { x: 10, y: 3, size: 2 } });
    const token = presentation.components.find((instrument) => instrument.form.id === 'token')!;
    const theme = { plane: '#ffffff', ink: '#000000', dim: '#888888', face: '#ffffff', background: '#ffffff' };
    const kit = { group: new THREE.Group(), theme: () => theme, texture: () => new THREE.Texture(), label: () => new THREE.Sprite(), glide() {} } as unknown as BoardKit;
    const drawn = token.form.mount(token.bound, kit);
    drawn.update(items, { animate: false });
    for (const [x, y] of [[10.03, 3.03], [11.97, 3.03], [10.03, 4.97], [11.97, 4.97], [11, 4]]) expect(drawn.pick({ x, y })?.entity).toBe('ettin');
    for (const [x, y] of [[9.9, 3.5], [12.1, 4.5], [11, 5.1]]) expect(drawn.pick({ x, y })).toBeNull();
  });
});

describe('the layers of a map', () => {
  test('with no look are the twelve that D&D says are public', () => {
    const { layers } = bindPresentation(undefined, bridge).container!.bound as BoundMap;
    expect(layers.map((layer) => layer.name)).toEqual(['terrain', 'low', 'cover', 'grip', 'light', 'obscure', 'ice', 'made', 'hindering', 'gloom', 'sunlit', 'drag']);
  });

  test('gain a private one that the look names', () => {
    const doc = structuredClone(look);
    doc.instruments!.ground.layers!.barrier = { values: { true: { color: '#123456' } } };
    const { layers } = bindPresentation(doc, bridge).container!.bound as BoundMap;
    expect(layers).toHaveLength(13);
  });

  test('tint a solid cell only where the look gives its value a color, and draw the others on the floor of their cell', () => {
    const map = bridge.scenario.map!;
    const plain = valuesOn(bindPresentation(undefined, bridge).container!.bound as BoundMap, map, () => false);
    expect(plain.tints.size).toBe(0);
    expect(plain.floors.map(({ cell }) => [cell.x, cell.y, cell.z])).toEqual([[12, 1, 3], [11, 7, 3]]);
    const given = valuesOn(bindPresentation(look, bridge).container!.bound as BoundMap, map, () => false);
    expect(given.tints.size).toBe(map.blocksMove.length);
  });

  test('draw a value that goes on up a column once, on its lowest floor', () => {
    const map = bridge.scenario.map!;
    const fog = [3, 4, 5].map((z) => ({ x: 6, y: 4, z, values: { ...map.defaults, obscure: 'heavy' } }));
    const { floors } = valuesOn(bindPresentation(undefined, bridge).container!.bound as BoundMap, { ...map, cells: [...map.cells, ...fog] }, (layer) => layer !== 'obscure');
    expect(floors.map(({ cell, floats }) => [cell.z, floats])).toEqual([[3, false]]);
  });

  test('are listed in the legend by the values on the map at the cursor', () => {
    const presentation = bindPresentation(undefined, bridge);
    const bound = presentation.container!.bound as BoundMap;
    const cache = matchOf(bridge);
    const first = cache.log.find((entry) => entry.t === 'ground')!;
    const listed = (count: number) => legendOf(bound, bridge.scenario.mapAt(cache.at(count))!).map(({ layer, value }) => `${layer} ${value}`);
    expect(listed(first.seq)).toEqual(['terrain stairs']);
    expect(listed(first.seq + 1)).toEqual(['terrain difficult', 'terrain stairs']);
    expect(listed(first.seq)).toEqual(['terrain stairs']);
  });
});

test('with no look, each side of chess and of draughts has its color', () => {
  for (const ruleset of ['chess', 'international-draughts']) {
    const compiled = compiledFor(ruleset, project.variants(ruleset).find((variant) => variant.base)!.id);
    const state = setupOf(compiled);
    const colors = new Map<unknown, Set<string>>();
    for (const { entity, color } of tokensOf(bindPresentation(undefined, compiled), state)) {
      const { owner } = state.entities[entity!].fields;
      colors.set(owner, (colors.get(owner) ?? new Set()).add(color));
    }
    expect(colors.size).toBe(2);
    const [a, b] = [...colors.values()].map((held) => [...held]);
    expect([a.length, b.length]).toEqual([1, 1]);
    expect(a[0]).not.toBe(b[0]);
  }
});

test('a side the look gives no color never takes one it gave to another', () => {
  const state = bridgeStart;
  const colors = new Map(tokensOf(bindPresentation(look, bridge), state).map((item) => [state.entities[item.entity!].fields.side, item.color]));
  expect([...colors.keys()].sort()).toEqual(['adventurers', 'raiders']);
  expect(new Set(colors.values()).size).toBe(2);
});

test('a flat map is laid out with no heights: a piece lies in the middle of its cell, or fans out in it', () => {
  const flat = project.rulesets().filter((ruleset) => ruleset !== DND).flatMap((ruleset) => project.variants(ruleset).filter((variant) => variant.base).map((variant) => [ruleset, variant.id]));
  let pieces = 0;
  for (const [ruleset, variant] of flat) {
    const compiled = compiledFor(ruleset, variant);
    const cache = matchOf(compiled);
    const { log } = cache;
    const presentation = bindPresentation(undefined, compiled);
    for (const count of [1 + compiled.scenario.setup.length, Math.floor(log.length / 2), log.length]) {
      const state = cache.at(count);
      for (const { instrument, items } of presentation.layout(state)) {
        if (instrument.form.id === 'map') expect(Object.keys(items[0] as MapItem).sort()).toEqual(['dim', 'instrument', 'key', 'label', 'map', 'point']);
        if (instrument.form.id !== 'token') continue;
        const field = String(instrument.bound.doc.at).slice('self.'.length);
        const cellOf = (item: TokenItem) => state.entities[item.entity!].fields[field] as unknown as { x: number; y: number };
        const sharing = new Map<string, TokenItem[]>();
        for (const item of (items as TokenItem[]).filter((one) => one.point)) {
          const key = `${cellOf(item).x},${cellOf(item).y}`;
          sharing.set(key, [...(sharing.get(key) ?? []), item]);
        }
        for (const group of sharing.values()) {
          group.forEach((item, index) => {
            const angle = (index / group.length) * Math.PI * 2 - Math.PI / 2;
            const off = group.length < 2 ? [0, 0] : [Math.cos(angle) * 0.23, Math.sin(angle) * 0.23];
            expect(item.point).toEqual({ x: cellOf(item).x + 0.5 + off[0], y: cellOf(item).y + 0.5 + off[1] });
            expect(item.scale).toBe(group.length < 2 ? 1 : group.length > 4 ? 0.42 : 0.55);
            expect(['foot', 'up', 'covered', 'over'].filter((key) => key in item)).toEqual([]);
            pieces += 1;
          });
        }
      }
    }
  }
  expect(pieces).toBeGreaterThan(100);
});

test('`size` is checked: a schema key, and a whole number', () => {
  expect(checkDoc('presentation', look)).toEqual([]);
  const doc = structuredClone(look);
  doc.instruments!.creature.size = 'self.name';
  expect(bindPresentation(doc, bridge).issues.map((issue) => issue.path)).toContain('instruments.creature.size');
});


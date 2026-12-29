// Looking into a map level by level (`docs/board.md`).

import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { aboveOf, cellUnder, effectOn, shownOn } from '../src/board/level.ts';
import { drawOverlay } from '../src/board/overlay.ts';
import type { HostCall } from '../src/core.ts';
import type { BoardKit, Sight } from '../src/forms/form.ts';
import { cutAt, cutOf } from '../src/forms/relief.ts';
import { play } from '../src/engine/session.ts';
import { StateCache } from '../src/log/cursor.ts';
import { geometry } from '../src/present/effects.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const DND = 'dnd-5e-2024';
const bridge = compiledOf(project, DND, '@ravine-bridge');
const gatehouse = compiledOf(project, DND, '@gatehouse');
const bridgeMap = bridge.scenario.map!;
/** A line of sight straight down, over the middle of a square. */
const down = (x: number, y: number): Sight => (h) => ({ x: x + 0.5, y: y + 0.5, ...(h === undefined ? {} : { h }) });

describe('a map cut at a level', () => {
  test('leaves out what is above it, and is the same object each time it is asked for', () => {
    const cut = cutAt(bridgeMap, 2);
    expect(cut.blocksMove.length).toBeLessThan(bridgeMap.blocksMove.length);
    expect(cut.blocksMove.every((cell) => cell.z! <= 2)).toBe(true);
    expect(cut.cells.every((cell) => cell.z! <= 2)).toBe(true);
    expect(cutAt(bridgeMap, 2)).toBe(cut);
    expect(cutOf(cut)).toEqual({ level: 2, full: bridgeMap });
    expect(cutAt(bridgeMap, null)).toBe(bridgeMap);
  });

  test('leaves the pieces above it out of the board, and counts them', () => {
    const look = project.doc<PresentationDoc>(`studio/presentation/${DND}/default.yaml`)!;
    const presentation = bindPresentation(look, bridge);
    const state = new StateCache(play(bridge, 1).log).at(1 + bridge.scenario.setup.length);
    const layout = presentation.layout(state);
    const pieces = layout.slice(1).flatMap(({ items }) => items).filter((item) => item.point);
    const above = new Set(pieces.filter((item) => item.point!.h! > 3).map((item) => item.entity));
    expect(above.size).toBeGreaterThan(0);
    expect(aboveOf(layout, 3)).toBe(above.size);
    const left = shownOn(layout, cutAt(bridgeMap, 3)).slice(1).flatMap(({ items }) => items);
    expect(left.some((item) => above.has(item.entity))).toBe(false);
    expect(left.length).toBeGreaterThan(0);
  });
});

describe('the cell under the pointer', () => {
  const map = gatehouse.scenario.map!;

  test('rests on the top of the column, with all levels shown', () => {
    expect(cellUnder(map, down(13, 2)).cell).toEqual({ x: 13, y: 2, z: 3 });
    expect(cellUnder(map, down(1, 4)).cell).toEqual({ x: 1, y: 4, z: 2 });
    expect(cellUnder(map, down(-1, 4)).cell).toBeNull();
  });

  test('is the first column a tilted line of sight runs into', () => {
    // It comes from the south, a cell further north for each level lower.
    const tilted: Sight = (h) => ({ x: 13.5, y: (h ?? 0) + 3.5, ...(h === undefined ? {} : { h }) });
    expect(cellUnder(map, tilted).cell).toMatchObject({ x: 13, z: 3 });
  });

  test('is on the level chosen', () => {
    expect(cellUnder(cutAt(map, 5), down(13, 2)).cell).toEqual({ x: 13, y: 2, z: 5 });
    // Level 1 is solid there, and is picked where it is drawn: on top of the cut.
    expect(cellUnder(cutAt(map, 1), down(13, 2))).toMatchObject({ cell: { x: 13, y: 2, z: 1 }, point: { h: 2 } });
  });
});

describe('at their height', () => {
  const cells: Record<string, { x: number; y: number; z: number }> = { archer: { x: 1, y: 1, z: 5 }, mark: { x: 6, y: 1, z: 1 } };
  const locate = (id: string) => ({ x: cells[id].x + 0.5, y: cells[id].y + 0.5, h: cells[id].z });

  test('a line from above to below joins the two heights, and an area lies on its center’s', () => {
    expect(geometry({ source: 'archer', target: 'mark' }, locate)[0]).toMatchObject({ kind: 'line', points: [{ h: 5 }, { h: 1 }] });
    const [area] = geometry({ center: cells.archer, radius: 2 }, locate) as { points: { h: number }[] }[];
    expect(area.points.every((point) => point.h === 5)).toBe(true);
  });

  test('an effect that reaches above a level is left out there, and its cells above are', () => {
    const [line] = geometry({ source: 'archer', target: 'mark' }, locate);
    expect(effectOn(line, 3)).toBeNull();
    expect(effectOn(line, null)).toBe(line);
    const [area] = geometry({ cells: [cells.archer, cells.mark] }, locate);
    expect(effectOn(area, 3)).toMatchObject({ points: [{ h: 1 }] });
  });

  test('the overlay draws a line of sight between two levels, and nothing above a cut', () => {
    const call = { fn: 'lineOfSight', args: [cells.archer, cells.mark], result: true } as unknown as HostCall;
    const kit = { theme: () => ({ good: '#000002', bad: '#ff0000' }) } as unknown as BoardKit;
    const group = new THREE.Group();
    drawOverlay(group, [call], bridgeMap, kit);
    // Bars share one mesh and dots another: each mark is an instance, with a matrix of its own.
    const [bar, dots] = ['bar', 'dot'].map((name) => group.getObjectByName(name) as THREE.InstancedMesh);
    const placed = (mesh: THREE.InstancedMesh, at: number) => {
      const matrix = new THREE.Matrix4();
      mesh.getMatrixAt(at, matrix);
      return matrix;
    };
    expect(dots.count).toBe(2);
    // The farther from the camera is drawn first: from above, the lower.
    const [to, from] = [0, 1].map((at) => new THREE.Vector3().setFromMatrixPosition(placed(dots, at)));
    expect(from.y).toBeCloseTo(5.12);
    expect(to.y).toBeCloseTo(1.12);
    bar.geometry.computeBoundingBox();
    const box = bar.geometry.boundingBox!.clone().applyMatrix4(placed(bar, 0));
    expect([box.min.y, box.max.y].map(Math.round)).toEqual([1, 5]);

    const cut = new THREE.Group();
    drawOverlay(cut, [call], cutAt(bridgeMap, 3), kit);
    expect(cut.children).toHaveLength(0);
  });
});

// The debug overlay's drawing (`docs/inspecting.md`).

import * as THREE from 'three';
import { expect, test } from 'vitest';
import { cellsOf, drawOverlay } from '../src/board/overlay.ts';
import type { HostCall, SpaceMap } from '../src/core.ts';
import type { BoardKit } from '../src/forms/form.ts';

test('a cell that a closed corner cuts off has a cross, in the color of what is refused', () => {
  // Rock east of (1, 1) closes the corner to (2, 2), which the grid alone calls adjacent.
  const map = { corners: 'closed', blocksMove: [{ x: 2, y: 1 }] } as unknown as SpaceMap;
  const call = { fn: 'adjacent', args: [{ x: 1, y: 1 }], result: [{ x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }] } as unknown as HostCall;
  expect(cellsOf(call, map).cut).toContainEqual({ x: 2, y: 2 });
  const group = new THREE.Group();
  drawOverlay(group, [call], map, { theme: () => ({ accent: '#000001', good: '#000002', bad: '#ff0000', muted: '#000003', background: '#ffffff' }) } as unknown as BoardKit);
  // Crosses of one color share an object: each is two strokes, about the middle of its cell.
  const crosses = group.children.filter((child): child is THREE.LineSegments => child.name === 'cross');
  const points = crosses.flatMap((cross) => [...(cross.geometry.getAttribute('position').array as Float32Array)]);
  expect(points).toHaveLength(cellsOf(call, map).cut.length * 4 * 3);
  const middles = Array.from({ length: points.length / 12 }, (_, at) => ({ x: Math.floor(points[at * 12]), y: Math.floor(points[at * 12 + 2]) }));
  expect(middles).toContainEqual({ x: 2, y: 2 });
  expect((crosses[0].material as THREE.LineBasicMaterial).color.getHexString()).toBe('ff0000');
});

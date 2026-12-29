// The debug overlay's drawing (spec 8.1): the host calls behind a candidate,
// a gate or a param's domain, laid on the board. `cellsInRange` is a filled
// range, `adjacent` marked cells, `lineOfSight` a ray that is green when
// clear and red when broken, `distance` a labelled line. The host answers
// about the grid alone, so what blocks is laid over its answer here, as core
// lays it over them.

import * as THREE from 'three';
import { cellKey, neighborsOf, showCell, type HostCall, type Point, type SpaceMap } from '../core.ts';
import type { BoardKit } from '../forms/form.ts';
import { cutOf } from '../forms/relief.ts';
import { isAbove } from './level.ts';

const HEIGHT = 0.09;

/**
 * What core made of a call for cells: those a rule was given, and of the open
 * ones those it was not, which a closed corner cuts off.
 */
export function cellsOf(call: HostCall, map: SpaceMap): { given: Point[]; cut: Point[] } {
  const blocked = new Set(map.blocksMove.map(cellKey));
  const open = (call.result as Point[]).filter((cell) => !blocked.has(cellKey(cell)));
  if (call.fn !== 'adjacent') return { given: open, cut: [] };
  const given = neighborsOf({
    host: { adjacent: () => call.result as Point[] }, corners: map.corners, blocksMove: (cell: Point) => blocked.has(cellKey(cell)),
  } as unknown as Parameters<typeof neighborsOf>[0], call.args[0] as Point);
  return { given, cut: open.filter((cell) => !given.includes(cell)) };
}

export function drawOverlay(group: THREE.Group, calls: HostCall[], map: SpaceMap, kit: BoardKit): void {
  const theme = kit.theme();
  // Each thing lies at its cell's height; on a map cut at a level, what is above it is left out.
  const cut = cutOf(map);
  const high = (cell: Point) => cell.z ?? 0;
  const out = (...cells: Point[]) => cells.some((cell) => isAbove(cell.z, cut?.level));
  const flat = (cell: Point, color: string, opacity: number, inset = 0) => {
    if (out(cell)) return;
    const square = new THREE.Mesh(new THREE.PlaneGeometry(1 - inset * 2, 1 - inset * 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    square.rotation.x = -Math.PI / 2;
    square.position.set(cell.x + 0.5, high(cell) + HEIGHT, cell.y + 0.5);
    group.add(square);
  };
  const frame = (cell: Point, color: string) => {
    if (out(cell)) return;
    const loop = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color }));
    const [a, b] = [0.06, 0.94];
    const up = high(cell) + HEIGHT;
    loop.geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      cell.x + a, up, cell.y + a, cell.x + b, up, cell.y + a, cell.x + b, up, cell.y + b, cell.x + a, up, cell.y + b,
    ], 3));
    group.add(loop);
  };
  const cross = (cell: Point, color: string) => {
    if (out(cell)) return;
    const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color }));
    const [a, b] = [0.28, 0.72];
    const up = high(cell) + HEIGHT;
    lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      cell.x + a, up, cell.y + a, cell.x + b, up, cell.y + b, cell.x + b, up, cell.y + a, cell.x + a, up, cell.y + b,
    ], 3));
    group.add(lines);
  };
  const line = (a: Point, b: Point, color: string, text?: string) => {
    if (out(a, b)) return;
    // A bar, so the ray has a width a line would not get. It lies flat across and rises along its length.
    const [run, rise] = [Math.hypot(b.x - a.x, b.y - a.y), high(b) - high(a)];
    const geometry = new THREE.PlaneGeometry(Math.max(0.05, Math.hypot(run, rise)), 0.09).rotateX(-Math.PI / 2);
    const bar = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, side: THREE.DoubleSide }));
    bar.rotation.set(0, -Math.atan2(b.y - a.y, b.x - a.x), Math.atan2(rise, run), 'YZX');
    bar.position.set((a.x + b.x) / 2 + 0.5, (high(a) + high(b)) / 2 + HEIGHT + 0.02, (a.y + b.y) / 2 + 0.5);
    bar.renderOrder = 8;
    group.add(bar);
    for (const end of [a, b]) {
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.13, 16), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
      dot.rotation.x = -Math.PI / 2;
      dot.position.set(end.x + 0.5, high(end) + HEIGHT + 0.03, end.y + 0.5);
      dot.renderOrder = 9;
      group.add(dot);
    }
    if (text !== undefined) {
      const label = kit.label(text, { size: 0.34, color, plate: theme.background });
      label.position.set((a.x + b.x) / 2 + 0.5, (high(a) + high(b)) / 2 + 0.6, (a.y + b.y) / 2 + 0.5);
      group.add(label);
    }
  };

  for (const call of calls) {
    const [a, b] = call.args as [Point, Point | number];
    switch (call.fn) {
      case 'cellsInRange':
        for (const cell of cellsOf(call, cut?.full ?? map).given) flat(cell, theme.accent, 0.22);
        frame(a, theme.accent);
        break;
      case 'adjacent': {
        const { given, cut: barred } = cellsOf(call, cut?.full ?? map);
        for (const cell of given) flat(cell, theme.good, 0.4, 0.18);
        for (const cell of barred) cross(cell, theme.bad);
        frame(a, theme.accent);
        break;
      }
      case 'lineOfSight':
        line(a, b as Point, call.result ? theme.good : theme.bad);
        break;
      case 'distance':
        line(a, b as Point, theme.muted, String(call.result));
        break;
    }
  }
}

/** A host call in words, for the overlay's list. */
export function describeCall(call: HostCall): string {
  const show = (value: Point | number) => (typeof value === 'number' ? String(value) : showCell(value));
  const result = Array.isArray(call.result) ? `${call.result.length} cells` : String(call.result);
  return `${call.fn}(${call.args.map(show).join(', ')}) → ${result}`;
}

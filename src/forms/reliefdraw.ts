// Draws a map with levels: its solid blocks shaded by height, an ink edge
// wherever the ground drops, and the cell layers on the floors of their cells.

import * as THREE from 'three';
import { cellKey, type Cell, type SpaceMap } from '../core.ts';
import { mix, type BoardKit, type Theme } from './form.ts';
import { domainOf, lookOf, patternLines, type BoundMap, type ValueLook } from './map.ts';
import { cutOf, GROUND_ORDER, reliefOf, type Relief, type Side } from './relief.ts';

/** A floor lies this far over the cell it covers, and what is on it a little higher. */
const LIFT = 0.012;

const light = (hex: string): number => [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0);

/** The color of ground at a height. The highest is the lightest in both themes. */
export function shadeOf(h: number, relief: Pick<Relief, 'lowest' | 'highest'>, theme: Pick<Theme, 'plane' | 'ink'>): string {
  const range = relief.highest - relief.lowest;
  if (range === 0) return theme.plane;
  // One drop alone is a mild step. A long range is spread over what ink the ground can take.
  const step = Math.min(0.16, 0.6 / range);
  const paper = light(theme.plane) > light(theme.ink);
  return mix(theme.plane, theme.ink, (paper ? relief.highest - h : h - relief.lowest) * step);
}

/** How wide the ink of an edge is, by how far the ground drops there. */
export const edgeWidth = (drop: number): number => Math.min(0.15, 0.03 + drop * 0.028);

export interface Floor {
  cell: Cell;
  look: ValueLook;
  /** How many other values lie under this one in its cell. */
  order: number;
  /** Nothing solid is right under it. */
  floats: boolean;
}

/**
 * What the layers draw: values on the floors of open cells, and colors for
 * solid ones. A value that goes on up a column, as fog does, is drawn once,
 * on the lowest floor it has.
 */
export function valuesOn(bound: BoundMap, map: SpaceMap, hidden: (layer: string) => boolean): { floors: Floor[]; tints: Map<string, ValueLook> } {
  const solid = new Set(map.blocksMove.map(cellKey));
  const tints = new Map<string, ValueLook>();
  const floors: Floor[] = [];
  const orders = new Map<string, number>();
  for (const layer of bound.layers) {
    if (hidden(layer.name)) continue;
    const domain = layer.type === 'number' ? domainOf(layer, cutOf(map)?.full ?? map) : undefined;
    const values = new Map(map.cells.map((cell) => [cellKey(cell), cell.values[layer.name]]));
    for (const cell of map.cells) {
      const value = cell.values[layer.name];
      const look = lookOf(layer, value, domain);
      if (!look) continue;
      const key = cellKey(cell);
      if (solid.has(key)) {
        if (look.given && !tints.has(key)) tints.set(key, look);
        continue;
      }
      const z = cell.z ?? 0;
      const below = cellKey({ x: cell.x, y: cell.y, z: z - 1 });
      if (z > 0 && !solid.has(below) && values.get(below) === value) continue;
      const order = orders.get(key) ?? 0;
      orders.set(key, order + 1);
      floors.push({ cell, look, order, floats: z > 0 && !solid.has(below) });
    }
  }
  return { floors, tints };
}

const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const upright = new THREE.Quaternion();

export function drawRelief(group: THREE.Group, bound: BoundMap, map: SpaceMap, relief: Relief, kit: BoardKit): void {
  const theme = kit.theme();
  const { floors, tints } = valuesOn(bound, map, kit.layerHidden);
  // A cut keeps the shades of the whole map, and draws what it cut through in ink.
  const cut = cutOf(map);
  const whole = cut ? reliefOf(cut.full)! : relief;
  const matrix = new THREE.Matrix4();
  const lines = (points: number[], color: string, opacity: number) => {
    if (points.length === 0) return;
    const mesh = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
    mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    group.add(mesh);
  };
  /** Flat squares of one material: at a corner, with a width and a depth. */
  const sheets = (squares: { x: number; y: number; w: number; d: number; h: number; color: string }[], opacity = 1) => {
    if (squares.length === 0) return;
    const material = new THREE.MeshBasicMaterial({ color: '#ffffff', ...(opacity < 1 ? { transparent: true, opacity, depthWrite: false } : {}) });
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, squares.length);
    squares.forEach(({ x, y, w, d, h, color }, index) => {
      mesh.setMatrixAt(index, matrix.compose(new THREE.Vector3(x + w / 2, h, y + d / 2), flat, new THREE.Vector3(w, d, 1)));
      mesh.setColorAt(index, new THREE.Color(color));
    });
    if (opacity === 1) mesh.renderOrder = GROUND_ORDER;
    group.add(mesh);
  };

  // The walls of each block, a cell at a time, so that a color the look gives stays with its cell.
  const hatch: number[] = [];
  const cells = relief.blocks.flatMap(({ x, y, from, to }) => Array.from({ length: to - from }, (_, index) => ({ x, y, z: from + index, top: from + index === to - 1 })));
  const tinted = (x: number, y: number, z: number): string => {
    if (z === cut?.level) return theme.ink;
    const shade = shadeOf(z + 1, whole, theme);
    const look = tints.get(cellKey({ x, y, z }));
    // The look's color goes over the shade, so that the ground still rises and falls.
    return look && /^#[0-9a-f]{6}$/i.test(look.color) ? mix(shade, look.color, 0.3) : shade;
  };
  if (cells.length > 0) {
    const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: '#ffffff' }), cells.length);
    cells.forEach(({ x, y, z }, index) => {
      walls.setMatrixAt(index, matrix.compose(new THREE.Vector3(x + 0.5, z + 0.5, y + 0.5), upright, new THREE.Vector3(1, 1, 1)));
      walls.setColorAt(index, new THREE.Color(tinted(x, y, z)).multiplyScalar(0.7));
    });
    walls.renderOrder = GROUND_ORDER;
    group.add(walls);
  }

  // The tops of the blocks, and the bottom of the map where a column holds none.
  const grounded = new Set(relief.blocks.filter((block) => block.from === 0).map(({ x, y }) => cellKey({ x, y })));
  const tops = [
    ...cells.filter((cell) => cell.top).map(({ x, y, z }) => ({ x, y, h: z + 1, color: tinted(x, y, z) })),
    ...relief.columns.filter(({ x, y }) => !grounded.has(cellKey({ x, y })))
      .map(({ x, y }) => ({ x, y, h: 0, color: shadeOf(0, whole, theme) })),
  ];
  sheets(tops.map((top) => ({ ...top, w: 1, d: 1, h: top.h + 0.002 })));
  const grid: number[] = [];
  for (const { x, y, h } of tops) grid.push(x, h + 0.006, y, x + 1, h + 0.006, y, x, h + 0.006, y, x, h + 0.006, y + 1);
  lines(grid, theme.ink, 0.16);
  for (const cell of cells) if (cell.top && cell.z !== cut?.level) patternLines(hatch, tints.get(cellKey(cell))?.pattern, cell.x, cell.z + 1.009, cell.y);

  // Each value after the first in a cell is drawn inside the one before, so that all of them show.
  const square = ({ cell, look, order }: Floor) => {
    const inset = Math.min(0.4, order * 0.13);
    const h = (cell.z ?? 0) + LIFT + order * 0.003;
    const color = look.pattern ? `#${new THREE.Color(look.color).lerp(new THREE.Color(theme.plane), 0.65).getHexString()}` : look.color;
    if (order === 0) patternLines(hatch, look.pattern, cell.x, h + 0.001, cell.y);
    return { x: cell.x + inset, y: cell.y + inset, w: 1 - inset * 2, d: 1 - inset * 2, h, color };
  };
  sheets(floors.filter((floor) => !floor.floats).map(square));
  // What hangs in the air is thin, so that what is under it shows.
  sheets(floors.filter((floor) => floor.floats).map(square), 0.35);
  lines(hatch, theme.ink, 0.45);

  const sides: Record<Side, (x: number, y: number, t: number) => [number, number, number, number]> = {
    n: (x, y, t) => [x, y, 1, t], s: (x, y, t) => [x, y + 1 - t, 1, t], w: (x, y, t) => [x, y, t, 1], e: (x, y, t) => [x + 1 - t, y, t, 1],
  };
  sheets(relief.edges.map(({ x, y, side, h, drop }) => {
    const [left, top, w, d] = sides[side](x, y, edgeWidth(drop));
    return { x: left, y: top, w, d, h: h + 0.03, color: theme.ink };
  }));
}

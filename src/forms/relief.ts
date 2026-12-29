// A map with levels as ground that rises and falls (`docs/board.md`). Each
// column of cells is as high as its top solid cell, and has an edge where it
// drops to a neighbor. Heights are in cells, up from the bottom of level 0.

import type { Cell, SpaceMap } from '../core.ts';

/** A side of a cell's square, by the neighbor it faces: `n` is `y - 1`. */
export type Side = 'n' | 'e' | 's' | 'w';

/** Solid cells of one column with no gap between them, from the bottom of the lowest to the top of the highest. */
export interface Block {
  x: number;
  y: number;
  from: number;
  to: number;
}

export interface Relief {
  /** Every column in row order: `h` is the top of its highest solid cell, 0 when none is. */
  columns: { x: number; y: number; h: number }[];
  /** Where a column drops to a neighbor, on the higher one's side. The map's own border is no drop. */
  edges: { x: number; y: number; side: Side; h: number; drop: number }[];
  blocks: Block[];
  /** The height most columns have, the lower of two as common: the ground the board is looked at by. */
  base: number;
  lowest: number;
  highest: number;
}

/** The ground's place in the order of drawing: before everything that stands on it. */
export const GROUND_ORDER = -3;

const SIDES: [Side, number, number][] = [['n', 0, -1], ['e', 1, 0], ['s', 0, 1], ['w', -1, 0]];

function build(map: SpaceMap): Relief {
  const { width, height } = map;
  const solid: number[][] = Array.from({ length: width * height }, () => []);
  for (const cell of map.blocksMove) solid[cell.y * width + cell.x].push(cell.z ?? 0);
  const blocks: Block[] = [];
  const columns = solid.map((levels, index) => {
    const [x, y] = [index % width, Math.floor(index / width)];
    levels.sort((a, b) => a - b);
    for (const z of levels) {
      const last = blocks.at(-1);
      if (last && last.x === x && last.y === y && last.to === z) last.to = z + 1;
      else blocks.push({ x, y, from: z, to: z + 1 });
    }
    return { x, y, h: levels.length ? levels.at(-1)! + 1 : 0 };
  });
  const edges = columns.flatMap(({ x, y, h }) => SIDES.flatMap(([side, dx, dy]) => {
    const [nx, ny] = [x + dx, y + dy];
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) return [];
    const drop = h - columns[ny * width + nx].h;
    return drop > 0 ? [{ x, y, side, h, drop }] : [];
  }));
  const count = new Map<number, number>();
  for (const { h } of columns) count.set(h, (count.get(h) ?? 0) + 1);
  const heights = [...count.keys()].sort((a, b) => a - b);
  const base = heights.reduce((best, h) => (count.get(h)! > count.get(best)! ? h : best), heights[0] ?? 0);
  return { columns, edges, blocks, base, lowest: heights[0] ?? 0, highest: heights.at(-1) ?? 0 };
}

const known = new WeakMap<SpaceMap, Relief>();

/** The relief of a map with levels, worked out once for each map; undefined for a flat one. */
export function reliefOf(map: SpaceMap): Relief | undefined {
  if (map.levels === undefined) return undefined;
  let relief = known.get(map);
  if (!relief) known.set(map, relief = build(map));
  return relief;
}

/** The squares of a thing `size` cells on a side from a corner, those on the map alone. */
export function squaresFrom(map: SpaceMap, corner: { x: number; y: number }, size: number): { x: number; y: number }[] {
  const squares = [];
  for (let y = corner.y; y < corner.y + size; y++) {
    for (let x = corner.x; x < corner.x + size; x++) if (x >= 0 && y >= 0 && x < map.width && y < map.height) squares.push({ x, y });
  }
  return squares;
}

/** How a thing at a cell stands to the ground under and over it: how many levels up it is, and whether something solid covers it. */
export function standing(map: SpaceMap, relief: Relief, corner: Cell, size: number): { up: number; covered: boolean } {
  const h = corner.z ?? 0;
  const under = squaresFrom(map, corner, size);
  const top = Math.max(0, ...under.map(({ x, y }) => relief.columns[y * map.width + x].h));
  const over = relief.blocks.some((block) => block.to > h && under.some(({ x, y }) => x === block.x && y === block.y));
  return { up: Math.max(0, h - top), covered: over };
}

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

const cuts = new WeakMap<SpaceMap, Map<number, SpaceMap>>();
const made = new WeakMap<SpaceMap, { level: number; full: SpaceMap }>();

/**
 * A map with levels cut at one of them: the cells above are left out, so the
 * forms draw what is left as they draw any map. A flat map, or no level, gives
 * the map as it is. The same cut of the same map is the same object.
 */
export function cutAt(map: SpaceMap, level: number | null): SpaceMap {
  // A level the map lacks, as another variant's board may be given, cuts nothing.
  if (level === null || map.levels === undefined || level >= map.levels) return map;
  let held = cuts.get(map);
  if (!held) cuts.set(map, held = new Map());
  let cut = held.get(level);
  if (!cut) {
    const under = (cell: { z?: number }) => (cell.z ?? 0) <= level;
    cut = { ...map, blocksMove: map.blocksMove.filter(under), blocksSight: map.blocksSight.filter(under), cells: map.cells.filter(under) };
    held.set(level, cut);
    made.set(cut, { level, full: map });
  }
  return cut;
}

/** The level a map was cut at and the whole map it was cut from, when it is a cut. */
export const cutOf = (map: SpaceMap): { level: number; full: SpaceMap } | undefined => made.get(map);

/** The height of the ground over a square: the top of its column, 0 on a flat map and off the map. */
export function heightOf(map: SpaceMap, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return 0;
  return reliefOf(map)?.columns[y * map.width + x].h ?? 0;
}

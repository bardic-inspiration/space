// Looking into a map level by level (`docs/board.md`): what of a layout is
// drawn, and which cell lies under the pointer. A board takes its level from
// the map it shows, which `cutAt` cut.

import type { Cell, SpaceMap } from '../core.ts';
import { cutOf, heightOf, reliefOf } from '../forms/relief.ts';
import type { Sight } from '../forms/form.ts';
import type { Instrument } from '../present/presentation.ts';
import type { Effect } from '../present/effects.ts';
import type { BoardPoint, ItemBase } from '../present/types.ts';

/** Whether a height is above the level: the floor of that level itself is not. */
export const isAbove = (h: number | undefined, level: number | null | undefined): boolean => level != null && h !== undefined && h > level;

type Layout = { instrument: Instrument; items: ItemBase[] }[];

/** A layout without the components above the level its map was cut at. */
export function shownOn(layout: Layout, map: SpaceMap | undefined): Layout {
  const level = map && cutOf(map)?.level;
  if (level === undefined) return layout;
  return layout.map(({ instrument, items }) => ({ instrument, items: items.flatMap((item) => {
    // A shape over several cells keeps those the cut leaves.
    if (item.cells) {
      const cells = item.cells.filter((cell) => !isAbove(cell.h, level));
      return cells.length > 0 ? [{ ...item, cells }] : [];
    }
    return isAbove(item.point?.h, level) ? [] : [item];
  }) }));
}

/** How many pieces of a layout stand above a level: entities, however many instruments each has. */
export function aboveOf(layout: Layout, level: number): number {
  return new Set(layout.flatMap(({ items }) => items.filter((item) => isAbove(item.point?.h, level)).map((item) => item.entity ?? item.key))).size;
}

/** An effect as it shows on a map cut at a level: its cells above are left out, and anything else that reaches above. */
export function effectOn(effect: Effect, level: number | null): Effect | null {
  if (level === null) return effect;
  if ('point' in effect) return isAbove(effect.point.h, level) ? null : effect;
  if (effect.kind !== 'cells') return effect.points.some((point) => isAbove(point.h, level)) ? null : effect;
  const points = effect.points.filter((point) => !isAbove(point.h, level));
  return points.length ? { ...effect, points } : null;
}

/** How finely a tilted ray is followed down through the ground, in levels. */
const STEP = 1 / 8;

/**
 * The cell under the pointer, and where on the ground it was met. On a map
 * with levels that is the cell that rests on top of the column the line of
 * sight hits, or the cell of the level the map is cut at. The cell is null off
 * the map, and on a plane with no grid.
 */
export function cellUnder(map: SpaceMap, sight: Sight): { point: BoardPoint; cell: Cell | null } {
  const on = (point: BoardPoint) => {
    const [x, y] = [Math.floor(point.x), Math.floor(point.y)];
    return map.grid === 'square' && x >= 0 && y >= 0 && x < map.width && y < map.height ? { x, y } : null;
  };
  const relief = reliefOf(map);
  if (!relief) {
    const point = sight(undefined);
    return { point, cell: on(point) };
  }
  const level = cutOf(map)?.level;
  if (level !== undefined) {
    // What is solid on the level is drawn one higher, as cut.
    const top = sight(level + 1);
    const column = on(top);
    if (column && heightOf(map, column.x, column.y) === level + 1) return { point: top, cell: { ...column, z: level } };
    const point = sight(level);
    const square = on(point);
    return { point, cell: square && { ...square, z: level } };
  }
  for (let h = relief.highest; h >= 0; h -= STEP) {
    const point = sight(h);
    const square = on(point);
    if (square && heightOf(map, square.x, square.y) >= h) {
      return { point: { ...point, h: heightOf(map, square.x, square.y) }, cell: { ...square, z: Math.min(heightOf(map, square.x, square.y), map.levels! - 1) } };
    }
  }
  return { point: sight(undefined), cell: null };
}

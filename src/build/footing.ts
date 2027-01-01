// Where an entity may be put: every cell it covers, `size` on a side from its
// lowest corner, is on the map and not solid (`docs/building.md`).

import { showCell, type Cell, type SpaceMap } from '../core.ts';
import type { Footprint } from '../present/types.ts';

/**
 * Why it can't stand with its lowest corner there, or null. A cell and a size are whole numbers, the size one
 * or more, and a flat map has level 0 alone. With no map, core alone says.
 */
export function refusedCell(at: Cell, map: SpaceMap | undefined, size = 1): string | null {
  if (!map) return null;
  const vertical = map.levels !== undefined;
  const given = [at.x, at.y, ...(at.z === undefined ? [] : [at.z])];
  if (!given.every(Number.isInteger)) return `A cell is whole numbers: (${given.join(', ')}) is not.`;
  if (!Number.isInteger(size) || size < 1) return `The size ${size} is not a whole number of cells, one or more.`;
  if (!vertical && (at.z ?? 0) !== 0) return `The map has no cell (${given.join(', ')}): it has no levels.`;
  const parts = vertical ? ([['x', map.width], ['y', map.height], ['level', map.levels!]] as const) : ([['x', map.width], ['y', map.height]] as const);
  const corner = [at.x, at.y, ...(vertical ? [at.z ?? 0] : [])];
  const where = `(${corner.join(', ')})`;
  const wrong = parts.findIndex(([, side], index) => corner[index] < 0 || corner[index] >= side);
  if (wrong >= 0) return `The map has no cell ${where}: its ${parts[wrong][0]} runs from 0 to ${parts[wrong][1] - 1}.`;
  const covers = size > 1 ? `, ${size} by ${size} from ${where},` : ` ${where}`;
  if (at.x + size > map.width || at.y + size > map.height) return `The space${covers} leaves the map.`;
  const solid = map.blocksMove.some((held) => (held.z ?? 0) === (at.z ?? 0) && held.x >= at.x && held.x < at.x + size && held.y >= at.y && held.y < at.y + size);
  return solid ? (size > 1 ? `The space${covers} is partly solid.` : `The cell ${where} is solid.`) : null;
}

/** Whether an entity may be put with its lowest corner at a cell, and what its author is to check. */
export interface Placing {
  /** Why it can't stand there, or null. */
  refusal: string | null;
  /** Said when it is put there on less than the whole answer, or null. */
  warning: string | null;
}

/**
 * The one answer to whether an entity may stand at a cell, for the Build form,
 * a drop on the board and any other host of the board. One cell is checked for
 * a footprint of one cell, and for one whose size is not known yet, which is
 * warned of; a known size has its whole square checked.
 */
export function placement(at: Cell, map: SpaceMap | undefined, foot: Footprint = { size: 1 }): Placing {
  const refusal = refusedCell(at, map, foot.unresolved ? 1 : foot.size);
  const warning = !refusal && foot.unresolved ? `Its size can’t be worked out, so only the cell ${showCell(at)} was checked for solid ground.` : null;
  return { refusal, warning };
}

/**
 * Where a drag leaves an entity: as far from where it stood as the cell dropped
 * on is from the cell grabbed, whichever of its cells that was, and kept on the
 * map. Where that level is in the ground or off the map, it takes the level of
 * the cell dropped on. Null when it can't stand there either.
 */
export function movedTo(at: Cell, from: Cell, to: Cell, map: SpaceMap | undefined, size = 1): Cell | null {
  const kept = (value: number, side: number | undefined) => (side === undefined ? value : Math.max(0, Math.min(side - size, value)));
  const moved = { x: kept(at.x + to.x - from.x, map?.width), y: kept(at.y + to.y - from.y, map?.height) };
  const levels = at.z === undefined || from.z === undefined || to.z === undefined ? [to.z] : [at.z + to.z - from.z, to.z];
  return levels.map((z): Cell => (z === undefined ? moved : { ...moved, z })).find((cell) => !refusedCell(cell, map, size)) ?? null;
}

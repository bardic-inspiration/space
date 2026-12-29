// The one door to core. Core is a dependency pinned to a commit (S3), and
// that commit is part of every variant hash. `core/*` is the package's own
// folder, past its closed `exports`: see `tsconfig.json` and `vite.config.ts`.

export * from 'core/src/index.ts';
export { isStepAligned } from 'core/src/runtime/range.ts';
export type { RangeSpec } from 'core/src/runtime/match.ts';
export { showType, parseType } from 'core/src/types.ts';
export type { ValueType } from 'core/src/types.ts';
export type { FieldSpec, KindSpec, IntentSpec, SignalSpec } from 'core/src/compile/program.ts';
export { buildMap, fitsRuleset, isVertical } from 'core/src/runtime/map.ts';
export { expandPatterns, layer as mergeLayers, type LayerInput } from 'core/src/compile/layers.ts';
export { authorAt, listedModules, type Ownership } from 'core/src/compile/modules.ts';
export { cellKey, neighborsOf } from 'core/src/lib/functions.ts';
export { evidenceOf, type Evidence } from 'core/src/runtime/request.ts';
export { agentViewOf } from 'core/src/runtime/session.ts';
export { toldEntries, withoutUntold } from 'core/src/runtime/told.ts';

import type { SpaceMap } from 'core/src/index.ts';

/** A cell of a map: with a `z`, its level, when the map has levels, and without one when it is flat. */
export interface Cell {
  x: number;
  y: number;
  z?: number;
}

/** Whether two cells are the same one. */
export const sameCell = (a: Cell, b: Cell): boolean => a.x === b.x && a.y === b.y && a.z === b.z;

/** A cell as text: `(3, 4)` on a flat map, `(3, 4, 2)` on one with levels. */
export const showCell = (cell: Cell): string => (cell.z === undefined ? `(${cell.x}, ${cell.y})` : `(${cell.x}, ${cell.y}, ${cell.z})`);

/**
 * A square of a map as a cell. On a map with levels that is the highest cell
 * of its column that blocks movement, or the one on level 0.
 */
export function cellOf(map: SpaceMap, square: { x: number; y: number }): Cell {
  const { x, y } = square;
  if (map.levels === undefined) return { x, y };
  return { x, y, z: map.blocksMove.reduce((top, cell) => (cell.x === x && cell.y === y ? Math.max(top, cell.z ?? 0) : top), 0) };
}

/** Whether a value is a cell and nothing else. */
export function isCell(value: unknown): value is Cell {
  if (typeof value !== 'object' || value === null) return false;
  const keys = Object.keys(value);
  return keys.length === ('z' in value ? 3 : 2) && ['x', 'y', ...('z' in value ? ['z'] : [])].every((key) => typeof (value as Record<string, unknown>)[key] === 'number');
}

declare const __CORE_COMMIT__: string;
/** The core commit this build of the studio runs. */
export const CORE_COMMIT: string = __CORE_COMMIT__;

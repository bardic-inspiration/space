// The table: the stage of a look for a ruleset with no grid or no space. With
// a map it adds places to it; with none it is a plane of its own. It is drawn
// as a map with no grid (`docs/board.md`).

import type { SpaceMap } from '../core.ts';
import type { CheckContext, InstrumentDoc, PlaceDoc } from '../present/types.ts';
import type { ContainerForm } from './form.ts';
import { mapForm, type BoundMap, type MapItem } from './map.ts';

export interface BoundTable extends BoundMap {
  /** The map with the table's places added, or the table itself when there is no map. */
  stage(map: SpaceMap | undefined): SpaceMap;
}

const placeOf = ({ at, size }: PlaceDoc) => ({ x: at![0], y: at![1], ...(size ? { width: size[0], height: size[1] } : {}) });

function check(name: string, doc: InstrumentDoc, ctx: CheckContext): BoundTable | undefined {
  const { registry, scenario } = ctx;
  if (registry.hasSpace && registry.space.grid === 'square') {
    ctx.issue('', 'the ruleset has a grid, so its map is the stage: a table is for one with no grid or no space');
    return undefined;
  }
  for (const key of ['of', 'at', 'board'] as const) if (doc[key] !== undefined) ctx.issue(`.${key}`, `a table is the stage: it has no \`${key}\``);
  for (const key of ['layers', 'checker'] as const) if (doc[key] !== undefined) ctx.issue(`.${key}`, `a table has no cells: \`${key}\` is for a map with a grid`);
  const size = Array.isArray(doc.size) && doc.size.every((side) => side > 0) ? doc.size : undefined;
  if (registry.hasSpace) {
    if (doc.size !== undefined) ctx.issue('.size', 'the map has its own size');
  } else if (!size) {
    ctx.issue('.size', 'a table with no map needs `size`: `[width, height]`');
    return undefined;
  }
  // The map's places stand where the map has them: only their looks are the table's to give.
  const mapped = new Set([...Object.keys(scenario.map?.places ?? {}), ...(registry.hasSpace ? registry.space.places ?? [] : [])]);
  const own: SpaceMap['places'] = {};
  for (const [place, look] of Object.entries(doc.places ?? {})) {
    if (mapped.has(place)) continue;
    if (look.at) own[place] = placeOf(look);
    else ctx.issue(`.places.${place}`, `the map has no place called "${place}", so it needs \`at\``);
  }
  const bare: SpaceMap | undefined = size && !registry.hasSpace
    ? { grid: 'none', adjacency: 8, corners: 'open', unit: 1, width: size[0], height: size[1], defaults: {}, cells: [], blocksMove: [], blocksSight: [], places: own }
    : undefined;
  // One map for one map given: the board draws the ground again only when its identity changes.
  const staged = new WeakMap<SpaceMap, SpaceMap>();
  const stage = (map: SpaceMap | undefined): SpaceMap => {
    if (!map || map === bare) return bare!;
    let found = staged.get(map);
    if (!found) {
      found = { ...map, places: { ...own, ...map.places } };
      staged.set(map, found);
      staged.set(found, found);
    }
    return found;
  };
  return { name, doc, layers: [], places: doc.places ?? {}, stage };
}

export const tableForm: ContainerForm<BoundTable, MapItem> = {
  id: 'table', role: 'container', check, layout: mapForm.layout, mount: mapForm.mount, locate: mapForm.locate,
  stage: (bound, map) => bound.stage(map),
  inline: () => null,
};

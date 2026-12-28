// Entity placement (spec 11): edits to a scenario document. Each changes the
// text of the one node it is about, so the file keeps its comments and its
// shape (see `yamledit.ts`).

import type { Scenario } from '../core.ts';
import { appendItem, removeItem, setKey } from '../project/yamledit.ts';
import { parse } from 'yaml';

/**
 * Where an entity is in a scenario's `entities` list, or -1 for one the list
 * doesn't hold, such as what came with a placed one. An entity with no id of
 * its own is found by the id core gave it: `wolf#2`, or a shared entry's own.
 */
export function entityIndex(scenario: Scenario, id: string): number {
  const entities = scenario.doc.entities ?? [];
  const named = entities.findIndex((entity) => entity.id === id);
  if (named >= 0) return named;
  const created = scenario.setup.flatMap((event) => (event.t === 'create' ? [event.id] : []));
  const shared = (from: string | undefined) => from !== undefined && created.includes(from) && !entities.some((entity) => entity.id === from);
  if (shared(id)) return entities.findIndex((entity) => entity.id === undefined && entity.from === id);
  const unnamed = entities.flatMap((entity, index) => (entity.id === undefined && !shared(entity.from) ? [index] : []));
  return unnamed[created.filter((made) => /^[^#]+#\d+$/.test(made)).indexOf(id)] ?? -1;
}

/** Rewrites one field of an entity: a `cell` field as its coordinates, or as a place's name. */
export function setField(text: string, index: number, field: string, value: unknown): string {
  const entity = (parse(text) as { entities?: { fields?: unknown }[] }).entities?.[index];
  if (!entity) throw new Error(`the scenario has no entity ${index}`);
  return entity.fields === undefined ? setKey(text, ['entities', index], 'fields', { [field]: value }) : setKey(text, ['entities', index, 'fields'], field, value);
}

export function addEntity(text: string, entity: { id?: string; kind: string; fields: Record<string, unknown> }): string {
  return appendItem(text, 'entities', { ...(entity.id ? { id: entity.id } : {}), kind: entity.kind, fields: entity.fields });
}

export interface LinkDoc {
  rel: string;
  from: string;
  to: string;
}

/** A scenario's links, as written. */
export const linksOf = (doc: unknown): LinkDoc[] => ((doc as { links?: LinkDoc[] } | undefined)?.links ?? []);

/** Removes an entity, and every link to or from it. */
export function deleteEntity(text: string, index: number, id: string): string {
  let next = text;
  const links = linksOf(parse(text));
  for (let at = links.length - 1; at >= 0; at--) if (links[at].from === id || links[at].to === id) next = removeItem(next, 'links', at);
  return removeItem(next, 'entities', index);
}

export const addLink = (text: string, link: LinkDoc): string => appendItem(text, 'links', { rel: link.rel, from: link.from, to: link.to });

export function removeLink(text: string, link: LinkDoc): string {
  const at = linksOf(parse(text)).findIndex((held) => held.rel === link.rel && held.from === link.from && held.to === link.to);
  return at < 0 ? text : removeItem(text, 'links', at);
}

// What a ruleset's content offers a scenario, and how an entity placed `from`
// an entry reads beside it. Content is read as its documents are written, so
// what an entity overrides is compared with what its entry says.

import type { KindSpec, ScenarioDoc } from '../core.ts';

export interface Entry {
  id: string;
  kind: string;
  /** The entry's `name` field, or its id when it has none. */
  name: string;
  fields: Record<string, unknown>;
}

type ScenarioEntity = NonNullable<ScenarioDoc['entities']>[number];

/** The entries of the loaded content documents, in their order. */
export function contentEntries(docs: unknown[]): Entry[] {
  return docs.flatMap((doc) => Object.entries((doc as { entries?: Record<string, { kind: string; fields?: Record<string, unknown> }> } | null | undefined)?.entries ?? {})
    .map(([id, { kind, fields = {} }]): Entry => ({ id, kind, name: typeof fields.name === 'string' ? fields.name : id, fields })));
}

/** The entries whose name or id holds the text, by kind, each kind in the order the content first names it. */
export function findEntries(entries: Entry[], text: string): [string, Entry[]][] {
  const sought = text.trim().toLowerCase();
  const found = new Map<string, Entry[]>();
  for (const entry of entries) {
    if (!entry.name.toLowerCase().includes(sought) && !entry.id.toLowerCase().includes(sought)) continue;
    const held = found.get(entry.kind);
    if (held) held.push(entry);
    else found.set(entry.kind, [entry]);
  }
  return [...found];
}

/** An id made from an entry's: the entry's own when it is free, else with a number. */
export function freeId(from: string, taken: ReadonlySet<string>): string {
  if (!taken.has(from)) return from;
  let number = 2;
  while (taken.has(`${from}-${number}`)) number++;
  return `${from}-${number}`;
}

/** The fields a scenario must give: those with no value of their own that the entry doesn't give. */
export function mustGive(kind: KindSpec, entry?: Pick<Entry, 'fields'>): string[] {
  return [...kind.fields.values()].filter((field) => field.default === undefined && !field.init && !(entry && field.name in entry.fields)).map((field) => field.name);
}

/**
 * An entity's fields as three lists: what only the scenario gives, what it
 * gives over its entry or a default, and what it takes from its entry.
 */
export function fieldsOf(kind: KindSpec, entry: Entry | undefined, own: Record<string, unknown>): { given: string[]; overridden: string[]; inherited: string[] } {
  const required = mustGive(kind, entry);
  const names = Object.keys(own).filter((name) => !required.includes(name));
  return {
    given: entry ? required : [...new Set([...required, ...Object.keys(own)])],
    overridden: entry ? names : [],
    inherited: Object.keys(entry?.fields ?? {}).filter((name) => !(name in own)),
  };
}

const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted)
  : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sorted(item)])) : value);

/** Whether two field values are written alike, whatever the order of a map's keys. */
export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

export interface Listed {
  index: number;
  id: string;
  entity: ScenarioEntity;
}

/**
 * The entities a scenario's text writes, each with its id. `made` maps the
 * index of one written without an id to the id core gave it, when it did.
 */
export function listed(entities: ScenarioEntity[], made: ReadonlyMap<number, string>): Listed[] {
  return entities.map((entity, index) => ({ index, entity, id: entity.id ?? made.get(index) ?? entity.from ?? `#${index + 1}` }));
}

/** What core refuses about one entry of the list: it names one by its place, or by its id. */
export function refusalsOf<T extends { path: string }>(issues: T[], { index, id }: Listed): T[] {
  const names = [`scenario.entities.${index}`, `scenario.entities.${id}`];
  return issues.filter((issue) => names.some((name) => issue.path === name || issue.path.startsWith(`${name}.`)));
}

// What agents are told, and what of an entity is worth reading
// (`docs/inspecting.md`). Read from states, so that it holds however core
// writes the entries.

import { evidenceOf, type Evidence, type GameEvent, type KindSpec, type Registry, type State, type Value } from '../core.ts';

/** Whether an entry is one of what an agent is told, forgets or is made to recall. */
export const isTold = (entry: GameEvent): boolean => entry.t === 'observe' || entry.t === 'withdraw' || entry.t === 'memory';

export interface ToldReport {
  type: string;
  key: string;
  fields: Readonly<Record<string, Value>>;
  /** True when the last entry added or changed it. */
  changed: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function listed(now: Evidence, then: Evidence | undefined): ToldReport[] {
  return Object.entries(now).flatMap(([type, reports]) => {
    const held = new Map(then?.[type]?.map((report) => [report.key, report.fields]));
    return reports.map(({ key, fields }) => ({ type, key, fields, changed: !held.has(key) || !same(held.get(key), fields) }));
  });
}

/** The reports a live agent holds and what it recalls, as `match.experience` gives them, by type and then key. */
export function toldOf(registry: Registry, state: State, before: State, agent: string): { reports: ToldReport[]; recall: ToldReport[] } {
  const now = evidenceOf(registry, state, agent);
  // An agent that wasn't there before has had everything just now.
  const then = evidenceOf(registry, before, agent);
  return { reports: listed(now.reports, then.reports), recall: listed(now.recall, then.recall) };
}

export interface ReadField {
  name: string;
  value: Value;
  /** True when the last entry changed it. */
  changed: boolean;
  /** True when it is away from its default, has none, or just changed. */
  worth: boolean;
}

/** An entity's fields, each marked with whether it is worth reading. */
export function worthReading(kind: KindSpec, entity: State['entities'][string], before: State['entities'][string] | undefined): ReadField[] {
  return Object.entries(entity.fields).map(([name, value]) => {
    const changed = !same(before?.fields[name], value);
    const fallback = kind.fields.get(name)?.default;
    return { name, value, changed, worth: changed || fallback === undefined || !same(fallback, value) };
  });
}

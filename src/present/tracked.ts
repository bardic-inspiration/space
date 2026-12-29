// Token readouts share the same checked readers as the instruments.
import type { State } from '../core.ts';
import { boundField, reader } from './reader.ts';
import type { CheckContext, PresentationDoc, Reader, TrackedDoc } from './types.ts';

export interface Readout {
  label: string;
  text: string;
  fraction?: number;
  always: boolean;
  field?: string;
}

export function bindTracked(ctx: CheckContext, tracked: PresentationDoc['tracked']) {
  type Read = (state: State, id: string) => Readout;
  const kinds = new Map<string, { defaults: Read[]; entities: Map<string, Read[]> }>();
  for (const [of, lists] of Object.entries(tracked ?? {})) {
    const path = `tracked.${of}`;
    if (!ctx.registry.kinds.has(of)) {
      ctx.issue(path, `the ruleset declares no kind "${of}"`);
      continue;
    }
    const bind = (list: TrackedDoc[], key: string) => list.map((doc, index): Read => {
      const at = `${path}.${key}.${index}`;
      const bar = doc.display === 'bar';
      const numbers = ['int', 'number'];
      const value = reader(ctx, doc.value, `${at}.value`, { of, expect: bar ? numbers : [...numbers, 'string'] })?.read;
      const max = doc.max === undefined ? undefined : reader(ctx, doc.max, `${at}.max`, { of, expect: numbers })?.read;
      const direct = boundField(doc.value);
      const field = direct && 'field' in direct ? direct.field : undefined;
      return (state, id) => {
        const read = (get?: Reader) => {
          try { return get?.(state, id); } catch { return null; }
        };
        const current = read(value);
        if (value?.hidden?.(state, id)) return { label: doc.label, text: '?', always: doc.always === true, field };
        const limit = doc.max === undefined ? 1 : read(max);
        const result: Readout = { label: doc.label, text: '—', always: doc.always === true, field };
        if (typeof current === 'string') result.text = current;
        if (typeof current === 'number' && Number.isFinite(current)) {
          result.text = String(+current.toFixed(4));
          if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
            if (doc.max !== undefined) result.text += ` / ${limit}`;
            if (bar) result.fraction = Math.max(0, Math.min(1, current / limit));
          }
        }
        return result;
      };
    });
    const scenario = ctx.scenario.doc.scenario.id;
    const defaults = lists.scenarios && Object.hasOwn(lists.scenarios, scenario)
      ? bind(lists.scenarios[scenario], `scenarios.${scenario}`) : bind(lists.default ?? [], 'default');
    const entities = new Map(Object.entries(lists.entities ?? {}).map(([id, list]) => [id, bind(list, `entities.${id}`)]));
    kinds.set(of, { defaults, entities });
  }
  return (state: State, id: string): Readout[] => {
    const lists = kinds.get(state.entities[id]?.kind);
    return lists ? (lists.entities.get(id) ?? lists.defaults).map((read) => read(state, id)) : [];
  };
}

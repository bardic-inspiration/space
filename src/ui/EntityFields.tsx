// An entity's stored fields, as the inspector lists them in Run and in Build:
// those worth reading, or all of them, or those a filter names.

import { useState, type ReactNode } from 'react';
import type { KindSpec, State, Value } from '../core.ts';
import { worthReading } from '../log/told.ts';

export function Fields({ rows }: { rows: [string, ReactNode, boolean?][] }) {
  return (
    <table className="fields"><tbody>
      {rows.map(([name, value, changed]) => <tr key={name} className={changed ? 'changed' : ''}><th>{name}</th><td>{value}</td></tr>)}
    </tbody></table>
  );
}

/**
 * The filter, the **All fields** switch and the fields they leave. `before` is
 * the entity as it was, to mark what just changed: itself, where nothing has.
 * The filter and the switch start over for another entity when it is keyed by
 * one.
 */
export function EntityFields({ kind, entity, before, show }: {
  kind: KindSpec;
  entity: State['entities'][string];
  before: State['entities'][string] | undefined;
  show(name: string, value: Value): ReactNode;
}) {
  const [filter, setFilter] = useState('');
  const [all, setAll] = useState(false);
  const fields = worthReading(kind, entity, before);
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  // A filter looks over every field, whether or not it is worth reading.
  const listed = fields.filter((field) => (words.length > 0 ? words.every((word) => field.name.toLowerCase().includes(word)) : all || field.worth));
  return (
    <>
      <div className="row">
        <input
          type="search" className="field-filter" aria-label="Filter fields" placeholder={`Filter ${fields.length} fields`} value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Escape' && filter) { event.stopPropagation(); setFilter(''); } }}
        />
        <label><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} /> All fields</label>
      </div>
      {listed.length > 0 ? <Fields rows={listed.map(({ name, value, changed }) => [name, show(name, value), changed])} />
        : <p className="hint">{words.length > 0 ? 'No field matches.' : 'Every field is at its default.'}</p>}
    </>
  );
}

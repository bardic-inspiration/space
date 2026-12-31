// Where a ruleset keeps a card as its number (`docs/inspecting.md`). A list of
// numbers may hold cards. A number alone is often a count or a bet, so it is
// taken for a card only when it is named `card` or the look shows it as one.

import type { ValueType } from '../core.ts';

/** Whether a field, param or report field of this name and type can hold a card. `drawn` names those the look shows as cards. */
export function holdsCard(name: string, type: ValueType | undefined, drawn: ReadonlySet<string>): boolean {
  if (type?.k === 'list') return holdsCard(name, type.of, new Set([name]));
  return type?.k === 'int' && (name === 'card' || drawn.has(name));
}

/** What a look shows as cards: the names of fields and globals, and the fields of reports it words as cards. */
export interface CardNames {
  drawn: ReadonlySet<string>;
  told: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * Whether a report's field holds cards. One the look words as cards does. In a
 * report that names its cards `cards`, another list doesn't, as gin's `left`.
 */
export function toldHoldsCard(report: string, fields: ReadonlyMap<string, ValueType> | undefined, name: string, look: CardNames): boolean {
  const type = fields?.get(name);
  if (look.told.get(report)?.has(name)) return holdsCard(name, type, new Set([name]));
  if (fields?.has('cards') && name !== 'cards' && !look.drawn.has(name) && type?.k === 'list') return false;
  return holdsCard(name, type, look.drawn);
}

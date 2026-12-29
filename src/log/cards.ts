// Where a ruleset keeps a card as its number (`docs/inspecting.md`). A list of
// numbers may hold cards. A number alone is often a count or a bet, so it is
// taken for a card only when it is named `card` or the look shows it as one.

import type { ValueType } from '../core.ts';

/** Whether a field, param or report field of this name and type can hold a card. `drawn` names those the look shows as cards. */
export function holdsCard(name: string, type: ValueType | undefined, drawn: ReadonlySet<string>): boolean {
  if (type?.k === 'list') return holdsCard(name, type.of, new Set([name]));
  return type?.k === 'int' && (name === 'card' || drawn.has(name));
}

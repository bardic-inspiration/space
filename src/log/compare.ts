// Two logs read side by side (`docs/studio.md`): where they first part, and
// which cursor of one stands at the same decision as a cursor of the other.
// Both only read: no record, variant hash or replay position changes (INV-1).

import type { GameEvent } from '../core.ts';

/**
 * The first event after the seed at which two logs differ, compared as core
 * wrote them. When one log is the start of the other, that is the end of the
 * shorter; null when they are the same.
 */
export function firstDifference(a: readonly GameEvent[], b: readonly GameEvent[]): number | null {
  const shared = Math.min(a.length, b.length);
  for (let seq = 1; seq < shared; seq += 1) if (JSON.stringify(a[seq]) !== JSON.stringify(b[seq])) return seq;
  return a.length === b.length ? null : shared;
}

/** A log as stepping by decision reads it: the `seq` of each decision, and how many events it has. */
export interface Stepped {
  decisions: readonly number[];
  log: { readonly length: number };
}

/**
 * The cursor of `to` that stands where `cursor` stands in `from`: before the
 * decision of the same number. A match with fewer decisions waits at its end,
 * and both are at their end together.
 */
export function sameDecision(from: Stepped, to: Stepped, cursor: number): number {
  if (cursor <= 0) return 0;
  if (cursor >= from.log.length) return to.log.length;
  let index = 0;
  while (index < from.decisions.length && from.decisions[index] < cursor) index += 1;
  return index < to.decisions.length ? to.decisions[index] : to.log.length;
}

// The cursor's state cache (spec 6.3). The state at a cursor is the fold of
// the log up to it, kept cheap by a keyframe every 256 entries and `apply`
// from the nearest one.

import { apply, emptyState, type GameEvent, type State } from '../core.ts';

export const KEYFRAME_EVERY = 256;

const counts = new WeakMap<State, number>();

/** How many entries a state from a cache was folded from; undefined for a state made any other way. */
export const entriesOf = (state: State): number | undefined => counts.get(state);

export class StateCache {
  readonly log: readonly GameEvent[];
  /** `keyframes[k]` is the state after `k * KEYFRAME_EVERY` entries. */
  private readonly keyframes: State[] = [emptyState()];
  /** The last state asked for: stepping forward from it is one `apply`. */
  private last = { at: 0, state: this.keyframes[0] };
  /** The few states asked for most recently, so a look one entry back does not start again from a keyframe. */
  private readonly recent = new Map<number, State>();

  constructor(log: readonly GameEvent[]) {
    this.log = log;
  }

  /** The state after the first `count` entries: `fold(log.slice(0, count))`. */
  at(count: number): State {
    const target = Math.max(0, Math.min(this.log.length, Math.floor(count)));
    const held = this.recent.get(target);
    if (held) {
      counts.set(held, target);
      return held;
    }
    // The inspector and effects read both sides of the last event, even
    // when it lands on a keyframe. Keep its input during the same fold.
    const frame = Math.min(this.keyframes.length - 1, Math.floor(Math.max(0, target - 1) / KEYFRAME_EVERY));
    let from = frame * KEYFRAME_EVERY;
    let state = this.keyframes[frame];
    if (this.last.at < target && this.last.at >= from) ({ at: from, state } = this.last);
    for (let i = from; i < target; i++) {
      if (i === target - 1) this.recent.set(i, state);
      state = apply(state, this.log[i]);
      if (i + 1 === this.keyframes.length * KEYFRAME_EVERY) this.keyframes.push(state);
    }
    this.last = { at: target, state };
    this.recent.set(target, state);
    while (this.recent.size > 48) this.recent.delete(this.recent.keys().next().value!);
    counts.set(state, target);
    return state;
  }
}

/** The `seq` of every decision a seat made: an `intent` entry with `of`. */
export const decisionsOf = (log: readonly GameEvent[]): number[] =>
  log.flatMap((entry) => (entry.t === 'intent' && entry.of !== undefined ? [entry.seq] : []));

/**
 * Who is to decide at a cursor: the decision at it or the next after it, read
 * from the log. Null past the last decision.
 */
export function decidingAt(log: readonly GameEvent[], decisions: readonly number[], cursor: number): { seq: number; agent: string } | null {
  const seq = decisions.find((held) => held >= cursor);
  return seq === undefined ? null : { seq, agent: (log[seq] as Extract<GameEvent, { t: 'intent' }>).agent };
}

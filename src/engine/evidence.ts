// What a finished match is trusted by: the core commit and variant it was
// played under, core's record of it, and its log. The record and the log are
// core's; the commit and the variant stand beside them, because core's log
// hash leaves the core revision out and two variants can write one log.
//
// The page checks all it can before a worker is asked anything: the commit,
// the variant, the seed, and the log against the hash its record carries. The
// worker checks the record against the rules it compiled (`session.ts`).

import { CORE_COMMIT, hashLog, type GameEvent, type MatchRecord } from '../core.ts';
import type { Run } from './input.ts';

export interface MatchEvidence {
  /** The full core commit the match was played on. */
  core: string;
  /** The hash of the run it was played under. */
  variant: string;
  record: MatchRecord;
  log: GameEvent[];
}

/** The evidence is not of this run, or is not a decision of it. The message says which, and what to do. */
export class Incompatible extends Error {}

/** Freezes a value of a log and everything under it: the list, each entry, and each value an entry holds. */
function freezeThrough(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  Object.freeze(value);
  for (const item of Object.values(value)) freezeThrough(item);
}

/**
 * The hash of each log checked, for as long as the log stands. A checked log
 * is frozen through, entries and all, so it stays the one hashed: a hash kept
 * for a log whose entries could still change would vouch for a log nobody
 * hashed.
 */
const hashed = new WeakMap<readonly GameEvent[], string>();

function logHashOf(log: GameEvent[]): string {
  let hash = hashed.get(log);
  if (hash === undefined) {
    freezeThrough(log);
    hashed.set(log, hash = hashLog(log));
  }
  return hash;
}

/** Why a match is not evidence of a run on this build: the first thing that differs, or null. */
export function incompatibility(run: Pick<Run, 'hash'>, evidence: MatchEvidence, core: string = CORE_COMMIT): string | null {
  const { record, log } = evidence;
  const again = 'play the seed again to inspect it';
  if (evidence.core !== core) return `the match was played on core ${evidence.core}, and this build runs ${core}: ${again}`;
  if (evidence.variant !== run.hash) return `the match was played under variant ${evidence.variant}, and the run is ${run.hash}: ${again}`;
  const first = log[0];
  if (first?.t !== 'seed') return 'the log does not start with its seed: it is not a log core wrote';
  if (first.seed !== record.seed) return `the record is of seed ${record.seed}, and the log of seed ${first.seed}: they are of different matches`;
  const hash = logHashOf(log);
  if (hash !== record.logHash) return `the log hashes to ${hash}, and its record says ${record.logHash}: the log has been altered, so ${again}`;
  return null;
}

/** Why entry `seq` of a log can't be inspected or left: it is not a decision a seat made. */
export function notDecision(log: readonly GameEvent[], seq: number): string | null {
  const entry = log[seq];
  if (entry?.t === 'intent' && entry.of !== undefined) return null;
  return `entry ${seq} is ${entry ? `a "${entry.t}" entry` : 'past the end of the log'}, not a decision: take an index from decisionsOf(log)`;
}

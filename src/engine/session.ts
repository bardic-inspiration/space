// What the session worker does, apart from the messages: play a match to its
// end, explain a decision of it, and branch it. Kept free of the worker so
// Node's tests run the same code.

import {
  Match, RuleError, UtilitySeat, apply, emptyState, fork, hashLog, replay, summarize,
  type Authored, type Decision, type Explanation, type GameEvent, type MatchRecord, type Option, type ScoreParts, type Seat, type Snapshot, type State, type Value,
} from '../core.ts';
import { driverOf, type Compiled } from './input.ts';

/** A snapshot is kept every this many decisions, so a fork never replays far. */
export const SNAPSHOT_EVERY = 32;

export interface Played {
  log: GameEvent[];
  record: MatchRecord;
  snapshots: Snapshot[];
}

/** An option as a fork chooses it: `values` has a number for each of its ranges, when it has any. */
export interface Choice {
  intent: string;
  params: Record<string, Value>;
  values?: Record<string, number>;
}

/** One step of a fork (spec 9.1). Applied in this order when present: author, bind, choose. */
export interface ForkSteps {
  author?: { seat: string; changes: Authored[] };
  bind?: Record<string, string>;
  choose?: Choice;
}

export interface DecisionInfo {
  seat: string;
  /** The entity that decides. */
  agent: string;
  /** What drives the seat: a behavior's name, or `random`. */
  driver: string;
  options: readonly Option[];
  /** The bound behavior's utility for each option; null for a seat that plays at random. */
  scores: number[] | null;
  /** How each score comes about: its terms and goals. Null where `scores` is. */
  parts: Pick<ScoreParts, 'combine' | 'terms' | 'goals'>[] | null;
  /** For each option with ranges, a value for each: the log's for the option it chose, else the behavior's, else the least. */
  values: (Record<string, number> | null)[];
  /** The index of the option the log chose, or -1 when the entry is a referee's ruling. */
  chosen: number;
  /** The intents with a legal option, in the order offered, and how many each has. */
  intents: { intent: string; legal: number }[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const drivers = (seats: Record<string, Seat>) => Object.fromEntries(Object.entries(seats).map(([id, seat]) => [id, driverOf(seat)]));

/** Plays a match on from where it stands to its end, keeping a snapshot every `SNAPSHOT_EVERY` decisions. */
function finish(compiled: Compiled, match: Match, seats: Record<string, Seat>, snapshots: Snapshot[], decided: number): Played {
  for (let count = decided; ; count++) {
    const decision = match.advance();
    if (!decision) break;
    if (count % SNAPSHOT_EVERY === 0) snapshots.push(match.snapshot());
    match.step(seats);
  }
  return { log: match.log, record: summarize(compiled.registry, compiled.scenario, match.log, drivers(seats)), snapshots };
}

const decisionsIn = (log: readonly GameEvent[], until = log.length) => {
  let count = 0;
  for (let i = 0; i < until; i++) if (log[i].t === 'intent') count += 1;
  return count;
};

/** A variant made ready and not yet played: the state its setup writes fold to, and how many they are. */
export function prepared(compiled: Compiled): { initial: State; setupCount: number } {
  const { setup } = compiled.scenario;
  return { initial: setup.reduce<State>((state, write) => apply(state, write), emptyState()), setupCount: setup.length };
}

/** Why a record is not of these rules: the ruleset, its version or the scenario differs. Null when it is. */
export function mismatch(compiled: Compiled, record: Pick<MatchRecord, 'ruleset' | 'version' | 'scenario'>): string | null {
  const { registry, scenario } = compiled;
  const id = scenario.doc.scenario.id;
  if (record.ruleset !== registry.id) return `the record is of ruleset "${record.ruleset}", and the run is of "${registry.id}": play the seed again to inspect it`;
  if (record.version !== registry.version) return `the record is of ${registry.id} ${record.version}, and the run is of ${registry.version}: play the seed again to inspect it`;
  if (record.scenario !== id) return `the record is of scenario "${record.scenario}", and the run is of "${id}": play the seed again to inspect it`;
  return null;
}

/** Plays one seed to the end. */
export function play(compiled: Compiled, seed: string | number): Played {
  return finish(compiled, new Match(compiled.registry, compiled.scenario, seed), compiled.seats(), [], 0);
}

/** The latest snapshot that is not yet past entry `seq`. */
const before = (snapshots: Snapshot[], seq: number): Snapshot | undefined => {
  let found: Snapshot | undefined;
  for (const snapshot of snapshots) if (snapshot.log.length <= seq && (!found || snapshot.log.length > found.log.length)) found = snapshot;
  return found;
};

/** The match as it stood when the decision at `seq` was about to be made. */
function forkAt(compiled: Compiled, log: readonly GameEvent[], seq: number, snapshots: Snapshot[]): Match {
  return fork(compiled.registry, compiled.scenario, log, seq, { from: before(snapshots, seq) });
}

/** The intents of some options, in the order first offered. */
function intentsOf(options: readonly Option[]): DecisionInfo['intents'] {
  const found = new Map<string, number>();
  for (const { intent } of options) found.set(intent, (found.get(intent) ?? 0) + 1);
  return [...found].map(([intent, legal]) => ({ intent, legal }));
}

/** The match at the decision of entry `seq`, and that decision. */
function pendingAt(compiled: Compiled, log: readonly GameEvent[], seq: number, snapshots: Snapshot[]): { match: Match; decision: Decision } {
  const match = forkAt(compiled, log, seq, snapshots);
  const decision = match.advance();
  if (!decision) throw new RuleError('no-decision', `the match had ended by entry ${seq}`);
  return { match, decision };
}

/** Why the decision at `seq` offers what it does, every candidate of every intent. */
export function explanationAt(compiled: Compiled, log: readonly GameEvent[], seq: number, snapshots: Snapshot[] = []): Explanation {
  return pendingAt(compiled, log, seq, snapshots).match.explain();
}

/** The decision at `seq` of a log: its options, and how the seat's behavior scores them. */
export function decisionAt(compiled: Compiled, log: readonly GameEvent[], seq: number, snapshots: Snapshot[] = [], bind?: Record<string, string>): DecisionInfo {
  const entry = log[seq];
  const { match, decision } = pendingAt(compiled, log, seq, snapshots);
  const seat = compiled.seats(bind)[decision.seat];
  const chosen = entry.t === 'intent' && entry.of !== undefined ? decision.options.findIndex((option) => made(option, entry.params, entry.intent)) : -1;
  const explained = seat instanceof UtilitySeat ? match.explainChoice(seat.behavior).options : null;
  return {
    seat: decision.seat,
    agent: decision.agent,
    driver: driverOf(seat),
    options: decision.options,
    scores: explained && explained.map((option) => option.score),
    parts: explained && explained.map(({ combine, terms, goals }) => ({ combine, terms, goals })),
    values: decision.options.map((option, index) => (!option.ranges ? null
      : index === chosen && entry.t === 'intent' ? rangesOf(option, entry.params)
        : explained?.[index].chosenValues ?? Object.fromEntries(Object.entries(option.ranges).map(([name, range]) => [name, range.min])))),
    chosen,
    intents: intentsOf(decision.options),
  };
}

/** The values of an option's ranges, out of the params of the log entry that chose it. */
const rangesOf = (option: Option, params: Record<string, Value>): Record<string, number> =>
  Object.fromEntries(Object.keys(option.ranges ?? {}).map((name) => [name, params[name] as number]));

/** Whether an entry's params are this option's, with a value beside them for each of its ranges. */
const made = (option: Option, params: Record<string, Value>, intent: string): boolean =>
  option.intent === intent && Object.keys(params).length === Object.keys(option.params).length + Object.keys(option.ranges ?? {}).length
  && same({ ...option.params, ...rangesOf(option, params) }, { ...option.params, ...params });

/** An option of a decision as a fork chooses it. */
export function choiceOf(info: Pick<DecisionInfo, 'options' | 'values'>, index: number): Choice {
  const { intent, params } = info.options[index];
  const values = info.values[index];
  return { intent, params, ...(values ? { values } : {}) };
}

const indexOfOption = (decision: Decision, wanted: Choice) =>
  decision.options.findIndex((option) => option.intent === wanted.intent && same(option.params, wanted.params));

/**
 * A branch: the parent's log up to the decision at `seq`, the steps, then
 * play to the end. `binds` are the bindings in force on the parent, when it
 * is itself a fork that changed them.
 */
export function branch(compiled: Compiled, log: readonly GameEvent[], seq: number, steps: ForkSteps, snapshots: Snapshot[] = [], binds: Record<string, string> = {}): Played {
  const match = forkAt(compiled, log, seq, snapshots);
  const kept = snapshots.filter((snapshot) => snapshot.log.length <= seq);
  if (steps.author) match.author(steps.author.seat, steps.author.changes);
  const seats = compiled.seats({ ...binds, ...steps.bind });
  if (steps.choose) {
    const decision = match.advance();
    const index = decision ? indexOfOption(decision, steps.choose) : -1;
    if (!decision || index < 0) throw new RuleError('no-option', `${steps.choose.intent} with these params is not a legal option at entry ${seq}`);
    // Choosing what the parent chose, with nothing else changed, leaves the seat's stream where the parent left it.
    const parent = log[seq];
    const again = parent.t === 'intent' && parent.seat === decision.seat && parent.agent === decision.agent
      && made(decision.options[index], parent.params, parent.intent) && same(rangesOf(decision.options[index], parent.params), steps.choose.values ?? {});
    match.submit(index, steps.choose.values, again && !steps.author ? parent.rng : undefined);
  }
  return finish(compiled, match, seats, kept, decisionsIn(match.log));
}

/** Puts a stored log back through the rules: ok, or the first entry that differs. */
export function replayLog(compiled: Compiled, log: readonly GameEvent[]): { ok: true } | { ok: false; error: string } {
  try {
    replay(compiled.registry, compiled.scenario, log);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

/** Snapshots for a log this thread did not play: one replay, kept every `SNAPSHOT_EVERY` decisions. */
export function snapshotsOf(compiled: Compiled, log: readonly GameEvent[]): Snapshot[] {
  const snapshots: Snapshot[] = [];
  let count = 0;
  let from: Snapshot | undefined;
  for (const entry of log) {
    if (entry.t !== 'intent') continue;
    if (count++ % SNAPSHOT_EVERY !== 0) continue;
    from = replay(compiled.registry, compiled.scenario, log, { until: entry.seq, from }).snapshot();
    snapshots.push(from);
  }
  return snapshots;
}

export { hashLog };

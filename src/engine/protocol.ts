// The messages between the page and its workers. Everything here is plain
// data, and none of it is for a host: the clients in `client.ts` are. Every
// request carries an id, a variant hash and the hash of its rules. The input
// goes once per variant hash: a worker keeps the last few, and answers
// `need-input` for one it doesn't hold.

import type { GameEvent, HostCall, MatchRecord, State } from '../core.ts';
import type { BatchRecord, MetricsDoc } from '../analyze/metrics.ts';
import type { RunInput } from './input.ts';
import type { CallsAt, IntentAnswer } from './inspect.ts';
import type { DecisionInfo, ForkSteps } from './session.ts';

export interface Issue {
  path: string;
  message: string;
  /** Core's code for the refusal, when it gave one. */
  code?: string;
}

interface Base {
  id: number;
  hash: string;
  /** The hash of the documents the rules are compiled from. */
  rules: string;
  /** Absent when the worker is known to hold this hash already. */
  input?: RunInput;
}

/** A log the page has checked against its record, and what of the record the worker checks against the rules. */
interface Shown {
  log: GameEvent[];
  logHash: string;
  record: Pick<MatchRecord, 'ruleset' | 'version' | 'scenario'>;
}

export type SessionRequest =
  | (Base & { type: 'prepare' })
  | (Base & { type: 'play'; seed: string })
  | (Base & Shown & { type: 'decision'; seq: number; bind?: Record<string, string> })
  | (Base & Shown & { type: 'explain'; seq: number; intent: string })
  | (Base & Shown & { type: 'calls'; seq: number; intent: string; at: CallsAt })
  | (Base & Shown & { type: 'branch'; seq: number; steps: ForkSteps; binds?: Record<string, string> })
  | (Base & Shown & { type: 'replay' });

export type SessionReply = { id: number } & (
  | { type: 'prepared'; initial: State; setupCount: number }
  | { type: 'played'; log: GameEvent[]; record: MatchRecord }
  | { type: 'decision'; decision: DecisionInfo }
  | { type: 'explained'; answer: IntentAnswer | null }
  | { type: 'calls'; calls: HostCall[] }
  | { type: 'replayed'; ok: boolean; error?: string }
  | { type: 'errors'; errors: Issue[] }
  | { type: 'error'; error: string }
  /** The evidence is not of this run. */
  | { type: 'refused'; error: string }
  | { type: 'need-input' }
);

export type BatchRequest = Base & { type: 'job'; seed: string; metrics: MetricsDoc | null };

export type BatchReply = { id: number } & (
  | { type: 'record'; record: BatchRecord }
  | { type: 'errors'; errors: Issue[] }
  | { type: 'need-input' }
);

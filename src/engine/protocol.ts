// The messages between the page and its workers. Everything here is plain
// data. Every request carries an id, a variant hash and the hash of its rules.
// The input goes once per variant hash: a worker keeps the last few, and
// answers `need-input` for one it doesn't hold.

import type { GameEvent, HostCall, MatchRecord } from '../core.ts';
import type { BatchRecord, MetricsDoc } from '../analyze/metrics.ts';
import type { RunInput } from './input.ts';
import type { CallsAt, IntentAnswer } from './inspect.ts';
import type { DecisionInfo, ForkSteps } from './session.ts';

export interface Issue {
  path: string;
  message: string;
}

interface Base {
  id: number;
  hash: string;
  /** The hash of the documents the rules are compiled from. */
  rules: string;
  /** Absent when the worker is known to hold this hash already. */
  input?: RunInput;
}

export type SessionRequest =
  | (Base & { type: 'play'; seed: string })
  | (Base & { type: 'decision'; log: GameEvent[]; logHash: string; seq: number; bind?: Record<string, string> })
  | (Base & { type: 'explain'; log: GameEvent[]; logHash: string; seq: number; intent: string })
  | (Base & { type: 'calls'; log: GameEvent[]; logHash: string; seq: number; intent: string; at: CallsAt })
  | (Base & { type: 'branch'; log: GameEvent[]; logHash: string; seq: number; steps: ForkSteps; binds?: Record<string, string> })
  | (Base & { type: 'replay'; log: GameEvent[] })
  | { type: 'cancel'; id: number };

export type SessionReply = { id: number } & (
  | { type: 'played'; log: GameEvent[]; record: MatchRecord }
  | { type: 'decision'; decision: DecisionInfo }
  | { type: 'explained'; answer: IntentAnswer | null }
  | { type: 'calls'; calls: HostCall[] }
  | { type: 'replayed'; ok: boolean; error?: string }
  | { type: 'errors'; errors: Issue[] }
  | { type: 'error'; error: string }
  | { type: 'cancelled' }
  | { type: 'need-input' }
);

export type BatchRequest = Base & { type: 'job'; seed: string; metrics: MetricsDoc | null };

export type BatchReply = { id: number } & (
  | { type: 'record'; record: BatchRecord }
  | { type: 'errors'; errors: Issue[] }
  | { type: 'need-input' }
);

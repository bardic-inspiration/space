// The session worker: the one interactive match. It makes a variant ready,
// plays to the end, explains a decision, branches, and replays, one request
// at a time: its client sends the next when this one is answered.

import { CompileError, type Explanation, type Snapshot } from '../core.ts';
import { CompiledCache, HELD } from './cache.ts';
import { answerOf, callsAt } from './inspect.ts';
import type { SessionReply, SessionRequest } from './protocol.ts';
import { branch, decisionAt, explanationAt, mismatch, play, prepared, replayLog, snapshotsOf } from './session.ts';

const scope = self as unknown as { onmessage: (event: MessageEvent<SessionRequest>) => void; postMessage(message: SessionReply): void };
const compiled = new CompiledCache(HELD);
/** Snapshots of the logs this worker has played or been shown, by variant hash and log hash. */
const snapshots = new Map<string, Snapshot[]>();
/** The last decision explained, by variant hash, log hash and entry: a second question of it explains nothing. */
let explained: { key: string; explanation: Explanation } | null = null;

const remember = (key: string, taken: Snapshot[]) => {
  snapshots.delete(key);
  snapshots.set(key, taken);
  while (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value!);
};

function answer(request: SessionRequest): SessionReply {
  const { id } = request;
  try {
    if (!request.input && !compiled.has(request.hash)) return { id, type: 'need-input' };
    const input = compiled.get(request);
    if (request.type === 'prepare') return { id, type: 'prepared', ...prepared(input) };
    if (request.type === 'play') {
      const played = play(input, request.seed);
      remember(`${request.hash}:${played.record.logHash}`, played.snapshots);
      return { id, type: 'played', log: played.log, record: played.record };
    }
    // Everything below reads a log it is shown. The record is checked against the rules before anything kept for the log is.
    const { log, logHash } = request;
    const refusal = mismatch(input, request.record);
    if (request.type === 'replay') {
      const result = refusal ? { ok: false as const, error: refusal } : replayLog(input, log);
      return { id, type: 'replayed', ok: result.ok, ...(result.ok ? {} : { error: result.error }) };
    }
    if (refusal) return { id, type: 'refused', error: refusal };
    const known = () => {
      const key = `${request.hash}:${logHash}`;
      if (!snapshots.has(key)) remember(key, snapshotsOf(input, log));
      return snapshots.get(key)!;
    };
    const explanation = (seq: number) => {
      const key = `${request.hash}:${logHash}:${seq}`;
      if (explained?.key !== key) {
        explained = null;
        explained = { key, explanation: explanationAt(input, log, seq, known()) };
      }
      return explained.explanation;
    };
    switch (request.type) {
      case 'decision':
        return { id, type: 'decision', decision: decisionAt(input, log, request.seq, known(), request.bind) };
      case 'explain':
        return { id, type: 'explained', answer: answerOf(explanation(request.seq), request.intent) };
      case 'calls':
        return { id, type: 'calls', calls: callsAt(explanation(request.seq), request.intent, request.at) };
      case 'branch': {
        const played = branch(input, log, request.seq, request.steps, known(), request.binds);
        remember(`${request.hash}:${played.record.logHash}`, played.snapshots);
        return { id, type: 'played', log: played.log, record: played.record };
      }
    }
  } catch (error) {
    if (error instanceof CompileError) return { id, type: 'errors', errors: error.issues };
    return { id, type: 'error', error: error instanceof Error ? error.message : String(error) };
  }
}

scope.onmessage = ({ data }) => scope.postMessage(answer(data));

// The page's side of the workers, and all a host needs of them: the session
// worker as promises, and the batch pool as a queue of seeds. A host is given
// no message and no request id.
//
// Each request belongs to one client and one worker. A worker that is
// stopped, or fails, is not used again: its handlers are taken off, and the
// next request makes another. So a reply that comes late finds nothing to
// answer.

import { CORE_COMMIT, type GameEvent, type HostCall, type State } from '../core.ts';
import type { BatchRecord, MetricsDoc } from '../analyze/metrics.ts';
import { HELD } from './cache.ts';
import { Incompatible, incompatibility, notDecision, type MatchEvidence } from './evidence.ts';
import { InputErrors, type Run } from './input.ts';
import type { CallsAt, IntentAnswer } from './inspect.ts';
import type { BatchReply, BatchRequest, Issue, SessionReply, SessionRequest } from './protocol.ts';
import type { DecisionInfo, ForkSteps } from './session.ts';

/** The request was stopped: by `cancelPlay`, by a newer play, or by `dispose`. */
export class Cancelled extends Error {}

export { Incompatible, InputErrors };
export type { MatchEvidence, Run };

type Unsent<T> = T extends unknown ? Omit<T, 'id' | 'hash' | 'rules' | 'input'> : never;
type Reply<T extends SessionReply['type']> = Extract<SessionReply, { type: T }>;

interface Asked {
  run: Run;
  request: Unsent<SessionRequest>;
  /** The id it was last sent under. A reply under any other is not its. */
  id: number;
  resolve(reply: SessionReply): void;
  reject(error: Error): void;
}

/**
 * What a client needs of a worker. A browser's `Worker` is one, and so is a
 * stand-in a test answers by hand. It is declared here so that the engine's
 * declarations name nothing of the DOM.
 */
export interface EngineWorker {
  onmessage: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

const failure = (event: { message?: string } | undefined, what: string): Error => new Error(event?.message || `the ${what} worker failed`);

const sessionWorker = (): EngineWorker => new Worker(new URL('./session.worker.ts', import.meta.url), { type: 'module' });
const batchWorker = (): EngineWorker => new Worker(new URL('./batch.worker.ts', import.meta.url), { type: 'module' });

export class SessionClient {
  private readonly make: () => EngineWorker;
  private worker: EngineWorker | null = null;
  private next = 1;
  /** The request the worker has, and those waiting for it to answer. The worker is sent one at a time. */
  private active: Asked | null = null;
  private readonly queue: Asked[] = [];
  /** The hashes the worker was last sent an input for. It may have dropped one since, and then asks. */
  private holds: string[] = [];
  private disposed = false;

  constructor(make: () => EngineWorker = sessionWorker) {
    this.make = make;
  }

  private ask<T extends SessionReply['type']>(run: Run, request: Unsent<SessionRequest>, type: T): Promise<Reply<T>> {
    if (this.disposed) return Promise.reject(new Error('the session client is disposed'));
    if (request.type === 'play') this.cancelPlay();
    return new Promise<SessionReply>((resolve, reject) => {
      this.queue.push({ run, request, id: 0, resolve, reject });
      this.pump();
    }).then((reply) => {
      if (reply.type === 'errors') throw new InputErrors(reply.errors);
      if (reply.type === 'error') throw new Error(reply.error);
      if (reply.type === 'refused') throw new Incompatible(reply.error);
      if (reply.type !== type) throw new Error(`unexpected ${reply.type}`);
      return reply as Reply<T>;
    });
  }

  /** Sends the worker the next request, when it has none. */
  private pump(): void {
    if (this.active || this.disposed) return;
    const asked = this.active = this.queue.shift() ?? null;
    if (asked) this.send(asked, !this.holds.includes(asked.run.hash));
  }

  private send(asked: Asked, withInput: boolean): void {
    const { run } = asked;
    asked.id = this.next++;
    try {
      const worker = this.worker ??= this.start();
      worker.postMessage({ ...asked.request, id: asked.id, hash: run.hash, rules: run.rules, ...(withInput ? { input: run.input } : {}) } as SessionRequest);
      this.holds = [...this.holds.filter((hash) => hash !== run.hash), run.hash].slice(-HELD);
    } catch (error) {
      this.active = null;
      asked.reject(error as Error);
      this.pump();
    }
  }

  private start(): EngineWorker {
    const worker = this.make();
    worker.onmessage = (event: { data: SessionReply }) => {
      const asked = this.active;
      if (worker !== this.worker || !asked || event.data.id !== asked.id) return;
      if (event.data.type === 'need-input') return this.send(asked, true);
      this.active = null;
      asked.resolve(event.data);
      this.pump();
    };
    worker.onerror = (event: { message?: string }) => {
      if (worker !== this.worker) return;
      const asked = this.active;
      this.active = null;
      this.stop();
      asked?.reject(failure(event, 'session'));
      this.pump();
    };
    return worker;
  }

  /** Ends the worker, and with it whatever it was doing and holds. The next request makes another. */
  private stop(): void {
    const { worker } = this;
    if (!worker) return;
    this.worker = null;
    this.holds = [];
    worker.onmessage = worker.onerror = null;
    worker.terminate();
  }

  /**
   * Stops the play in hand, whose promise rejects with `Cancelled`. A play
   * the worker is in the middle of ends with its worker, since nothing else
   * interrupts a match; one that waits is taken out of the line. Other
   * requests are kept, and go to the next worker.
   */
  cancelPlay(): void {
    const stopped: Asked[] = [];
    if (this.active?.request.type === 'play') {
      stopped.push(this.active);
      this.active = null;
      this.stop();
    }
    for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].request.type === 'play') stopped.push(...this.queue.splice(i, 1));
    for (const asked of stopped) asked.reject(new Cancelled('cancelled'));
    this.pump();
  }

  /** Compiles the rules, loads the scenario and checks the seat bindings, in the worker. Nothing is played. */
  async prepare(run: Run): Promise<{ initial: State; setupCount: number }> {
    const { initial, setupCount } = await this.ask(run, { type: 'prepare' }, 'prepared');
    return { initial, setupCount };
  }

  /** Plays a seed to its end. A newer play supersedes one still in hand. */
  async play(run: Run, seed: string | number): Promise<MatchEvidence> {
    const { log, record } = await this.ask(run, { type: 'play', seed: String(seed) }, 'played');
    return { core: CORE_COMMIT, variant: run.hash, record, log };
  }

  /** The request for a log that is evidence of the run. Throws `Incompatible` for one that is not, before anything is asked. */
  private shown(run: Run, evidence: MatchEvidence, seq?: number) {
    const refusal = incompatibility(run, evidence) ?? (seq === undefined ? null : notDecision(evidence.log, seq));
    if (refusal) throw new Incompatible(refusal);
    const { ruleset, version, scenario, logHash } = evidence.record;
    return { log: evidence.log, logHash, record: { ruleset, version, scenario } };
  }

  /** Puts the log back through the rules: ok, or the first thing that makes it no evidence of this run. */
  async replay(run: Run, evidence: MatchEvidence): Promise<{ ok: true } | { ok: false; error: string }> {
    const refusal = incompatibility(run, evidence);
    if (refusal) return { ok: false, error: refusal };
    const reply = await this.ask(run, { type: 'replay', ...this.shown(run, evidence) }, 'replayed');
    return reply.ok ? { ok: true } : { ok: false, error: reply.error ?? 'the log does not replay' };
  }

  async decision(run: Run, evidence: MatchEvidence, seq: number, bind?: Record<string, string>): Promise<DecisionInfo> {
    return (await this.ask(run, { type: 'decision', ...this.shown(run, evidence, seq), seq, bind }, 'decision')).decision;
  }

  async explain(run: Run, evidence: MatchEvidence, seq: number, intent: string): Promise<IntentAnswer | null> {
    return (await this.ask(run, { type: 'explain', ...this.shown(run, evidence, seq), seq, intent }, 'explained')).answer;
  }

  async calls(run: Run, evidence: MatchEvidence, seq: number, intent: string, at: CallsAt): Promise<HostCall[]> {
    return (await this.ask(run, { type: 'calls', ...this.shown(run, evidence, seq), seq, intent, at }, 'calls')).calls;
  }

  /** Leaves the match at a decision and plays on: a match of its own. The parent is read and not changed. */
  async branch(run: Run, evidence: MatchEvidence, seq: number, steps: ForkSteps, binds?: Record<string, string>): Promise<MatchEvidence> {
    const { log, record } = await this.ask(run, { type: 'branch', ...this.shown(run, evidence, seq), seq, steps, binds }, 'played');
    return { core: CORE_COMMIT, variant: run.hash, record, log };
  }

  /** Ends the worker and settles everything asked as cancelled. Nothing more is taken. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const pending = [...(this.active ? [this.active] : []), ...this.queue.splice(0)];
    this.active = null;
    this.stop();
    for (const asked of pending) asked.reject(new Cancelled('cancelled'));
  }
}

export interface BatchResult {
  /** The records that came in, in the order their seeds were asked. */
  records: BatchRecord[];
  cancelled: boolean;
}

export interface BatchHandle {
  /** Settles once: with the records in when the batch finishes or is cancelled, or with the reason it failed. */
  done: Promise<BatchResult>;
  /** Stops giving out seeds and ends the workers that are playing one. */
  cancel(): void;
}

/** How many workers the pool runs: one core is left for the page. */
export const poolSize = (cores: number = navigator.hardwareConcurrency || 2): number => Math.max(1, Math.min(8, cores - 1));

interface Slot {
  worker: EngineWorker | null;
  /** The hashes the worker was last sent an input for, as `SessionClient.holds`. */
  holds: string[];
}

export class BatchPool {
  private readonly slots: Slot[] = [];
  private readonly size: number;
  private readonly make: () => EngineWorker;
  private next = 1;
  /** Ends the batch in hand as cancelled; null when there is none. */
  private current: (() => void) | null = null;
  private disposed = false;
  /** The rules of the last batch. A batch of other rules starts on new workers. */
  private rules: string | null = null;

  constructor(size: number = poolSize(), make: () => EngineWorker = batchWorker) {
    this.size = Math.max(1, Math.floor(size));
    this.make = make;
  }

  get workerCount(): number {
    return this.size;
  }

  /** Ends a slot's worker, and with it the seed it was playing and what it holds. */
  private stop(slot: Slot): void {
    const { worker } = slot;
    if (!worker) return;
    slot.worker = null;
    slot.holds = [];
    worker.onmessage = worker.onerror = null;
    worker.terminate();
  }

  /**
   * Plays each seed once, a worker taking the next when it has answered its
   * last. Seeds are compared and sent as strings, so a host without the types
   * that asks `1` and `'1'` has asked one seed twice. `onRecord` is called as
   * each record comes in; when it throws, the batch ends and `done` rejects
   * with what it threw. Throws when the pool is disposed or busy, or a seed
   * is asked twice.
   */
  run(run: Run, asked: string[], metrics: MetricsDoc | null, onRecord?: (record: BatchRecord, done: number, total: number) => void): BatchHandle {
    if (this.disposed) throw new Error('the pool is disposed');
    if (this.current) throw new Error('the pool is already running a batch');
    const seeds = asked.map(String);
    const twice = seeds.find((seed, index) => seeds.indexOf(seed) !== index);
    if (twice !== undefined) throw new Error(`seed ${twice} is asked for twice`);
    if (seeds.length === 0) return { done: Promise.resolve({ records: [], cancelled: false }), cancel: () => {} };

    const queue = [...seeds];
    const records = new Map<string, BatchRecord>();
    /** The seed each slot is playing, and the id it was sent under. */
    const playing = new Map<Slot, { id: number; seed: string }>();
    let settled = false;
    let resolve!: (result: BatchResult) => void;
    let reject!: (error: Error) => void;
    const done = new Promise<BatchResult>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const finish = (end: { cancelled: boolean } | Error) => {
      if (settled) return;
      settled = true;
      this.current = null;
      for (const slot of playing.keys()) this.stop(slot);
      playing.clear();
      if (end instanceof Error) reject(end);
      else resolve({ records: seeds.flatMap((seed) => (records.has(seed) ? [records.get(seed)!] : [])), cancelled: end.cancelled });
    };
    const send = (slot: Slot, job: { id: number; seed: string }, withInput: boolean) => {
      if (withInput) slot.holds = [...slot.holds.filter((hash) => hash !== run.hash), run.hash].slice(-HELD);
      slot.worker!.postMessage({ type: 'job', id: job.id, hash: run.hash, rules: run.rules, seed: job.seed, metrics, ...(withInput ? { input: run.input } : {}) } satisfies BatchRequest);
    };
    const feed = (slot: Slot) => {
      if (settled) return;
      const seed = queue.shift();
      if (seed === undefined) {
        if (playing.size === 0) finish({ cancelled: false });
        return;
      }
      const job = { id: this.next++, seed };
      playing.set(slot, job);
      try {
        const worker = slot.worker ??= this.make();
        // The handlers are this batch's: a worker kept from the last one answers to nothing of it.
        worker.onmessage = (event: { data: BatchReply }) => {
          const reply = event.data;
          if (settled || worker !== slot.worker || playing.get(slot) !== job || reply.id !== job.id) return;
          if (reply.type === 'need-input') return send(slot, job, true);
          if (reply.type === 'errors') return finish(new InputErrors(reply.errors));
          playing.delete(slot);
          records.set(seed, reply.record);
          try {
            onRecord?.(reply.record, records.size, seeds.length);
          } catch (error) {
            return finish(error instanceof Error ? error : new Error(String(error)));
          }
          feed(slot);
        };
        worker.onerror = (event: { message?: string }) => {
          if (worker === slot.worker) finish(failure(event, 'batch'));
        };
        send(slot, job, !slot.holds.includes(run.hash));
      } catch (error) {
        finish(error as Error);
      }
    };

    // A worker that has played other rules is slower at these, even with those rules released.
    if (this.rules !== run.rules) for (const slot of this.slots) this.stop(slot);
    this.rules = run.rules;
    this.current = () => finish({ cancelled: true });
    while (this.slots.length < Math.min(this.size, seeds.length)) this.slots.push({ worker: null, holds: [] });
    for (const slot of this.slots.slice(0, Math.min(this.size, seeds.length))) feed(slot);
    return { done, cancel: () => finish({ cancelled: true }) };
  }

  /** Ends every worker and settles the batch in hand as cancelled. Nothing more is taken. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.current?.();
    for (const slot of this.slots) this.stop(slot);
    this.slots.length = 0;
  }
}

// Stopping worker requests (`docs/workers.md`): a play and a batch can be
// stopped, and nothing a stopped worker says reaches the request after it.
// Every worker here is answered by hand (`workers.ts`), so dispatches are
// counted and no clock decides an order.

import { describe, expect, test } from 'vitest';
import { BatchPool, Cancelled, InputErrors, SessionClient, type Run } from '../src/engine/client.ts';
import type { BatchRecord } from '../src/analyze/metrics.ts';
import { handWorkers, standing, type HandWorker } from './workers.ts';

const run: Run = { hash: 'variant-a', rules: 'rules-a', input: { marker: 'a' } as never };
const other: Run = { hash: 'variant-b', rules: 'rules-a', input: { marker: 'b' } as never };
const played = (seed: string) => ({ type: 'played', log: [{ t: 'seed', seed }], record: { seed, logHash: `log-${seed}` } });
const record = (seed: string) => ({ seed, variant: run.hash }) as unknown as BatchRecord;
const recorded = (worker: HandWorker) => worker.answer({ type: 'record', record: record(worker.last.seed!) });
const seedsOf = (records: BatchRecord[]) => records.map((held) => held.seed);
/** The seeds a worker was sent, each time it was sent one. */
const dispatched = (worker: HandWorker) => worker.sent.map((message) => message.seed);

describe('the session client', () => {
  test('cancels the play its worker is in the middle of by ending the worker, and the next play succeeds on another', async () => {
    const { made, make } = handWorkers();
    const client = new SessionClient(make);
    const first = client.play(run, 1);
    expect(made).toHaveLength(1);
    client.cancelPlay();
    await expect(first).rejects.toBeInstanceOf(Cancelled);
    expect(made[0].terminated).toBe(1);

    const second = client.play(run, 2);
    expect(made).toHaveLength(2);
    // The worker that held the input is gone, so the next one is sent it.
    expect(made[1].sent.map((message) => [message.type, message.seed, message.input !== undefined])).toEqual([['play', '2', true]]);
    // The first worker's answer comes late, under the id it was asked with.
    made[0].answer(played('1'));
    expect(await standing(second)).toBe('pending');
    made[1].answer(played('2'));
    expect((await second).record.seed).toBe('2');
  });

  test('cancels a play that waits behind another request without ending the worker', async () => {
    const { made, make } = handWorkers();
    const client = new SessionClient(make);
    const preparing = client.prepare(run);
    const waiting = client.play(run, 1);
    expect(made[0].sent).toHaveLength(1);
    client.cancelPlay();
    await expect(waiting).rejects.toBeInstanceOf(Cancelled);
    expect(made[0].terminated).toBe(0);
    made[0].answer({ type: 'prepared', initial: {}, setupCount: 3 });
    expect((await preparing).setupCount).toBe(3);

    const next = client.play(run, 2);
    expect(made).toHaveLength(1);
    expect(made[0].sent.map((message) => [message.type, message.input !== undefined])).toEqual([['prepare', true], ['play', false]]);
    made[0].answer(played('2'));
    expect((await next).record.seed).toBe('2');
  });

  test('a newer play supersedes the one in hand, and nothing the old worker says late reaches it', async () => {
    const { made, make } = handWorkers();
    const client = new SessionClient(make);
    const old = client.play(run, 1);
    const newer = client.play(run, 2);
    await expect(old).rejects.toBeInstanceOf(Cancelled);
    expect(made.map((worker) => worker.terminated)).toEqual([1, 0]);
    const asked = made[1].last.id;

    // A success, a request for the input and a failure, each as the old worker would send it, and each under the newer play's id too.
    for (const id of [made[0].last.id, asked]) {
      made[0].reply({ id, ...played('1') });
      made[0].reply({ id, type: 'need-input' });
      made[0].reply({ id, type: 'error', error: 'late' });
    }
    made[0].fail('the old worker fell over');
    expect(await standing(newer)).toBe('pending');
    expect(made[1].sent).toHaveLength(1);
    expect(made).toHaveLength(2);

    made[1].answer(played('2'));
    const evidence = await newer;
    expect([evidence.record.seed, evidence.variant]).toEqual(['2', run.hash]);
  });

  test('sends the input again to a worker that asks for it, and an answer under the first id is not the request\'s', async () => {
    const { made, make } = handWorkers();
    const client = new SessionClient(make);
    const first = client.play(run, 1);
    made[0].answer(played('1'));
    await first;
    const second = client.play(run, 2);
    const before = made[0].last.id;
    expect(made[0].last.input).toBeUndefined();
    made[0].answer({ type: 'need-input' });
    expect(made[0].last.input).toEqual(run.input);
    made[0].reply({ id: before, ...played('stale') });
    expect(await standing(second)).toBe('pending');
    made[0].answer(played('2'));
    expect((await second).record.seed).toBe('2');
    expect(made[0].sent).toHaveLength(3);
  });

  test('a worker that fails rejects the request it had once, and the ones behind it go to a new worker with their input', async () => {
    const { made, make } = handWorkers();
    const client = new SessionClient(make);
    const warm = client.play(run, 1);
    made[0].answer(played('1'));
    await warm;
    const lost = client.play(run, 2);
    const behind = client.prepare(run);
    made[0].fail('out of memory');
    const error = await lost.catch((caught: unknown) => caught);
    expect((error as Error).message).toBe('out of memory');
    expect(error).not.toBeInstanceOf(Cancelled);
    expect(made[0].terminated).toBe(1);
    made[0].fail('again');
    expect(made).toHaveLength(2);
    expect(made[1].sent.map((message) => [message.type, message.input !== undefined])).toEqual([['prepare', true]]);
    made[1].answer({ type: 'prepared', initial: {}, setupCount: 1 });
    expect((await behind).setupCount).toBe(1);
  });

  test('keeps core\'s refusals, each with its code, apart from a cancelled play and from a failure', async () => {
    const { made, make } = handWorkers();
    const client = new SessionClient(make);
    const refused = client.prepare(run);
    made[0].answer({ type: 'errors', errors: [{ code: 'unknown', path: 'bind.red', message: 'unknown behavior "x"' }, { code: 'invalid', path: 'scenario.seats', message: 'no' }] });
    const error = await refused.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InputErrors);
    expect((error as InputErrors).issues).toEqual([{ code: 'unknown', path: 'bind.red', message: 'unknown behavior "x"' }, { code: 'invalid', path: 'scenario.seats', message: 'no' }]);
    const broke = client.prepare(other);
    made[0].answer({ type: 'error', error: 'a rule threw' });
    const plain = await broke.catch((caught: unknown) => caught);
    expect(plain).not.toBeInstanceOf(InputErrors);
    expect(plain).not.toBeInstanceOf(Cancelled);
    expect((plain as Error).message).toBe('a rule threw');
  });

  test('disposed twice, it ends its worker once, settles everything asked as cancelled, and takes nothing more', async () => {
    const { made, make } = handWorkers();
    const client = new SessionClient(make);
    const active = client.prepare(run);
    const waiting = [client.play(run, 1), client.prepare(other)];
    client.dispose();
    client.dispose();
    expect(made.map((worker) => worker.terminated)).toEqual([1]);
    for (const promise of [active, ...waiting]) await expect(promise).rejects.toBeInstanceOf(Cancelled);
    made[0].answer({ type: 'prepared', initial: {}, setupCount: 1 });
    await expect(client.play(run, 2)).rejects.toThrow('disposed');
    client.cancelPlay();
    expect(made).toHaveLength(1);

    // Another client shares nothing with it: a worker of its own, sent the input afresh.
    const again = new SessionClient(make);
    const fresh = again.play(run, 3);
    expect(made[1].last.input).toEqual(run.input);
    made[1].answer(played('3'));
    expect((await fresh).record.seed).toBe('3');
  });
});

describe('the batch pool', () => {
  test('cancelled with a seed on each of three workers, it resolves once with the seeds that came in, in the order asked', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(3, make);
    const progress: [string, number, number][] = [];
    const batch = pool.run(run, ['1', '2', '3', '4', '5', '6'], null, (held, done, total) => progress.push([held.seed, done, total]));
    expect(made.map(dispatched)).toEqual([['1'], ['2'], ['3']]);
    recorded(made[2]);
    recorded(made[0]);
    expect(made.map(dispatched)).toEqual([['1', '5'], ['2'], ['3', '4']]);

    batch.cancel();
    batch.cancel();
    const result = await batch.done;
    expect(result.cancelled).toBe(true);
    expect(seedsOf(result.records)).toEqual(['1', '3']);
    expect(made.map((worker) => worker.terminated)).toEqual([1, 1, 1]);

    // The next batch starts at once, and the first one's workers answer late into it.
    const later: string[] = [];
    const next = pool.run(run, ['4', '7'], null, (held) => later.push(held.seed));
    expect(made).toHaveLength(5);
    expect(made.slice(3).map((worker) => [worker.last.seed, worker.last.input !== undefined])).toEqual([['4', true], ['7', true]]);
    for (const old of made.slice(0, 3)) {
      for (const id of [old.last.id, made[3].last.id, made[4].last.id]) {
        old.reply({ id, type: 'record', record: record('late') });
        old.reply({ id, type: 'need-input' });
        old.reply({ id, type: 'errors', errors: [{ path: 'late', message: 'late' }] });
      }
      old.fail('late');
    }
    expect(await standing(next.done)).toBe('pending');
    expect(later).toEqual([]);
    expect(made.slice(3).map((worker) => worker.sent.length)).toEqual([1, 1]);
    recorded(made[4]);
    recorded(made[3]);
    expect(await next.done).toEqual({ cancelled: false, records: [record('4'), record('7')] });
    expect(later).toEqual(['7', '4']);
    // The cancelled batch's result is as it was resolved, and its progress stopped there.
    expect(seedsOf(result.records)).toEqual(['1', '3']);
    expect(progress).toEqual([['3', 1, 6], ['1', 2, 6]]);
  });

  test('finishes an empty list at once without making a worker', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(2, make);
    expect(await pool.run(run, [], null).done).toEqual({ cancelled: false, records: [] });
    expect(made).toHaveLength(0);
    const next = pool.run(run, ['1'], null);
    recorded(made[0]);
    expect(seedsOf((await next.done).records)).toEqual(['1']);
  });

  test('refuses a seed asked twice before anything is dispatched, and is free for the next batch', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(2, make);
    expect(() => pool.run(run, ['1', '2', '1'], null)).toThrow('seed 1 is asked for twice');
    expect(made).toHaveLength(0);
    const next = pool.run(run, ['1', '2'], null);
    made.forEach(recorded);
    expect(seedsOf((await next.done).records)).toEqual(['1', '2']);
  });

  test('compares and sends seeds as strings: a number beside its own text is one seed asked twice', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(1, make);
    expect(() => pool.run(run, [1, '1'] as string[], null)).toThrow('seed 1 is asked for twice');
    expect(made).toHaveLength(0);

    const batch = pool.run(run, [2, 3] as unknown as string[], null);
    recorded(made[0]);
    recorded(made[0]);
    expect(dispatched(made[0])).toEqual(['2', '3']);
    expect(seedsOf((await batch.done).records)).toEqual(['2', '3']);
  });

  test('a batch whose onRecord throws rejects once with what was thrown, stops its workers, and leaves the pool free', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(2, make);
    let calls = 0;
    const batch = pool.run(run, ['1', '2', '3'], null, () => {
      calls += 1;
      throw new Error('the host\'s own mistake');
    });
    const settled = batch.done.then(() => 'resolved', (error: Error) => error.message);
    // The error stays in the batch: it does not escape the worker's handler.
    expect(() => recorded(made[0])).not.toThrow();
    expect(await settled).toBe('the host\'s own mistake');
    expect(made.map((worker) => worker.terminated)).toEqual([0, 1]);
    // What the other worker says late is no record of anything, and no seed is given out.
    made[1].answer({ type: 'record', record: record('2') });
    expect(calls).toBe(1);
    expect(made.flatMap(dispatched)).toEqual(['1', '2']);

    const next = pool.run(run, ['4'], null);
    recorded(made.find((worker) => worker.last.seed === '4')!);
    expect(seedsOf((await next.done).records)).toEqual(['4']);
  });

  test('with one worker plays one seed at a time, and counts each seed once', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(1, make);
    expect(pool.workerCount).toBe(1);
    const counted: number[] = [];
    const batch = pool.run(run, ['a', 'b', 'c'], null, (_record, done) => counted.push(done));
    for (const seed of ['a', 'b', 'c']) {
      expect(made).toHaveLength(1);
      expect(made[0].last.seed).toBe(seed);
      // A second copy of the answer is of no seed in hand.
      const { id } = made[0].last;
      recorded(made[0]);
      made[0].reply({ id, type: 'record', record: record(seed) });
    }
    expect(await batch.done).toEqual({ cancelled: false, records: [record('a'), record('b'), record('c')] });
    expect(counted).toEqual([1, 2, 3]);
    expect(made[0].sent.map((message) => message.input !== undefined)).toEqual([true, false, false]);
    expect(made[0].terminated).toBe(0);
  });

  test('refuses a second batch while one runs, and takes it when the first settles', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(2, make);
    const batch = pool.run(run, ['1', '2', '3'], null);
    expect(() => pool.run(run, ['9'], null)).toThrow('already running a batch');
    expect(made.map(dispatched)).toEqual([['1'], ['2']]);
    recorded(made[0]);
    recorded(made[1]);
    recorded(made[0]);
    expect((await batch.done).cancelled).toBe(false);
    // The workers that finished are kept, and still hold the input.
    const next = pool.run(run, ['9'], null);
    expect(made).toHaveLength(2);
    expect(made[0].last.input).toBeUndefined();
    recorded(made[0]);
    expect(seedsOf((await next.done).records)).toEqual(['9']);
  });

  test('sends a worker its input again when it asks, for the seed it has', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(1, make);
    const first = pool.run(run, ['1'], null);
    recorded(made[0]);
    await first.done;
    const batch = pool.run(run, ['2'], null);
    expect(made[0].last.input).toBeUndefined();
    made[0].answer({ type: 'need-input' });
    expect([made[0].last.seed, made[0].last.input]).toEqual(['2', run.input]);
    recorded(made[0]);
    expect(seedsOf((await batch.done).records)).toEqual(['2']);
  });

  test('a worker that fails rejects the batch once, and the next batch runs on new workers sent their input', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(2, make);
    const batch = pool.run(run, ['1', '2', '3'], null);
    recorded(made[0]);
    made[1].fail('the worker fell over');
    made[0].fail('and another');
    await expect(batch.done).rejects.toThrow('the worker fell over');
    expect(made.map((worker) => worker.terminated)).toEqual([1, 1]);

    const next = pool.run(run, ['2', '3'], null);
    expect(made).toHaveLength(4);
    expect(made.slice(2).map((worker) => worker.last.input !== undefined)).toEqual([true, true]);
    made[1].answer({ type: 'record', record: record('2') });
    expect(await standing(next.done)).toBe('pending');
    made.slice(2).forEach(recorded);
    expect(await next.done).toEqual({ cancelled: false, records: [record('2'), record('3')] });
  });

  test('rejects with core\'s refusals when the input is refused, which is neither a cancelled batch nor a failed seed', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(2, make);
    const batch = pool.run(run, ['1', '2'], null);
    made[0].answer({ type: 'errors', errors: [{ code: 'unknown', path: 'bind.red', message: 'no' }] });
    const error = await batch.done.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InputErrors);
    expect((error as InputErrors).issues).toEqual([{ code: 'unknown', path: 'bind.red', message: 'no' }]);
    expect(() => pool.run(run, ['1'], null)).not.toThrow();
  });

  test('disposed twice with a batch running, it ends each worker once, settles the batch as cancelled, and takes nothing more', async () => {
    const { made, make } = handWorkers();
    const pool = new BatchPool(2, make);
    const batch = pool.run(run, ['1', '2', '3'], null);
    recorded(made[1]);
    pool.dispose();
    pool.dispose();
    const result = await batch.done;
    expect([result.cancelled, seedsOf(result.records)]).toEqual([true, ['2']]);
    expect(made.map((worker) => worker.terminated)).toEqual([1, 1]);
    made.forEach(recorded);
    expect(seedsOf(result.records)).toEqual(['2']);
    expect(() => pool.run(run, ['4'], null)).toThrow('disposed');
    batch.cancel();

    const again = new BatchPool(1, make);
    const fresh = again.run(run, ['4'], null);
    expect(made[2].last.input).toEqual(run.input);
    recorded(made[2]);
    expect(seedsOf((await fresh.done).records)).toEqual(['4']);
  });
});

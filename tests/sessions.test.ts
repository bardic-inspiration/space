// Preparing and checking a session (`docs/workers.md`): a run is made ready
// before it is played, and a match is inspected or left only as evidence of
// the run it is offered with. The real worker scripts run here (`threads.ts`).

import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { CORE_COMMIT, CompileError, fold, hashLog, type GameEvent } from '../src/core.ts';
import { failed, type MetricsDoc } from '../src/analyze/metrics.ts';
import { BatchPool, Incompatible, InputErrors, SessionClient, type MatchEvidence, type Run } from '../src/engine/client.ts';
import { compileInput, makeRun, type Compiled } from '../src/engine/input.ts';
import { choiceOf, type DecisionInfo } from '../src/engine/session.ts';
import { StateCache, decisionsOf } from '../src/log/cursor.ts';
import { Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';
import { threads, useThreads } from './threads.ts';

const seen = vi.hoisted(() => ({ explained: 0, replayed: 0, forked: 0 }));
vi.mock('../src/core.ts', async (original) => {
  const core = await original<typeof import('../src/core.ts')>();
  const explain = core.Match.prototype.explain;
  core.Match.prototype.explain = function (...args) {
    seen.explained += 1;
    return explain.apply(this, args);
  };
  return {
    ...core,
    replay: (...args: Parameters<typeof core.replay>) => (seen.replayed += 1, core.replay(...args)),
    fork: (...args: Parameters<typeof core.fork>) => (seen.forked += 1, core.fork(...args)),
  };
});

const project = await Project.open(exampleProject());
const holdem = project.resolve('holdem', '@four-handed')!.input;
const yard = project.resolve('junkyard', '@yard')!.input;
const bytes = (value: unknown) => JSON.stringify(value);
const refusal = (promise: Promise<unknown>) => promise.then(() => { throw new Error('it was not refused'); }, (error: unknown) => error as Error);

describe('prepare', () => {
  let client: SessionClient;
  beforeAll(() => {
    useThreads();
    client = new SessionClient();
  });

  test('gives the state the scenario\'s setup writes fold to, and how many they are, with nothing decided', async () => {
    const run = await makeRun(yard);
    const { scenario } = compileInput(yard);
    const { initial, setupCount } = await client.prepare(run);
    expect(setupCount).toBe(scenario.setup.length);
    expect(initial).toEqual(fold(scenario.setup as GameEvent[]));
    expect(threads[0].answered.at(-1)!.type).toBe('prepared');

    // The same state as a match's log gives between its seed and its first entry of play.
    const { log } = await client.play(run, 1);
    expect(initial).toEqual(fold(log.slice(1, 1 + setupCount)));
    const { rng: _rng, ...start } = new StateCache(log).at(1 + setupCount);
    const { rng: _none, ...prepared } = initial;
    expect(prepared).toEqual(start);
    expect(log.slice(0, 1 + setupCount).some((entry) => entry.t === 'intent')).toBe(false);
  });

  test('reports each of core\'s codes, paths and messages for a bad binding, before anything is played', async () => {
    const input = { ...yard, bind: { nobody: 'random', rust: 'no-such', moss: 'nor-this' } };
    let core: CompileError | undefined;
    try {
      compileInput(input);
    } catch (error) {
      core = error as CompileError;
    }
    expect(core!.issues).toEqual([
      { code: 'unknown', path: 'bind.nobody', message: '"nobody" is not a seat in this scenario' },
      { code: 'unknown', path: 'bind.rust', message: 'unknown behavior "no-such"' },
      { code: 'unknown', path: 'bind.moss', message: 'unknown behavior "nor-this"' },
    ]);
    const sent = threads[0].sent.length;
    const error = await refusal(client.prepare(await makeRun(input)));
    expect(error).toBeInstanceOf(InputErrors);
    expect((error as InputErrors).issues).toEqual(core!.issues);
    expect(threads[0].sent.slice(sent).map((message) => message.type)).toEqual(['prepare']);
  });
});

describe('a match of hold\'em, as evidence', () => {
  let client: SessionClient;
  let run: Run;
  /** The same play on another variant: a map nothing uses is beside the table. */
  let twin: Run;
  let compiled: Compiled;
  let parent: MatchEvidence;
  let kept: string;
  /** A decision with more than one option, and what the session says of it. */
  let seq: number;
  let info: DecisionInfo;

  beforeAll(async () => {
    useThreads();
    client = new SessionClient();
    run = await makeRun(holdem);
    twin = await makeRun({ ...holdem, maps: { ...holdem.maps, spare: { ...(Object.values(holdem.maps)[0] as object) } } });
    compiled = compileInput(holdem);
    parent = await client.play(run, 3);
    kept = bytes(parent);
    seq = decisionsOf(parent.log)[20];
    info = await client.decision(run, parent, seq);
  });
  beforeEach(() => {
    seen.explained = seen.replayed = seen.forked = 0;
  });
  const sentSince = (count: number) => threads[0].sent.slice(count).map((message) => message.type);

  test('is the core commit and variant it was played under, beside core\'s record and log', () => {
    expect(parent.core).toBe(CORE_COMMIT);
    expect(parent.variant).toBe(run.hash);
    expect(parent.record.logHash).toBe(hashLog(parent.log));
    expect([parent.record.ruleset, parent.record.scenario, parent.record.seed]).toEqual(['holdem', compiled.scenario.doc.scenario.id, '3']);
  });

  test('is rewound to a decision and inspected there: who decided, what was legal, what was chosen, why, and what the rules asked the board', async () => {
    const entry = parent.log[seq] as Extract<GameEvent, { t: 'intent' }>;
    // Rewinding is the page's: the state just before the decision is the fold of the entries before it.
    expect(new StateCache(parent.log).at(seq)).toEqual(fold(parent.log.slice(0, seq)));
    expect(info.options.length).toBeGreaterThan(1);
    expect([info.seat, info.agent]).toEqual([entry.seat, entry.agent]);
    expect(info.options[info.chosen].intent).toBe(entry.intent);

    const answer = (await client.explain(run, parent, seq, entry.intent))!;
    expect(answer.intent).toBe(entry.intent);
    expect(answer.legal).toBe(info.intents.find((held) => held.intent === entry.intent)!.legal);
    expect(await client.explain(run, parent, seq, 'no-such-intent')).toBeNull();
    const calls = await client.calls(run, parent, seq, entry.intent, { candidate: 0 });
    expect(calls).toHaveLength(answer.candidates[0].gates.reduce((sum, gate) => sum + gate.calls, 0));
    // One explanation answers all three questions.
    expect(seen.explained).toBe(1);
    expect(bytes(parent)).toBe(kept);
  });

  test('gives its own log again when the same choice is repeated, and another match when a different one is made, the parent unchanged and both logs verified', async () => {
    const again = await client.branch(run, parent, seq, { choose: choiceOf(info, info.chosen) });
    expect(bytes(again.log)).toBe(bytes(parent.log));
    expect(bytes(again.record)).toBe(bytes(parent.record));

    const other = info.options.findIndex((_option, index) => index !== info.chosen);
    const forked = await client.branch(run, parent, seq, { choose: choiceOf(info, other) });
    expect(bytes(forked.log.slice(0, seq))).toBe(bytes(parent.log.slice(0, seq)));
    expect((forked.log[seq] as { intent: string }).intent).toBe(info.options[other].intent);
    expect(forked.record.logHash).not.toBe(parent.record.logHash);
    expect(forked.record.logHash).toBe(hashLog(forked.log));
    expect([forked.core, forked.variant]).toEqual([CORE_COMMIT, run.hash]);
    expect(forked.log).not.toBe(parent.log);

    expect(bytes(parent)).toBe(kept);
    expect(await client.replay(run, parent)).toEqual({ ok: true });
    expect(await client.replay(run, forked)).toEqual({ ok: true });
    // The fork is inspected as a match of its own.
    expect((await client.decision(run, forked, seq)).chosen).toBe(other);
  });

  test('once checked, can\'t have its log changed in place', async () => {
    await client.replay(run, parent);
    expect(() => { parent.log.push(parent.log[0]); }).toThrow(TypeError);
    expect(() => { parent.log[seq] = parent.log[0]; }).toThrow(TypeError);
  });

  test('of another variant is refused before the worker is asked, though both variants write the same log', async () => {
    const same = await client.play(twin, 3);
    expect(twin.hash).not.toBe(run.hash);
    expect(same.record.logHash).toBe(parent.record.logHash);
    expect(bytes(same.log)).toBe(bytes(parent.log));
    expect(same.variant).toBe(twin.hash);
    // Each is evidence of its own run, and is inspected under it.
    expect((await client.decision(twin, same, seq)).chosen).toBe(info.chosen);
    seen.explained = seen.replayed = seen.forked = 0;

    const sent = threads[0].sent.length;
    for (const [asked, evidence] of [[twin, parent], [run, same]] as const) {
      const offered = evidence === parent ? run.hash : twin.hash;
      const message = expect.stringContaining(`variant ${offered}`);
      expect(await client.replay(asked, evidence)).toEqual({ ok: false, error: message });
      for (const ask of [
        () => client.decision(asked, evidence, seq), () => client.explain(asked, evidence, seq, 'fold'),
        () => client.calls(asked, evidence, seq, 'fold', { candidate: 0 }), () => client.branch(asked, evidence, seq, {}),
      ]) {
        const error = await refusal(ask());
        expect(error).toBeInstanceOf(Incompatible);
        expect(error.message).toEqual(message);
      }
    }
    expect(sentSince(sent)).toEqual([]);
    expect(seen).toEqual({ explained: 0, replayed: 0, forked: 0 });
  });

  const altered = (): GameEvent[] => parent.log.map((entry, index) => (index === seq ? { ...entry, intent: 'altered' } as GameEvent : entry));
  test.each<[string, RegExp, () => MatchEvidence]>([
    ['another core commit', /played on core 0{40}, and this build runs/, () => ({ ...parent, core: '0'.repeat(40) })],
    ['another seed', /record is of seed 4, and the log of seed 3/, () => ({ ...parent, record: { ...parent.record, seed: '4' } })],
    ['an altered log', /the log has been altered/, () => ({ ...parent, log: altered() })],
    ['a log cut short', /the log has been altered/, () => ({ ...parent, log: parent.log.slice(0, -1) })],
    ['a log without its seed', /does not start with its seed/, () => ({ ...parent, log: parent.log.slice(1) })],
  ])('with %s is refused before the worker is asked', async (_what, message, make) => {
    const evidence = make();
    const sent = threads[0].sent.length;
    expect(await client.replay(run, evidence)).toEqual({ ok: false, error: expect.stringMatching(message) });
    for (const ask of [
      () => client.decision(run, evidence, seq), () => client.explain(run, evidence, seq, 'fold'),
      () => client.calls(run, evidence, seq, 'fold', { candidate: 0 }), () => client.branch(run, evidence, seq, {}),
    ]) {
      const error = await refusal(ask());
      expect(error).toBeInstanceOf(Incompatible);
      expect(error.message).toMatch(message);
    }
    expect(sentSince(sent)).toEqual([]);
    expect(seen).toEqual({ explained: 0, replayed: 0, forked: 0 });
  });

  test.each<[string, RegExp, Partial<MatchEvidence['record']>]>([
    ['another scenario', /record is of scenario "heads-up", and the run is of/, { scenario: 'heads-up' }],
    ['another ruleset', /record is of ruleset "junkyard", and the run is of "holdem"/, { ruleset: 'junkyard' }],
    ['another version of the ruleset', /record is of holdem 0\.0\.0-other, and the run is of/, { version: '0.0.0-other' }],
  ])('with a record of %s is refused by the worker before it replays, forks or explains anything', async (_what, message, change) => {
    const evidence = { ...parent, record: { ...parent.record, ...change } };
    expect(await client.replay(run, evidence)).toEqual({ ok: false, error: expect.stringMatching(message) });
    for (const ask of [
      () => client.decision(run, evidence, seq), () => client.explain(run, evidence, seq, 'fold'),
      () => client.calls(run, evidence, seq, 'fold', { candidate: 0 }), () => client.branch(run, evidence, seq, {}),
    ]) {
      const error = await refusal(ask());
      expect(error).toBeInstanceOf(Incompatible);
      expect(error.message).toMatch(message);
    }
    expect(threads[0].answered.slice(-5).map((reply) => reply.type)).toEqual(['replayed', 'refused', 'refused', 'refused', 'refused']);
    expect(seen).toEqual({ explained: 0, replayed: 0, forked: 0 });
  });

  test('is not inspected or left at an entry that is no decision: a write, a ruling, or past the end', async () => {
    const decisions = new Set(decisionsOf(parent.log));
    const write = parent.log.findIndex((entry, index) => index > seq && entry.t !== 'intent');
    const sent = threads[0].sent.length;
    for (const at of [0, write, parent.log.length, -1, 2.5]) {
      expect(decisions.has(at)).toBe(false);
      for (const ask of [
        () => client.decision(run, parent, at), () => client.explain(run, parent, at, 'fold'),
        () => client.calls(run, parent, at, 'fold', { candidate: 0 }), () => client.branch(run, parent, at, {}),
      ]) {
        const error = await refusal(ask());
        expect(error).toBeInstanceOf(Incompatible);
        expect(error.message).toMatch(/not a decision: take an index from decisionsOf\(log\)/);
      }
    }
    expect(sentSince(sent)).toEqual([]);
    expect(seen).toEqual({ explained: 0, replayed: 0, forked: 0 });
  });

  test('that was written by other rules does not replay, and the answer says where it parts', async () => {
    const log = altered();
    const evidence = { ...parent, log, record: { ...parent.record, logHash: hashLog(log) } };
    const answer = await client.replay(run, evidence);
    expect(answer).toEqual({ ok: false, error: expect.stringContaining(`entry ${seq}`) });
  });
});

describe('a batch of one seed', () => {
  const metrics: MetricsDoc = { format: 1, metrics: { tick: { value: 'game.tick' }, typo: { value: 'game.ticks' } } };
  let run: Run;
  beforeAll(async () => {
    useThreads();
    run = await makeRun(yard);
  });

  test('gives core\'s record byte for byte as a session gives it, with the variant, the metrics and a metric\'s error beside it', async () => {
    const pool = new BatchPool(1);
    const session = new SessionClient();
    const { records, cancelled } = await pool.run(run, ['5'], metrics).done;
    const played = await session.play(run, 5);
    pool.dispose();
    session.dispose();
    expect(cancelled).toBe(false);
    const [record] = records;
    if (failed(record)) throw new Error(record.error);
    // What the batch worker sent, with what it added taken off: the rest is core's record, key for key in core's order.
    const sent = threads.find((thread) => thread.script === 'batch')!.answered.at(-1)!.record as Record<string, unknown>;
    const { variant, metrics: measured, cells, errors, ...core } = sent;
    expect(JSON.stringify(core)).toBe(JSON.stringify(played.record));
    expect(variant).toBe(run.hash);
    // A metric that can't be worked out is said beside the others, and the match still has its outcome.
    expect(Object.keys(errors as object)).toEqual(['typo']);
    expect(measured).toEqual({ tick: expect.any(Number), typo: null });
    expect(cells).toBeDefined();
    expect(record.outcome).toEqual(played.record.outcome);
  });

  test('tells a seed that failed, an input core refused and a cancelled batch apart from each other and from a metric\'s error', async () => {
    // A seed that fails: the rules throw in play, and its record has the error and no outcome.
    const broken = structuredClone(yard) as { ruleset: { flow: unknown[] } } & typeof yard;
    broken.ruleset.flow.unshift({ set: { 'game.tick': 'game.tick / (game.tick - game.tick)' } });
    const failing = await makeRun(broken);
    const pool = new BatchPool(2);
    const { records, cancelled } = await pool.run(failing, ['1', '2'], metrics).done;
    expect(cancelled).toBe(false);
    expect(records.map((record) => record.seed)).toEqual(['1', '2']);
    for (const record of records) {
      expect(failed(record)).toBe(true);
      expect(Object.keys(record).sort()).toEqual(['error', 'ruleset', 'scenario', 'seed', 'variant', 'version']);
    }

    // An input core refuses: the batch rejects, with core's issues.
    const refused = await refusal(pool.run(await makeRun({ ...yard, bind: { nobody: 'random' } }), ['1'], metrics).done);
    expect(refused).toBeInstanceOf(InputErrors);
    expect((refused as InputErrors).issues).toEqual([{ code: 'unknown', path: 'bind.nobody', message: '"nobody" is not a seat in this scenario' }]);

    // A cancelled batch: it resolves, cancelled, with what came in and nothing made up for the rest.
    const batch = pool.run(run, ['1', '2', '3'], metrics);
    batch.cancel();
    expect(await batch.done).toEqual({ cancelled: true, records: [] });
    pool.dispose();
  });
});

describe('a checked log', () => {
  test('can\'t be changed inside an entry, so what was hashed is what is read after, and a changed copy is refused as altered', async () => {
    useThreads();
    const client = new SessionClient();
    const run = await makeRun(holdem);
    const evidence = await client.play(run, 3);
    const seq = decisionsOf(evidence.log)[20];
    const first = await client.decision(run, evidence, seq);
    const kept = bytes(evidence.log);
    const entry = evidence.log[seq] as { intent: string; params?: Record<string, unknown> };
    expect(() => { entry.intent = 'altered'; }).toThrow(TypeError);
    expect(() => { (entry as Record<string, unknown>).extra = 1; }).toThrow(TypeError);
    const nested = evidence.log.flatMap((held) => Object.values(held)).filter((value) => value !== null && typeof value === 'object');
    expect(nested.length).toBeGreaterThan(0);
    expect(nested.every((value) => Object.isFrozen(value))).toBe(true);
    expect(bytes(evidence.log)).toBe(kept);
    expect(hashLog(evidence.log)).toBe(evidence.record.logHash);
    expect(await client.decision(run, evidence, seq)).toEqual(first);

    // The same change made in a copy: it is hashed as a log of its own, and refused before the worker is asked.
    const copy = { ...evidence, log: structuredClone(evidence.log) };
    (copy.log[seq] as { intent: string }).intent = 'altered';
    const sent = threads[0].sent.length;
    const error = await refusal(client.decision(run, copy, seq));
    expect(error).toBeInstanceOf(Incompatible);
    expect(error.message).toMatch(/the log has been altered/);
    expect(await client.replay(run, copy)).toEqual({ ok: false, error: expect.stringContaining('the log has been altered') });
    expect(threads[0].sent.length).toBe(sent);
    client.dispose();
  });
});

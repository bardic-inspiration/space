// Character entrants (`docs/workers.md`): a host gives core's exports by slot,
// every thread loads them, and their proof is part of what a variant is. The
// real worker scripts run here (`threads.ts`), against two characters built
// with D&D's own content: a Fighter and a Barbarian, with what they wield.

import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  CORE_COMMIT, CompileError, Match, exportEntities, fold, loadScenario, type CompileIssue, type ExportDoc, type GameEvent,
} from '../src/core.ts';
import { resumeBlocks, staleness, type Batch } from '../src/analyze/batches.ts';
import { runJob } from '../src/analyze/metrics.ts';
import { HELD } from '../src/engine/cache.ts';
import { BatchPool, Incompatible, InputErrors, SessionClient, type Run } from '../src/engine/client.ts';
import { compileRules, loadInput, makeRun, rulesHash, variantHash, type Compiled, type RunInput } from '../src/engine/input.ts';
import { branch, choiceOf, decisionAt, play } from '../src/engine/session.ts';
import { StateCache, decisionsOf } from '../src/log/cursor.ts';
import { Project } from '../src/project/project.ts';
import { coreProject } from './helpers.ts';
import { threads, useThreads, type Thread } from './threads.ts';

const seen = vi.hoisted(() => ({ compiled: 0 }));
vi.mock('../src/core.ts', async (original) => {
  const core = await original<typeof import('../src/core.ts')>();
  return { ...core, compile: (...args: Parameters<typeof core.compile>) => (seen.compiled += 1, core.compile(...args)) };
});

const DND = 'dnd-5e-2024';
const project = await Project.open(coreProject());
const worg = project.resolve(DND, '@worg-vs-scout')!.input;
const rules = compileRules(worg);
const { registry } = rules;
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const bytes = (value: unknown) => JSON.stringify(value);

/** A level 1 character of a class's quick build, as core exports it when the build has ended. */
function built(preset: string): ExportDoc {
  const doc = {
    format: 4, scenario: { id: 'creation' }, ruleset: { id: registry.id, version: registry.version }, seats: { player: {}, referee: { referee: true } },
    space: { width: 4, height: 4, levels: 2 }, end: [], limits: { maxDecisions: 2000 }, build: true,
    entities: [{ id: 'armory', from: 'armory' }, { id: 'hero', from: 'new-character', fields: { seat: 'player', side: 'heroes', pos: [0, 0, 0], startLevel: 1 } }],
  };
  const match = new Match(registry, loadScenario(registry, doc, { content: rules.content }), 1);
  let taken = false;
  for (let decision = match.advance(); decision; decision = match.advance()) {
    const quick: number = taken ? -1 : decision.options.findIndex((option) => option.intent === preset);
    taken ||= quick >= 0;
    // Otherwise an Orc acolyte who stops shopping and takes fixed Hit Points, as core's own tests build one.
    match.submit(quick >= 0 ? quick : Math.max(0, decision.options.findIndex((option) => option.intent === 'doneShopping' || option.intent === 'fixedHitPoints'
      || option.params.species === 'orc' || option.params.background === 'acolyte')));
  }
  expect(taken).toBe(true);
  return plain(exportEntities(match, ['hero']));
}

const fighter = built('quickFighter');
const barbarian = built('quickBarbarian');

/** The worg's fight, with a slot for each of two adventurers in the scout's place. */
const fight = {
  format: 4, scenario: { id: 'worg-vs-party', title: 'Worg against a party' }, ruleset: { id: registry.id, version: registry.version },
  seats: { wild: { behavior: 'hunter' }, hero: { behavior: 'skirmisher' }, ally: { behavior: 'skirmisher' }, referee: { referee: true } },
  space: { width: 24, height: 12, levels: 2 },
  slots: {
    hero: { kind: 'creature', fields: { seat: 'hero', side: 'adventurers', pos: [20, 6, 0] } },
    ally: { kind: 'creature', fields: { seat: 'ally', side: 'adventurers', pos: [20, 4, 0] } },
  },
  entities: [{ id: 'worg', from: 'worg', fields: { seat: 'wild', side: 'monsters', pos: [2, 6, 0] } }],
  end: (worg.scenario as { end: unknown }).end,
};
const given = (entrants?: Record<string, ExportDoc>, scenario: unknown = fight): RunInput => ({ ...worg, scenario, bind: {}, ...(entrants ? { entrants } : {}) });
const input = given({ hero: fighter, ally: barbarian });
/** Other variants of the same rules: enough of them push one out of what a thread holds. */
const others = Array.from({ length: HELD }, (_, index) => given({ hero: fighter, ally: barbarian }, { ...fight, limits: { maxDecisions: 900 + index } }));

const changed = (doc: ExportDoc, change: (copy: any) => void): ExportDoc => {
  const copy = plain(doc);
  change(copy);
  return copy;
};
/** Every reason core itself has against an input, loaded with nothing between. */
function coreIssues(refused: RunInput): CompileIssue[] {
  try {
    loadScenario(registry, refused.scenario, { maps: refused.maps, content: rules.content, entrants: refused.entrants });
  } catch (error) {
    if (error instanceof CompileError) return error.issues;
    throw error;
  }
  return [];
}
const refusal = (promise: Promise<unknown>) => promise.then(() => { throw new Error('it was not refused'); }, (error: unknown) => error as Error);
const sessions = () => threads.filter((thread) => thread.script === 'session');
const batches = () => threads.filter((thread) => thread.script === 'batch');
const lastFor = (thread: Thread, hash: string) => thread.sent.filter((message) => message.hash === hash).at(-1)!;

/** One seed, played by the pool. */
const batchOf = async (pool: BatchPool, run: Run, seed = '1') => (await pool.run(run, [seed], null).done).records;

/**
 * Everything a host asks of a run with a match of it, as bytes: the state it
 * starts in, the session's and the batch's records, an inspection, a branch,
 * and both logs replayed.
 */
async function tour(client: SessionClient, pool: BatchPool, run: Run) {
  const prepared = await client.prepare(run);
  const evidence = await client.play(run, 1);
  const [record] = await batchOf(pool, run);
  const seq = decisionsOf(evidence.log).at(-3)!;
  const decision = await client.decision(run, evidence, seq);
  const other = decision.options.findIndex((_, index) => index !== decision.chosen);
  const left = await client.branch(run, evidence, seq, { choose: choiceOf(decision, other) });
  const replays = [await client.replay(run, evidence), await client.replay(run, left)];
  return { prepared, evidence, record, seq, decision, other, left, replays };
}

describe('a legal export with gear', () => {
  let compiled: Compiled;
  let run: Run;
  let first: Awaited<ReturnType<typeof tour>>;
  let client: SessionClient;
  let pool: BatchPool;

  beforeAll(async () => {
    useThreads();
    compiled = loadInput(rules, input);
    run = await makeRun(input);
    client = new SessionClient();
    pool = new BatchPool(1);
    first = await tour(client, pool, run);
  }, 120000);

  test('holds what the character wields and wears, as links to the ruleset\'s content', () => {
    expect(fighter.entities.map(({ id, kind }) => [id, kind])).toEqual([['hero', 'creature']]);
    expect(fighter.links).toEqual([
      { rel: 'wields', from: 'hero', to: 'greatsword' }, { rel: 'wields', from: 'hero', to: 'flail' }, { rel: 'wields', from: 'hero', to: 'javelin' },
      { rel: 'dons', from: 'hero', to: 'chain-mail' },
    ]);
    expect(barbarian.links).toEqual([{ rel: 'wields', from: 'hero', to: 'greataxe' }, { rel: 'wields', from: 'hero', to: 'handaxe' }]);
    expect(fighter.build.steps).toHaveLength(1);
  });

  test('loads in a fresh worker: the state it starts in is core\'s, with each character in its slot and its gear in hand', () => {
    const { initial, setupCount } = first.prepared;
    expect(setupCount).toBe(compiled.scenario.setup.length);
    expect(bytes(initial)).toBe(bytes(fold(compiled.scenario.setup as GameEvent[])));
    // Core fills slots in the order of their names. Both were exported as `hero`: the ally keeps the id, and the Fighter takes the one core gives a new creature.
    expect(initial.entities['creature#1'].fields).toMatchObject({ seat: 'hero', side: 'adventurers', pos: { x: 20, y: 6, z: 0 }, hpBase: fighter.entities[0].fields.hpBase });
    expect(initial.entities.hero.fields).toMatchObject({ seat: 'ally', pos: { x: 20, y: 4, z: 0 }, hpBase: barbarian.entities[0].fields.hpBase });
    expect(initial.links.wields).toEqual(expect.arrayContaining([['creature#1', 'greatsword'], ['creature#1', 'flail'], ['creature#1', 'javelin'], ['hero', 'greataxe'], ['hero', 'handaxe']]));
    expect(initial.links.dons).toEqual([['creature#1', 'chain-mail']]);
    expect(sessions()[0].sent[0].input.entrants).toEqual({ hero: fighter, ally: barbarian });
  });

  test('the session\'s record and the batch\'s are the ones core gives the page, byte for byte', () => {
    const here = play(compiled, 1);
    expect(first.evidence).toMatchObject({ core: CORE_COMMIT, variant: run.hash });
    expect(bytes(first.evidence.record)).toBe(bytes(here.record));
    expect(bytes(first.evidence.log)).toBe(bytes(here.log));
    expect(bytes(first.record)).toBe(bytes(runJob(compiled, run.hash, '1', null)));
    expect(first.record).toMatchObject({ ...first.evidence.record, variant: run.hash });
    expect(first.evidence.record.outcome).toEqual({ result: 'win', winner: 'adventurers', rounds: 4 });
    expect(batches()[0].sent[0].input.entrants).toEqual({ hero: fighter, ally: barbarian });
  });

  test('a rewind, an inspection, a branch and a replay agree with the page', () => {
    const { evidence, prepared, seq, decision, other, left, replays } = first;
    const { rng: _rng, ...start } = new StateCache(evidence.log).at(1 + prepared.setupCount);
    const { rng: _none, ...initial } = prepared.initial;
    expect(bytes(start)).toBe(bytes(initial));
    expect(bytes(decision)).toBe(bytes(decisionAt(compiled, evidence.log, seq)));
    expect(other).toBeGreaterThanOrEqual(0);
    const here = branch(compiled, evidence.log, seq, { choose: choiceOf(decision, other) });
    expect(bytes(left.record)).toBe(bytes(here.record));
    expect(left.record.logHash).not.toBe(evidence.record.logHash);
    expect(left.variant).toBe(run.hash);
    expect(replays).toEqual([{ ok: true }, { ok: true }]);
  });

  test('loads again after the threads have dropped it, and everything agrees with the first time', async () => {
    const [session, batch] = [sessions()[0], batches()[0]];
    expect(lastFor(session, run.hash).input).toBeUndefined();
    for (const other of others) {
      const pushing = await makeRun(other);
      await client.prepare(pushing);
      await batchOf(pool, pushing);
    }
    seen.compiled = 0;
    const again = await tour(client, pool, run);
    expect(bytes(again)).toBe(bytes(first));
    // The same threads, sent the entrants once more, and the rules they held were not compiled again.
    expect([sessions(), batches()].map((list) => list.length)).toEqual([1, 1]);
    expect(session.sent.filter((message) => message.hash === run.hash && message.input).map((message) => message.input.entrants)).toEqual([input.entrants, input.entrants]);
    expect(batch.sent.filter((message) => message.hash === run.hash && message.input).map((message) => message.input.entrants)).toEqual([input.entrants, input.entrants]);
    expect(seen.compiled).toBe(0);
  });

  test('loads in a second pair of fresh workers as in the first', async () => {
    const [fresh, freshPool] = [new SessionClient(), new BatchPool(1)];
    expect(bytes(await tour(fresh, freshPool, run))).toBe(bytes(first));
    expect([sessions(), batches()].map((list) => list.length)).toEqual([2, 2]);
    fresh.dispose();
    freshPool.dispose();
  });
});

describe('what names a variant with entrants', () => {
  const reversed = (value: unknown): unknown => (Array.isArray(value) ? value.map(reversed)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value);
  const proofChanged = changed(fighter, (doc) => {
    const species = doc.build.steps[0].log.find((entry: any) => entry.t === 'intent' && entry.intent === 'chooseSpecies');
    species.params.species = 'elf';
  });
  const variants: [string, RunInput][] = [
    ['a slot', given({ hero: barbarian, ally: fighter })],
    ['an export', given({ hero: fighter, ally: built('quickRogue') })],
    ['a proof', given({ hero: proofChanged, ally: barbarian })],
    ['a field with its proof unchanged', given({ hero: changed(fighter, (doc) => { doc.entities[0].fields.hpBase += 10; }), ally: barbarian })],
    ['a slot more', given({ hero: fighter, ally: barbarian, ghost: fighter })],
    ['a slot fewer', given({ hero: fighter })],
  ];

  test('the order of the slot dictionary, and of the keys of an export, changes nothing', async () => {
    const turned = given({ ally: reversed(barbarian) as ExportDoc, hero: reversed(fighter) as ExportDoc });
    expect(Object.keys(turned.entrants!)).toEqual(['ally', 'hero']);
    expect(bytes(turned.entrants!.hero)).not.toBe(bytes(fighter));
    expect(await variantHash(turned)).toBe(await variantHash(input));
    expect(await variantHash(plain(input))).toBe(await variantHash(input));
    expect(bytes(play(loadInput(rules, turned), 1).record)).toBe(bytes(play(loadInput(rules, input), 1).record));
  });

  test('the order of a list in an export is part of the name', async () => {
    const links = given({ hero: changed(fighter, (doc) => doc.links.reverse()), ally: barbarian });
    const steps = given({ hero: changed(fighter, (doc) => doc.build.steps[0].log.reverse()), ally: barbarian });
    expect(new Set([await variantHash(input), await variantHash(links), await variantHash(steps)]).size).toBe(3);
  });

  test.each(variants)('changing %s gives another variant of the same rules', async (_what, other) => {
    expect(await variantHash(other)).not.toBe(await variantHash(input));
    expect(await rulesHash(other)).toBe(await rulesHash(input));
  });

  test('every change gives a name of its own', async () => {
    const hashes = await Promise.all([input, ...variants.map(([, other]) => other)].map((each) => variantHash(each)));
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  test('no entrants and an empty set are one variant, named as before entrants could be given', async () => {
    const none = await variantHash(worg);
    expect(await variantHash({ ...worg, entrants: {} })).toBe(none);
    expect(await variantHash({ ...worg, entrants: undefined })).toBe(none);
    expect(none).toBe((await makeRun(structuredClone(worg))).hash);
    expect(await variantHash(given({}))).toBe(await variantHash(given()));
  });

  test('entrants that are not a map are refused before anything is hashed', async () => {
    for (const entrants of [[fighter], 'hero', null]) {
      const error = await refusal(makeRun({ ...input, entrants } as unknown as RunInput));
      expect(error).toBeInstanceOf(InputErrors);
      expect((error as InputErrors).issues).toEqual([{ path: 'entrants', message: 'the input\'s entrants are not a map' }]);
    }
  });

  describe('in threads that hold the first', () => {
    let client: SessionClient;
    let pool: BatchPool;
    let run: Run;
    let swapped: Run;
    let evidence: Awaited<ReturnType<SessionClient['play']>>;

    beforeAll(async () => {
      useThreads();
      client = new SessionClient();
      pool = new BatchPool(1);
      run = await makeRun(input);
      swapped = await makeRun(variants[0][1]);
      evidence = await client.play(run, 1);
      await batchOf(pool, run);
    }, 120000);
    beforeEach(() => {
      seen.compiled = 0;
    });

    test('a match of the first is no evidence of the changed run: nothing of it is replayed, inspected or left', async () => {
      const asked = sessions()[0].sent.length;
      const seq = decisionsOf(evidence.log)[0];
      const words = `the match was played under variant ${run.hash}, and the run is ${swapped.hash}: play the seed again to inspect it`;
      expect(await client.replay(swapped, evidence)).toEqual({ ok: false, error: words });
      for (const ask of [client.decision(swapped, evidence, seq), client.explain(swapped, evidence, seq, 'move'), client.branch(swapped, evidence, seq, {})]) {
        const error = await refusal(ask);
        expect(error).toBeInstanceOf(Incompatible);
        expect(error.message).toBe(words);
      }
      expect(sessions()[0].sent.length).toBe(asked);
    });

    test('the changed run is loaded and played afresh, on the rules already compiled', async () => {
      const [session, batch] = [sessions()[0], batches()[0]];
      const played = await client.play(swapped, 1);
      const [record] = await batchOf(pool, swapped);
      expect(lastFor(session, swapped.hash).input.entrants).toEqual({ hero: barbarian, ally: fighter });
      expect(lastFor(batch, swapped.hash).input.entrants).toEqual({ hero: barbarian, ally: fighter });
      expect(seen.compiled).toBe(0);
      expect(played.variant).toBe(swapped.hash);
      expect(played.record.logHash).not.toBe(evidence.record.logHash);
      expect(record).toMatchObject({ variant: swapped.hash, logHash: played.record.logHash });
      // Each match is inspected under its own run, from what the worker kept for that run.
      expect(['wild', 'hero', 'ally']).toContain((await client.decision(swapped, played, decisionsOf(played.log)[0])).seat);
      expect(await client.replay(run, evidence)).toEqual({ ok: true });
    });

    test('a batch of the first is stale under the changed run, and is not resumed into it', () => {
      const batch: Batch = {
        path: 'studio/batches/dnd-5e-2024/party/run-1', records: [], damage: [],
        doc: { format: 1, variant: { id: 'party', hash: run.hash }, ruleset: DND, core: CORE_COMMIT, seeds: { from: 1, to: 4 }, metrics: 'm' },
      };
      expect(resumeBlocks(batch, { exists: true, hash: run.hash, metrics: 'm' })).toEqual([]);
      expect(staleness(batch, { hash: swapped.hash, metrics: 'm' })).toEqual(['variant']);
      expect(resumeBlocks(batch, { exists: true, hash: swapped.hash, metrics: 'm' })).toEqual(['the variant changed']);
    });
  });
});

describe('an input core refuses, after one it took', () => {
  const species = (doc: any) => doc.build.steps[0].log.find((entry: any) => entry.t === 'intent' && entry.intent === 'chooseSpecies');
  const refused: [string, RunInput, string[]][] = [
    ['a forged field', given({ hero: changed(fighter, (doc) => { doc.entities[0].fields.hpBase += 10; }), ally: barbarian }),
      ['invalid scenario.slots.hero.entities.0.fields.hpBase']],
    ['a forged link', given({ hero: changed(fighter, (doc) => { doc.links.push({ rel: 'learned', from: 'hero', to: 'fire-bolt' }); }), ally: barbarian }),
      ['invalid scenario.slots.hero.links.4']],
    ['an invalid proof', given({ hero: changed(fighter, (doc) => { species(doc).params.species = 'elf'; }), ally: barbarian }),
      ['invalid scenario.slots.hero.build.steps.0']],
    ['an export of another version of the rules', given({ hero: changed(fighter, (doc) => { doc.export.ruleset.version = '9.0.0'; }), ally: barbarian }),
      ['version scenario.slots.hero.export.ruleset']],
    ['an export that needs an extension the run lacks', given({ hero: changed(fighter, (doc) => { doc.export.extensions.push('homebrew'); }), ally: barbarian }),
      ['version scenario.slots.hero.export.extensions']],
    ['a missing slot', given({ hero: fighter }), ['invalid scenario.slots.ally']],
    ['an extra slot', given({ hero: fighter, ally: barbarian, ghost: fighter }), ['unknown scenario.slots.ghost']],
  ];
  let client: SessionClient;
  let pool: BatchPool;
  let run: Run;

  beforeAll(async () => {
    useThreads();
    client = new SessionClient();
    pool = new BatchPool(1);
    run = await makeRun(input);
    await client.play(run, 1);
    await batchOf(pool, run);
  }, 120000);

  test.each(refused)('%s is refused with core\'s paths, by the page, the session and the batch', async (_what, bad, paths) => {
    const issues = coreIssues(bad);
    expect(issues.map(({ code, path }) => `${code} ${path}`)).toEqual(paths);
    let here: unknown;
    try {
      loadInput(rules, bad);
    } catch (error) {
      here = error;
    }
    expect((here as CompileError).issues).toEqual(issues);

    const badRun = await makeRun(bad);
    expect(badRun.hash).not.toBe(run.hash);
    expect(badRun.rules).toBe(run.rules);
    for (const ask of [client.prepare(badRun), client.play(badRun, 1)]) {
      const error = await refusal(ask);
      expect(error).toBeInstanceOf(InputErrors);
      expect((error as InputErrors).issues).toEqual(issues);
    }
    // The batch fails whole: no record says the seed was played and lost.
    const records: unknown[] = [];
    const error = await refusal(pool.run(badRun, ['1', '2'], null, (record) => records.push(record)).done);
    expect(error).toBeInstanceOf(InputErrors);
    expect((error as InputErrors).issues).toEqual(issues);
    expect(records).toEqual([]);
    // The session worker kept nothing of the refused input: the play came without it, and the worker asked for it again.
    expect(sessions()).toHaveLength(1);
    expect(sessions()[0].sent.filter((message) => message.hash === badRun.hash).map((message) => message.input?.entrants)).toEqual([bad.entrants, undefined, bad.entrants]);
    expect(sessions()[0].answered.slice(-3).map((reply) => reply.type)).toEqual(['errors', 'need-input', 'errors']);
    expect(lastFor(batches().at(-1)!, badRun.hash).input.entrants).toEqual(bad.entrants);
  });

  test('the run they took first still plays', async () => {
    const evidence = await client.play(run, 1);
    expect(await client.replay(run, evidence)).toEqual({ ok: true });
    expect((await batchOf(pool, run))[0]).toMatchObject({ variant: run.hash, logHash: evidence.record.logHash });
  });
});

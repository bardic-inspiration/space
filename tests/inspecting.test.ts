// A decision on demand (`docs/inspecting.md`): the options at once, one
// intent's explanation when asked, and host calls when drawn. Sizes are
// counted in the bytes of what the real session worker sends.

import { beforeAll, describe, expect, test, vi } from 'vitest';
import { fork, type Explanation } from '../src/core.ts';
import { SessionClient, type Run } from '../src/engine/client.ts';
import { compileInput, rulesHash, variantHash, type Compiled } from '../src/engine/input.ts';
import { legalFirst, refusalOf, scoreOf } from '../src/engine/inspect.ts';
import { decisionAt, play } from '../src/engine/session.ts';
import { decisionsOf } from '../src/log/cursor.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';
import { threads, useThreads } from './threads.ts';

const seen = vi.hoisted(() => ({ explained: 0 }));
vi.mock('../src/core.ts', async (original) => {
  const core = await original<typeof import('../src/core.ts')>();
  const explain = core.Match.prototype.explain;
  core.Match.prototype.explain = function (...args) {
    seen.explained += 1;
    return explain.apply(this, args);
  };
  return core;
});

const project = await Project.open(exampleProject());
const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const MB = 1024 * 1024;

async function runOf(ruleset: string, variant: string): Promise<Run> {
  const { input } = project.resolve(ruleset, variant)!;
  return { input, hash: await variantHash(input), rules: await rulesHash(input) };
}

describe('the 523-option decision of sunken-crypt', () => {
  const SEQ = 475;
  let client: SessionClient;
  let run: Run;
  let log: Awaited<ReturnType<SessionClient['play']>>;
  /** What core explains, asked directly. */
  let whole: Explanation;
  const ask = <T>(call: (id: [Run, typeof log.log, string, number]) => Promise<T>) => call([run, log.log, log.record.logHash, SEQ]);
  const lastReply = () => threads.at(-1)!.answered.at(-1)!;

  beforeAll(async () => {
    useThreads();
    client = new SessionClient();
    run = await runOf('dnd-5e-2024', '@sunken-crypt');
    log = await client.play(run, 1);
    const compiled = compiledOf(project, 'dnd-5e-2024', '@sunken-crypt');
    const match = fork(compiled.registry, compiled.scenario, log.log, SEQ);
    match.advance();
    whole = match.explain();
    seen.explained = 0;
  }, 120000);

  test('is sent in under 1 MB, with its intents in the order offered and nothing explained', async () => {
    const info = await ask((at) => client.decision(...at));
    expect(info.options).toHaveLength(523);
    expect(size(lastReply())).toBeLessThan(MB);
    expect(info).not.toHaveProperty('explanation');
    expect(info.intents.map((held) => held.intent)).toEqual([...new Set(info.options.map((option) => option.intent))]);
    expect(info.intents.reduce((sum, held) => sum + held.legal, 0)).toBe(523);
    expect(seen.explained).toBe(0);
  }, 60000);

  test('answers for `castAt` in under 1 MB, with true counts, legal candidates first and a number for each set of calls', async () => {
    const answer = (await ask((at) => client.explain(...at, 'castAt')))!;
    const core = whole.intents.find((held) => held.intent === 'castAt')!;
    expect(size(lastReply())).toBeLessThan(MB);
    expect(answer.legal).toBe(core.candidates.filter((candidate) => candidate.legal).length);
    expect(answer.illegal).toBe(core.candidates.filter((candidate) => !candidate.legal).length);
    expect(answer.candidates).toHaveLength(Math.min(200, core.candidates.length));
    expect(answer.domains.map((domain) => domain.calls)).toEqual(core.domains.map((domain) => domain.calls.length));
    expect(seen.explained).toBe(1);
  }, 60000);

  test('fetches the host calls of the one domain that is drawn', async () => {
    const domains = whole.intents.find((held) => held.intent === 'castAt')!.domains;
    const at = domains.findIndex((domain) => domain.calls.length > 0);
    const calls = await ask((given) => client.calls(...given, 'castAt', { domain: at }));
    expect(calls).toEqual(domains[at].calls);
    expect(size(lastReply())).toBeLessThan(2 * size(domains[at].calls));
    expect(lastReply()).not.toHaveProperty('answer');
  });

  test('draws the same host calls for a candidate as core explains, and for one of its gates', async () => {
    const cast = whole.intents.find((held) => held.intent === 'cast')!;
    const listed = legalFirst(cast.candidates);
    const at = listed.findIndex((candidate) => candidate.gates.some((gate) => gate.calls.length > 0));
    expect(await ask((given) => client.calls(...given, 'cast', { candidate: at }))).toEqual(listed[at].gates.flatMap((gate) => gate.calls));
    const gate = listed[at].gates.findIndex((held) => held.calls.length > 0);
    expect(await ask((given) => client.calls(...given, 'cast', { candidate: at, gate }))).toEqual(listed[at].gates[gate].calls);
  });

  test('explains nothing again for a second intent', async () => {
    await ask((at) => client.explain(...at, 'cast'));
    await ask((at) => client.explain(...at, 'attack'));
    expect(seen.explained).toBe(1);
  });

  test('has all the legal candidates of an intent up to 200, legal ones first', async () => {
    const answer = (await ask((at) => client.explain(...at, 'cast')))!;
    expect(answer.legal).toBeGreaterThan(200);
    expect(answer.candidates).toHaveLength(200);
    expect(answer.candidates.every((candidate) => candidate.legal)).toBe(true);
    const mixed = (await ask((at) => client.explain(...at, 'attack')))!;
    expect(mixed.candidates.map((candidate) => candidate.legal)).toEqual([...Array(mixed.legal).fill(true), ...Array(mixed.illegal).fill(false)]);
  });

  test('can be asked about an intent that was not legal, and shows the gate that failed', async () => {
    const refused = whole.intents.find((held) => held.candidates.length > 0 && held.candidates.every((candidate) => !candidate.legal))
      ?? whole.intents.find((held) => held.candidates.some((candidate) => !candidate.legal))!;
    const answer = (await ask((at) => client.explain(...at, refused.intent)))!;
    const candidate = answer.candidates.find((held) => !held.legal)!;
    expect(candidate.gates.some((gate) => gate.result === 'fail')).toBe(true);
  });

  test('answers null for an intent the decision does not offer', async () => {
    expect(await ask((at) => client.explain(...at, 'no-such-intent'))).toBeNull();
  });
});

describe('a score', () => {
  /** Every option's score worked out from its terms and goals, at the first decisions of a match. */
  function combined(compiled: Compiled, decisions = 40) {
    const played = play(compiled, 3);
    const found = new Map<string, number>();
    for (const seq of decisionsOf(played.log).slice(0, decisions)) {
      const info = decisionAt(compiled, played.log, seq, played.snapshots);
      info.parts?.forEach((parts, index) => {
        expect(scoreOf(parts)).toBeCloseTo(info.scores![index], 9);
        if (parts.terms.length > 0) found.set(parts.combine, (found.get(parts.combine) ?? 0) + 1);
      });
    }
    return found;
  }

  test('opens to terms that combine to it, for a sum', () => {
    expect(combined(compiledOf(project, 'holdem', '@four-handed')).get('sum')).toBeGreaterThan(0);
  });

  test('opens to terms that combine to it, for a plain expression with goals', () => {
    expect(combined(compiledOf(project, 'dnd-5e-2024', '@worg-vs-scout'), 10).get('scalar')).toBeGreaterThan(0);
  });

  test('opens to terms that combine to it, for a product', () => {
    // No bundled behavior multiplies its terms, so the shark's raise is made to.
    const input = structuredClone(project.resolve('holdem', '@four-handed')!.input);
    (input.behaviors[0] as { behaviors: { shark: { intents: { raise: { combine?: string } } } } }).behaviors.shark.intents.raise.combine = 'product';
    expect(combined(compileInput(input)).get('product')).toBeGreaterThan(0);
  });
});

describe('an amount for a ranged option', () => {
  const range = { type: 'int' as const, min: 40, max: 100 };

  test('is refused outside its range, when it is not whole, and when it is missing', () => {
    expect(refusalOf(39, range)).toMatch(/40/);
    expect(refusalOf(101, range)).toMatch(/100/);
    expect(refusalOf(50.5, range)).toMatch(/whole/);
    expect(refusalOf(Number.NaN, range)).not.toBeNull();
    expect(refusalOf(40, range)).toBeNull();
    expect(refusalOf(100, range)).toBeNull();
  });

  test('is refused off its step', () => {
    expect(refusalOf(45, { ...range, step: 10 })).toMatch(/10/);
    expect(refusalOf(50, { ...range, step: 10 })).toBeNull();
  });
});

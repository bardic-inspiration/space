// Run identity (`docs/inspecting.md`): one constructor makes a run, and its
// two names follow what core reads, in the order core reads it.

import { describe, expect, test, vi } from 'vitest';
import { CORE_COMMIT, compile, CompileError } from '../src/core.ts';
import { listBatches, metricsHash, staleness, writeBatch } from '../src/analyze/batches.ts';
import { runJob } from '../src/analyze/metrics.ts';
import { InputErrors, SessionClient } from '../src/engine/client.ts';
import { canonical, compileInput, makeRun, rulesHash, variantHash, type RunInput } from '../src/engine/input.ts';
import { StateCache } from '../src/log/cursor.ts';
import { Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';
import { useThreads } from './threads.ts';

const project = await Project.open(exampleProject());
const dnd = project.resolve('dnd-5e-2024', '@worg-vs-scout')!.input;
const yard = project.resolve('junkyard', '@yard')!.input;
type Doc = Record<string, unknown>;

/** A document with the keys of one of its maps the other way round. */
const reversed = (doc: Doc, key: string): Doc => ({ ...doc, [key]: Object.fromEntries(Object.entries(doc[key] as Doc).reverse()) });
const withContent = (at: number, doc: unknown): RunInput => ({ ...dnd, content: dnd.content.map((held, index) => (index === at ? doc : held)) });
/** The first content document with a kind of shared entries that has two of them, and those two. */
function sharedPair(): { at: number; doc: Doc; ids: [string, string] } {
  const registry = compile({ kit: dnd.kit, base: dnd.ruleset, modules: dnd.modules, extensions: dnd.extensions });
  for (const [at, doc] of (dnd.content as Doc[]).entries()) {
    const shared = Object.entries(doc.entries as Record<string, { kind: string }>).filter(([, entry]) => registry.kinds.get(entry.kind)?.shared).map(([id]) => id);
    if (shared.length >= 2) return { at, doc, ids: [shared[0], shared[1]] };
  }
  throw new Error('no content document has two shared entries');
}

describe('a run', () => {
  test('is made by one constructor, with the names the two hashes give, and is not to be changed', async () => {
    const run = await makeRun(yard);
    expect(run).toEqual({ input: yard, hash: await variantHash(yard), rules: await rulesHash(yard) });
    expect(run.input).toBe(yard);
    expect(Object.isFrozen(run)).toBe(true);
  });

  test('takes new rules and variant names when two shared entries of a content document change places', async () => {
    const { at, doc, ids } = sharedPair();
    const entries = Object.entries(doc.entries as Doc);
    const [first, second] = ids.map((id) => entries.findIndex(([held]) => held === id));
    [entries[first], entries[second]] = [entries[second], entries[first]];
    const swapped = { ...doc, entries: Object.fromEntries(entries) };
    // The same data by every key: only the order of the entries differs.
    expect(canonical(swapped)).toBe(canonical(doc));
    const [before, after] = await Promise.all([makeRun(dnd), makeRun(withContent(at, swapped))]);
    expect(after.rules).not.toBe(before.rules);
    expect(after.hash).not.toBe(before.hash);
  });

  test('keeps both names when only the keys of a map change places: in a document, among the maps, or among the bindings', async () => {
    const before = await makeRun({ ...dnd, bind: { red: 'random', blue: 'random' } });
    const { at, doc } = sharedPair();
    const first = Object.keys(doc.entries as Doc)[0];
    const entry = (doc.entries as Record<string, Doc>)[first];
    const inner = { ...doc, entries: { ...(doc.entries as Doc), [first]: Object.fromEntries(Object.entries(entry).reverse()) } };
    const after = await makeRun({
      ...withContent(at, Object.fromEntries(Object.entries(inner).reverse())),
      ruleset: reversed(dnd.ruleset as Doc, 'ruleset'),
      scenario: Object.fromEntries(Object.entries(dnd.scenario as Doc).reverse()),
      maps: Object.fromEntries(Object.entries({ ...dnd.maps, spare: { map: { id: 'spare' } } }).reverse()),
      bind: { blue: 'random', red: 'random' },
    });
    const spare = await makeRun({ ...dnd, maps: { ...dnd.maps, spare: { map: { id: 'spare' } } }, bind: { red: 'random', blue: 'random' } });
    expect(after.rules).toBe(before.rules);
    expect(after.hash).toBe(spare.hash);
  });

  test('has the same names worked out warm, from documents hashed before, as cold, from a copy that never was', async () => {
    const warm = await makeRun(dnd);
    const again = await makeRun(dnd);
    const cold = await makeRun(structuredClone(dnd));
    expect([again.hash, again.rules]).toEqual([warm.hash, warm.rules]);
    expect([cold.hash, cold.rules]).toEqual([warm.hash, warm.rules]);
  });

  test('hashes only the documents an edit replaced', async () => {
    await makeRun(dnd);
    const scenario = { ...(dnd.scenario as Doc), note: 'edited' };
    const module = { ...(dnd.modules[0] as Doc), note: 'edited' };
    const edited = { ...dnd, scenario, modules: [module, ...dnd.modules.slice(1)] };
    const documents = [edited.kit, edited.ruleset, ...edited.modules, ...edited.extensions, ...edited.behaviors, ...edited.content, edited.scenario, ...Object.values(edited.maps)];
    const texts = new Set(documents.map((doc) => canonical(doc)));
    const digest = vi.spyOn(crypto.subtle, 'digest');
    await makeRun(edited);
    const hashed = digest.mock.calls.map(([, data]) => new TextDecoder().decode(data as Uint8Array)).filter((text) => texts.has(text));
    digest.mockRestore();
    expect(hashed.sort()).toEqual([canonical(module), canonical(scenario)].sort());
  });

  test('takes new rules for an edit to any document the rules are compiled from', async () => {
    const before = await makeRun(dnd);
    const edits: Partial<RunInput>[] = [
      { kit: { ...(dnd.kit as Doc), note: 1 } }, { ruleset: { ...(dnd.ruleset as Doc), note: 1 } }, { modules: [...dnd.modules].reverse() },
      { extensions: [{}] }, { behaviors: [...dnd.behaviors, {}] }, { content: [...dnd.content].reverse() }, { content: dnd.content.slice(1) },
    ];
    for (const edit of edits) {
      const after = await makeRun({ ...dnd, ...edit });
      expect(after.rules, Object.keys(edit)[0]).not.toBe(before.rules);
      expect(after.hash, Object.keys(edit)[0]).not.toBe(before.hash);
    }
  });

  test('keeps its rules and takes a new variant name for an edit to the scenario, its limits, a map or a seat', async () => {
    const before = await makeRun(dnd);
    const [map] = Object.keys(dnd.maps);
    const edits: Partial<RunInput>[] = [
      { scenario: { ...(dnd.scenario as Doc), note: 1 } },
      { scenario: { ...(dnd.scenario as Doc), limits: { maxDecisions: 7 } } },
      { maps: { ...dnd.maps, [map]: { ...(dnd.maps[map] as Doc), note: 1 } } },
      { bind: { ...dnd.bind, red: 'random' } },
    ];
    const hashes = new Set([before.hash]);
    for (const edit of edits) {
      const after = await makeRun({ ...dnd, ...edit });
      expect(after.rules).toBe(before.rules);
      hashes.add(after.hash);
    }
    expect(hashes.size).toBe(edits.length + 1);
    expect(await variantHash(dnd, 'another-commit')).not.toBe(before.hash);
  });

  test('INV-1: has no place for a seed or a look, and one given beside the input enters neither name', async () => {
    const before = await makeRun(yard);
    const after = await makeRun({ ...yard, seed: '7', look: 'default', presentation: { tokens: {} }, runId: 'r1', at: 12, metrics: { format: 1, metrics: {} } } as RunInput);
    expect([after.hash, after.rules]).toEqual([before.hash, before.rules]);
  });
});

describe('a content document that is not sound', () => {
  const bad: [string, unknown][] = [
    ['has no entries', { format: 4, content: { id: 'spare', version: '1' }, ruleset: 'junkyard' }],
    ['has entries that are no map', { format: 4, content: { id: 'spare', version: '1' }, ruleset: 'junkyard', entries: null }],
    ['has a list for its entries', { format: 4, content: { id: 'spare', version: '1' }, ruleset: 'junkyard', entries: ['a'] }],
    ['is no document', 5],
  ];

  test.each(bad)('that %s still makes a run, reaches core, and comes back with core\'s codes, paths and messages', async (_what, doc) => {
    useThreads();
    const input = { ...yard, content: [doc] };
    const run = await makeRun(input);
    expect(run.hash).not.toBe((await makeRun(yard)).hash);
    let core: CompileError | undefined;
    try {
      compileInput(input);
    } catch (error) {
      core = error as CompileError;
    }
    expect(core).toBeInstanceOf(CompileError);
    expect(core!.issues.length).toBeGreaterThan(0);
    const client = new SessionClient();
    const refused = await client.prepare(run).catch((error: unknown) => error);
    client.dispose();
    expect(refused).toBeInstanceOf(InputErrors);
    expect((refused as InputErrors).issues).toEqual(core!.issues);
    for (const issue of (refused as InputErrors).issues) expect(issue).toEqual({ code: expect.any(String), path: expect.stringMatching(/^content\.0/), message: expect.any(String) });
  });
});

test('a batch and a match kept under a name the variant no longer has stay readable, are marked stale, and keep the name they were given', async () => {
  useThreads();
  const files = await Project.open(exampleProject());
  const then = await makeRun(yard);
  const compiled = compileInput(yard);
  const metrics = await metricsHash(null);
  const records = ['1', '2'].map((seed) => runJob(compiled, then.hash, seed, null));
  writeBatch(files, { format: 1, variant: { id: '@yard', hash: then.hash }, ruleset: 'junkyard', core: CORE_COMMIT, seeds: { from: 1, to: 2 }, metrics }, records);

  const now = await makeRun({ ...yard, scenario: { ...(yard.scenario as Doc), limits: { maxDecisions: 19999 } } });
  expect(now.hash).not.toBe(then.hash);
  const [batch] = listBatches(files, 'junkyard');
  expect(staleness(batch, { hash: then.hash, metrics })).toEqual([]);
  expect(staleness(batch, { hash: now.hash, metrics })).toEqual(['variant']);
  expect(batch.doc.variant.hash).toBe(then.hash);
  expect(batch.records).toEqual(records);
  expect(batch.records.every((record) => record.variant === then.hash)).toBe(true);

  const client = new SessionClient();
  const evidence = await client.play(then, 1);
  const kept = JSON.stringify(evidence);
  const answer = await client.replay(now, evidence);
  client.dispose();
  expect(answer).toEqual({ ok: false, error: expect.stringContaining(`variant ${then.hash}`) });
  expect(JSON.stringify(evidence)).toBe(kept);
  expect(evidence.variant).toBe(then.hash);
  expect(new StateCache(evidence.log).at(evidence.log.length).ended).toBeTruthy();
});

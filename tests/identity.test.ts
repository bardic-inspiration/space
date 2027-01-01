// Run identity (`docs/inspecting.md`): one constructor makes a run, and its
// two names follow what core reads, in the order core reads it.

import { describe, expect, test, vi } from 'vitest';
import { CORE_COMMIT, compile, CompileError } from '../src/core.ts';
import { listBatches, metricsHash, staleness, writeBatch } from '../src/analyze/batches.ts';
import { runJob } from '../src/analyze/metrics.ts';
import { InputErrors, SessionClient } from '../src/engine/client.ts';
import { BatchPool } from '../src/engine/client.ts';
import { canonical, compileInput, makeRun, rulesHash, variantHash, written, type RunInput } from '../src/engine/input.ts';
import { StateCache } from '../src/log/cursor.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { coreProject, exampleProject } from './helpers.ts';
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

  test('keeps both names when only the keys of a map change places in the scenario, in a map document, among the maps, or among the bindings', async () => {
    const [map] = Object.keys(dnd.maps);
    const turned = (doc: unknown): Doc => Object.fromEntries(Object.entries(doc as Doc).reverse());
    const before = await makeRun({ ...dnd, maps: { ...dnd.maps, spare: { map: { id: 'spare' } } }, bind: { red: 'random', blue: 'random' } });
    const after = await makeRun({
      ...dnd,
      scenario: turned(dnd.scenario),
      maps: turned({ ...dnd.maps, [map]: turned(dnd.maps[map]), spare: { map: { id: 'spare' } } }),
      bind: { blue: 'random', red: 'random' },
    });
    expect(canonical(after.input.scenario)).toBe(canonical(dnd.scenario));
    expect(written(after.input.scenario)).not.toBe(written(dnd.scenario));
    expect([after.rules, after.hash]).toEqual([before.rules, before.hash]);
  });

  test('takes new rules and variant names when the keys of a map change places in any document the rules are compiled from', async () => {
    const before = await makeRun(dnd);
    const { at, doc } = sharedPair();
    const first = Object.keys(doc.entries as Doc)[0];
    const entry = (doc.entries as Record<string, Doc>)[first];
    const behaviors = dnd.behaviors[0] as Doc;
    const edits: [string, Partial<RunInput>][] = [
      ['the kit', { kit: Object.fromEntries(Object.entries(dnd.kit as Doc).reverse()) }],
      ['the ruleset', { ruleset: reversed(dnd.ruleset as Doc, 'ruleset') }],
      ['a module', { modules: [Object.fromEntries(Object.entries(dnd.modules[0] as Doc).reverse()), ...dnd.modules.slice(1)] }],
      ['a behavior set', { behaviors: [Object.fromEntries(Object.entries(behaviors).reverse()), ...dnd.behaviors.slice(1)] }],
      ['a content document', { content: withContent(at, Object.fromEntries(Object.entries(doc).reverse())).content }],
      ['a content entry', { content: withContent(at, { ...doc, entries: { ...(doc.entries as Doc), [first]: Object.fromEntries(Object.entries(entry).reverse()) } }).content }],
    ];
    for (const [what, edit] of edits) {
      const input = { ...dnd, ...edit };
      const part = Object.keys(edit)[0] as keyof RunInput;
      // The same data by every key: only an order differs.
      expect(canonical(input[part]), what).toBe(canonical(dnd[part]));
      const after = await makeRun(input);
      expect(after.rules, what).not.toBe(before.rules);
      expect(after.hash, what).not.toBe(before.hash);
    }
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
    const texts = new Set(documents.flatMap((doc) => [canonical(doc), written(doc)]));
    const digest = vi.spyOn(crypto.subtle, 'digest');
    await makeRun(edited);
    const hashed = digest.mock.calls.map(([, data]) => new TextDecoder().decode(data as Uint8Array)).filter((text) => texts.has(text));
    digest.mockRestore();
    // A rule document is named with its keys as written, and the scenario with its keys sorted.
    expect(hashed.sort()).toEqual([written(module), canonical(scenario)].sort());
  });

  test('takes a new name for each document edited in place since the run before, and a new rules name only for one the rules are compiled from', async () => {
    type Open = Record<string, any>;
    const input = structuredClone(dnd) as Open as RunInput & Record<keyof RunInput, any>;
    const [map] = Object.keys(input.maps);
    const edits: [string, boolean, () => void][] = [
      ['the kit', true, () => { input.kit.note = 1; }],
      ['the ruleset', true, () => { input.ruleset.note = 1; }],
      ['a module', true, () => { input.modules[0].note = 1; }],
      ['a behavior set', true, () => { input.behaviors[0].note = 1; }],
      ['a content document', true, () => { input.content[0].note = 1; }],
      ['the scenario', false, () => { input.scenario.limits = { maxDecisions: 5 }; }],
      ['a map document', false, () => { input.maps[map].note = 1; }],
      ['a binding', false, () => { input.bind.red = 'random'; }],
    ];
    const seen = new Set<string>();
    let before = await makeRun(input);
    seen.add(before.hash);
    for (const [what, ofRules, edit] of edits) {
      edit();
      // The same objects, and a copy of the outermost: neither is the name before.
      const [same, copy] = [await makeRun(input), await makeRun({ ...input })];
      expect(same.hash, what).not.toBe(before.hash);
      expect([copy.hash, copy.rules], what).toEqual([same.hash, same.rules]);
      expect(same.rules !== before.rules, what).toBe(ofRules);
      expect([same.hash, same.rules], what).toEqual([await variantHash(input), await rulesHash(input)]);
      seen.add(same.hash);
      before = same;
    }
    expect(seen.size).toBe(edits.length + 1);
    // Each name is the one a host gets that never held the documents before.
    const cold = await makeRun(structuredClone(input));
    expect([cold.hash, cold.rules]).toEqual([before.hash, before.rules]);
  });

  test('names the input as it stands when the run is asked for, whatever is changed while the names are worked out', async () => {
    type Open = Record<string, any>;
    const input = structuredClone(dnd) as Open as RunInput & Record<keyof RunInput, any>;
    const [map] = Object.keys(input.maps);
    const names = { run: async () => { const run = await makeRun(input); return [run.hash, run.rules]; }, variant: async () => [await variantHash(input)], rules: async () => [await rulesHash(input)] };
    // Every part a name is made from, edited in place and put back once the name is in.
    const edits: [string, () => () => void][] = [
      ['the kit', () => { input.kit.note = 1; return () => { delete input.kit.note; }; }],
      ['the ruleset', () => { input.ruleset.note = 1; return () => { delete input.ruleset.note; }; }],
      ...(['modules', 'behaviors', 'content'] as const).flatMap((list): [string, () => () => void][] => [
        [`a document of ${list}`, () => { input[list][0].note = 1; return () => { delete input[list][0].note; }; }],
        [`the list of ${list}`, () => { const held = input[list].pop(); return () => { input[list].push(held); }; }],
      ]),
      ['the list of extensions', () => { input.extensions.push({}); return () => { input.extensions.pop(); }; }],
      ['the scenario', () => { input.scenario.note = 1; return () => { delete input.scenario.note; }; }],
      ['a map document', () => { input.maps[map].note = 1; return () => { delete input.maps[map].note; }; }],
      ['a binding', () => { input.bind.note = 'random'; return () => { delete input.bind.note; }; }],
    ];
    for (const [name, ask] of Object.entries(names)) {
      const asIs = await ask();
      for (const [what, edit] of edits) {
        const asked = ask();
        const undo = edit();
        const got = await asked;
        undo();
        expect(got, `${name}, ${what}`).toEqual(asIs);
      }
    }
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

// A hash is kept only for a document nothing can change (`settled` in `src/engine/input.ts`), so the
// Studio's documents are frozen through: a path that wrote to one in place would keep the name it had.
describe('a document of the Studio\'s project cannot be written to', async () => {
  /** Every map and list of a document, by its path from the top. */
  const parts = (doc: unknown, path = ''): [string, object][] => (doc && typeof doc === 'object'
    ? [[path, doc], ...Object.entries(doc).flatMap(([key, value]) => parts(value, `${path}.${key}`))]
    : []);
  /** Every write a host could try on a part throws, and leaves it as it was. */
  function expectFrozen(what: string, doc: unknown): void {
    const found = parts(doc);
    expect(found.length, what).toBeGreaterThan(0);
    for (const [path, part] of found) {
      const at = `${what}${path}`;
      const before = JSON.stringify(part);
      expect(Object.isFrozen(part), at).toBe(true);
      const held = part as Record<string, unknown>;
      const [key] = Object.keys(part);
      expect(() => { held.note = 1; }, at).toThrow(TypeError);
      if (key !== undefined) {
        expect(() => { held[key] = 'other'; }, at).toThrow(TypeError);
        expect(() => { delete held[key]; }, at).toThrow(TypeError);
      }
      if (Array.isArray(part)) expect(() => { part.push(1); }, at).toThrow(TypeError);
      expect(JSON.stringify(part), at).toBe(before);
    }
  }
  const documents = (input: RunInput): [string, unknown][] => [
    ['kit', input.kit], ['ruleset', input.ruleset], ['scenario', input.scenario],
    ...(['modules', 'extensions', 'behaviors', 'content'] as const).flatMap((list) => input[list].map((doc, index): [string, unknown] => [`${list}.${index}`, doc])),
    ...Object.entries(input.maps).map(([id, doc]): [string, unknown] => [`maps.${id}`, doc]),
  ];

  test('a file it parsed, in every part of an input', () => {
    for (const [ruleset, variant] of [['dnd-5e-2024', '@worg-vs-scout'], ['junkyard', '@yard']]) {
      const found = documents(project.resolve(ruleset, variant)!.input);
      expect(found.length).toBeGreaterThan(4);
      for (const [what, doc] of found) expectFrozen(`${ruleset} ${what}`, doc);
    }
  });

  test('a scenario with a variant\'s limits laid on it', async () => {
    const own = await Project.open(exampleProject());
    own.createVariant('junkyard', 'short', own.variant('junkyard', '@yard')!, 'Short');
    own.writeVariant('junkyard', 'short', { ...own.variant('junkyard', 'short')!.doc, limits: { maxDecisions: 7 } });
    const { scenario } = own.resolve('junkyard', 'short')!.input;
    expect((scenario as { limits: unknown }).limits).toEqual(expect.objectContaining({ maxDecisions: 7 }));
    expect(scenario).not.toBe(own.resolve('junkyard', '@yard')!.input.scenario);
    expectFrozen('the scenario', scenario);
  });

  test('a value its files hand over already parsed, as the bundled examples do', async () => {
    const path = 'rulesets/x/ruleset.yaml';
    const value = { a: 1, list: [{ b: 2 }], map: { c: { d: 3 } } };
    const own = await Project.open(new MemoryFiles({ [path]: 'a: 1\nlist: [{ b: 2 }]\nmap: { c: { d: 3 } }\n' }, 'Held', { [path]: value }));
    expect(own.doc(path)).toBe(value);
    expectFrozen('the value', own.doc(path));
  });
});

// Written out, so that a change to what is hashed, or to how, fails here and not in a host's kept batches.
// The documents are core's own at the commit named, so a new core pin writes both again.
test('the names of core\'s Worg vs Scout are the ones written here', async () => {
  const worg = (await Project.open(coreProject())).resolve('dnd-5e-2024', '@worg-vs-scout')!.input;
  expect(await variantHash(worg, 'd9de106239b048b525c7217ceea5d114017ab8b7')).toBe('b070cc2b6b4da9cd');
  expect(await rulesHash(worg)).toBe('7c1b204daa1662b4');
  // No entrants, an empty set and none given are that one name.
  expect((await makeRun({ ...worg, entrants: {} })).hash).toBe((await makeRun(worg)).hash);
});

describe('two inputs that core plays differently', async () => {
  const holdem = project.resolve('holdem', '@four-handed')!.input;
  const spades = project.resolve('spades', '@partnership')!.input;
  type Open = Record<string, any>;
  const turned = (map: Open): Open => Object.fromEntries(Object.entries(map).reverse());
  const logOf = (input: RunInput) => (runJob(compileInput(input), 'x', '1', null) as { logHash: string }).logHash;
  const globals = holdem.ruleset as Open;
  const other: RunInput = { ...holdem, ruleset: { ...globals, globals: turned(globals.globals) } };

  test('have different names when a ruleset\'s globals stand in another order', async () => {
    expect(logOf(other)).not.toBe(logOf(holdem));
    const [a, b] = [await makeRun(holdem), await makeRun(other)];
    expect(b.rules).not.toBe(a.rules);
    expect(b.hash).not.toBe(a.hash);
  });

  test('have different rules when a function\'s params change places', async () => {
    const ruleset = spades.ruleset as Open;
    const power = { ...ruleset.functions.power, params: turned(ruleset.functions.power.params) };
    const swapped: RunInput = { ...spades, ruleset: { ...ruleset, functions: { ...ruleset.functions, power } } };
    expect(logOf(swapped)).not.toBe(logOf(spades));
    expect((await makeRun(swapped)).rules).not.toBe((await makeRun(spades)).rules);
  });

  test('each get their own registry, in a session and in a pool, and neither\'s match is evidence of the other', async () => {
    useThreads();
    const [first, second] = [await makeRun(holdem), await makeRun(other)];
    const session = new SessionClient();
    const evidence = await session.play(first, 1);
    const played = await session.play(second, 1);
    expect(evidence.record.logHash).toBe(logOf(holdem));
    expect(played.record.logHash).toBe(logOf(other));
    expect(await session.replay(first, played)).toEqual({ ok: false, error: expect.stringContaining(`variant ${second.hash}`) });
    session.dispose();
    const pool = new BatchPool(1);
    await pool.run(first, ['1'], null).done;
    expect(((await pool.run(second, ['1'], null).done).records[0] as { logHash: string }).logHash).toBe(logOf(other));
    pool.dispose();
  });
});

describe('an input with a part missing', () => {
  const parts = ['kit', 'ruleset', 'scenario', 'modules', 'extensions', 'behaviors', 'content', 'maps', 'bind'] as const;

  test('is refused once by each constructor, as issues that name every part, with nothing left unhandled', async () => {
    const unhandled: unknown[] = [];
    const heard = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', heard);
    for (const make of [makeRun, rulesHash, variantHash]) {
      const refused = await make({} as RunInput).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InputErrors);
      expect((refused as InputErrors).issues.map((issue) => issue.path)).toEqual([...parts]);
      for (const issue of (refused as InputErrors).issues) expect(issue.message).toContain(issue.path);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    process.off('unhandledRejection', heard);
    expect(unhandled).toEqual([]);
  });

  test.each(parts)('names %s alone when only it is missing or of the wrong shape', async (part) => {
    const wrong = part === 'maps' || part === 'bind' ? [] : part === 'kit' || part === 'ruleset' || part === 'scenario' ? undefined : {};
    const refused = await makeRun({ ...yard, [part]: wrong } as RunInput).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InputErrors);
    expect((refused as InputErrors).issues).toEqual([{ path: part, message: expect.stringContaining(part) }]);
  });

  test('is still an input when every part is there with nothing in it, and core says what is wrong', async () => {
    const empty: RunInput = { kit: {}, ruleset: {}, modules: [], extensions: [], behaviors: [], content: [], scenario: {}, maps: {}, bind: {} };
    const run = await makeRun(empty);
    expect(() => compileInput(run.input)).toThrow(CompileError);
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

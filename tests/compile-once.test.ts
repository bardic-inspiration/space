// A ruleset is compiled once in each thread that plays, a document is hashed
// once, and a worker is sent what it doesn't hold. Counted in calls and
// messages: the store and the real worker scripts run here (`threads.ts`).

import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { canonical, rulesHash, variantHash } from '../src/engine/input.ts';
import { SessionClient } from '../src/engine/client.ts';
import { studio } from '../src/ui/studio.ts';
import { exampleProject } from './helpers.ts';
import { threads, useThreads } from './threads.ts';

const seen = vi.hoisted(() => ({ events: [] as string[] }));
vi.mock('../src/core.ts', async (original) => {
  const core = await original<typeof import('../src/core.ts')>();
  return { ...core, compile: (...args: Parameters<typeof core.compile>) => (seen.events.push('compile'), core.compile(...args)) };
});
vi.mock('yaml', async (original) => {
  const yaml = await original<typeof import('yaml')>();
  return { ...yaml, parse: (text: string) => (text.includes('\nmodule: {') && seen.events.push('parse'), yaml.parse(text)) };
});

const DND = 'dnd-5e-2024';
const compiles = () => seen.events.filter((event) => event === 'compile').length;

/** Waits until the match on the board is the one the variant in hand now gives. */
const settled = () => vi.waitFor(() => {
  const { state } = studio;
  expect(state.error).toBeNull();
  expect(state.issues).toEqual([]);
  expect(state.running).toBe(false);
  expect(state.match?.hash).toBe(state.hash);
}, { timeout: 60000, interval: 20 });

/** Changes a document of the variant in hand, and waits for its new match. */
async function edit(rel: string, from: string | RegExp, to: string): Promise<void> {
  const before = studio.state.hash;
  const { text } = studio.document(rel);
  const next = text!.replace(from, to);
  expect(next).not.toBe(text);
  studio.writeDocument(rel, next);
  await vi.waitFor(() => expect(studio.state.hash).not.toBe(before), { timeout: 60000, interval: 20 });
  await settled();
}

/** Opens the examples with a variant of its own for a scenario in hand. */
async function open(ruleset: string, scenario: string): Promise<void> {
  await studio.open(exampleProject(), { ruleset, variant: `@${scenario}` });
  const { project } = studio.state;
  project!.createVariant(ruleset, 'mine', project!.variant(ruleset, `@${scenario}`)!);
  await studio.select(ruleset, 'mine');
  await settled();
}

/** The variant hash of what is in hand, worked out from a copy, which has nothing kept for it. */
const hashedAfresh = () => variantHash(structuredClone(studio.state.project!.resolve(studio.state.ruleset, studio.state.variant)!.input));

describe('the page and the session worker', () => {
  beforeAll(async () => {
    useThreads();
    await open(DND, 'worg-vs-scout');
  }, 120000);
  beforeEach(() => {
    seen.events.length = 0;
  });

  test('editing a scenario compiles no rules', async () => {
    await edit('scenarios/worg-vs-scout.yaml', 'pos: [2, 6, 0]', 'pos: [3, 6, 0]');
    expect(compiles()).toBe(0);
    expect(studio.state.hash).toBe(await hashedAfresh());
  });

  test('switching to another D&D scenario compiles no rules', async () => {
    await studio.select(DND, '@mage-duel');
    await settled();
    await studio.select(DND, 'mine');
    await settled();
    expect(compiles()).toBe(0);
  });

  test.each([
    ['a module', 'modules/core.yaml', 'title: Core rules', 'title: Core rules amended'],
    ['a behavior set', 'behaviors/default.yaml', 'behaviorSet: { id: default }', 'behaviorSet: { id: default, title: Amended }'],
    ['a content document', 'content/monsters.yaml', /title: ([^,}]+)/, 'title: Amended monsters'],
  ])('editing %s compiles the rules once on the page and once in the session worker', async (_what, rel, from, to) => {
    await edit(rel, from, to);
    expect(compiles()).toBe(2);
    expect(studio.state.hash).toBe(await hashedAfresh());
  });

  test('an edit hashes only the document it changed', async () => {
    const digest = vi.spyOn(crypto.subtle, 'digest');
    await edit('scenarios/worg-vs-scout.yaml', 'pos: [3, 6, 0]', 'pos: [4, 6, 0]');
    const hashed = digest.mock.calls.map(([, data]) => new TextDecoder().decode(data as Uint8Array));
    digest.mockRestore();
    const { input } = studio.state.resolved!;
    const documents = [input.kit, input.ruleset, ...input.modules, ...input.extensions, ...input.behaviors, ...input.content, input.scenario, ...Object.values(input.maps)];
    const texts = new Set(documents.map((doc) => canonical(doc)));
    expect(hashed.filter((text) => texts.has(text))).toEqual([canonical(input.scenario)]);
  });

  test('the page says the rules are loading before it parses or compiles them, and not after', async () => {
    let was = studio.state.loading;
    const stop = studio.subscribe(() => {
      if (studio.state.loading !== was) seen.events.push((was = studio.state.loading) ? 'loading' : 'loaded');
    });
    await open(DND, 'worg-vs-scout');
    stop();
    expect(seen.events[0]).toBe('loading');
    const loaded = seen.events.indexOf('loaded');
    expect(seen.events.slice(1, loaded)).toContain('parse');
    expect(seen.events.slice(1, loaded)).toContain('compile');
    expect(studio.state.loading).toBe(false);
  });
});

test.each([
  ['a map', () => edit('maps/scrapyard.yaml', 'title: The scrapyard', 'title: The other scrapyard')],
  ['a binding', async () => {
    const before = studio.state.hash;
    studio.updateVariant((doc) => ({ ...doc, bind: { rust: 'random' } }));
    await vi.waitFor(() => expect(studio.state.hash).not.toBe(before));
    await settled();
  }],
])('editing %s compiles no rules', async (_what, change) => {
  useThreads();
  await open('junkyard', 'yard');
  seen.events.length = 0;
  await change();
  expect(compiles()).toBe(0);
});

test('editing an extension compiles the rules once on the page and once in the session worker', async () => {
  useThreads();
  await open(DND, 'worg-vs-scout');
  const before = studio.state.hash;
  studio.updateVariant((doc) => ({ ...doc, extensions: ['rally'] }));
  await vi.waitFor(() => expect(studio.state.hash).not.toBe(before), { timeout: 60000 });
  await settled();
  seen.events.length = 0;
  await edit('extensions/rally.yaml', 'title: A rallying shout for everyone', 'title: A louder shout');
  expect(compiles()).toBe(2);
}, 120000);

test('a batch worker compiles rules once, however many scenarios of them it plays', async () => {
  useThreads();
  await open(DND, 'worg-vs-scout');
  seen.events.length = 0;
  await studio.runBatch({ from: 1, to: 1 });
  expect(compiles()).toBe(1);
  await edit('scenarios/worg-vs-scout.yaml', 'pos: [2, 6, 0]', 'pos: [3, 6, 0]');
  await studio.runBatch({ from: 1, to: 1 });
  expect(compiles()).toBe(1);
  await edit('modules/core.yaml', 'title: Core rules', 'title: Core rules amended');
  await studio.runBatch({ from: 1, to: 1 });
  expect(compiles()).toBe(4);
}, 120000);

test('rules are named by the kit, ruleset, modules, extensions, behavior sets and content, and by nothing else', async () => {
  const { input } = (await studioProject()).resolve('junkyard', '@yard')!;
  const hash = await rulesHash(input);
  for (const changed of [{ scenario: {} }, { maps: {} }, { bind: { rust: 'random' } }]) expect(await rulesHash({ ...input, ...changed })).toBe(hash);
  for (const changed of [{ kit: {} }, { ruleset: {} }, { modules: [{}] }, { extensions: [{}] }, { behaviors: [] }, { content: [{}] }]) {
    expect(await rulesHash({ ...input, ...changed })).not.toBe(hash);
  }
});

async function studioProject() {
  const { Project } = await import('../src/project/project.ts');
  return Project.open(exampleProject());
}

describe('the session client', () => {
  const small = [['junkyard', '@yard'], ['pathfinder-2e-slice', 'citadel'], ['holdem', '@four-handed']] as const;
  const runOf = async (ruleset: string, variant: string) => {
    const { input } = (await studioProject()).resolve(ruleset, variant)!;
    return { input, hash: await variantHash(input), rules: await rulesHash(input) };
  };

  test('sends a worker its input once per hash, and again when the worker has dropped it', async () => {
    useThreads();
    const client = new SessionClient();
    const [first, ...others] = await Promise.all(small.map(([ruleset, variant]) => runOf(ruleset, variant)));
    const played = await client.play(first, 1);
    await client.play(first, 1);
    const [thread] = threads;
    expect(thread.sent.map((message) => message.input !== undefined)).toEqual([true, false]);
    // Two more rulesets, and the worker no longer holds the first one's rules.
    for (const run of others) await client.play(run, 1);
    thread.sent.length = thread.answered.length = 0;
    expect((await client.play(first, 1)).record.logHash).toBe(played.record.logHash);
    expect(thread.sent.map((message) => message.input !== undefined)).toEqual([false, true]);
    expect(thread.answered.map((message) => message.type)).toEqual(['need-input', 'played']);
  });

  test('a play that a newer one has superseded is not sent again when the worker asks for its input', async () => {
    const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, sent: [] as { type: string; id: number; input?: unknown }[], postMessage(message: never) { this.sent.push(message); }, terminate() {} };
    const client = new SessionClient(worker as unknown as Worker);
    const run = await runOf(...small[0]);
    const old = client.play(run, 1);
    void client.play(run, 2);
    worker.onmessage!({ data: { id: 1, type: 'need-input' } });
    await expect(old).rejects.toThrow('cancelled');
    expect(worker.sent.filter((message) => message.type === 'play')).toHaveLength(2);
  });
});

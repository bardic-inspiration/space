// Analyze keeps every run in a folder of its own. Resume and delete act on
// the one run named, and leave its siblings and any legacy folder as they
// lie, byte for byte. The store and the real batch worker run here (`threads.ts`).

import { beforeAll, describe, expect, test, vi } from 'vitest';
import {
  deleteRefusal, legacyPath, listBatches, metricsHash, metricsPath, missingSeeds, newRunPath, readRecords, recordsText, resumeBlocks, runId, seedsOf, tally,
  writeBatch, type BatchDoc,
} from '../src/analyze/batches.ts';
import { runJob, type BatchRecord } from '../src/analyze/metrics.ts';
import { CORE_COMMIT } from '../src/core.ts';
import { compileInput, variantHash } from '../src/engine/input.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { studio } from '../src/ui/studio.ts';
import { exampleFiles } from './helpers.ts';
import { threads, useThreads } from './threads.ts';

const RULESET = 'checkers';
const BASE = '@standard';
const ROOT = `studio/batches/${RULESET}`;

/** A folder that can be told to refuse writes or removals. */
class Folder extends MemoryFiles {
  refuses: 'write' | 'remove' | null = null;
  override async write(path: string, text: string): Promise<void> {
    if (this.refuses === 'write') throw new Error('the disk is full');
    return super.write(path, text);
  }
  override async remove(path: string): Promise<void> {
    if (this.refuses === 'remove') throw new Error('the folder is locked');
    return super.remove(path);
  }
}

const settled = () => vi.waitFor(() => {
  const { state } = studio;
  expect(state.error).toBeNull();
  expect(state.loading).toBe(false);
  expect(state.running).toBe(false);
  expect(state.match?.hash).toBe(state.hash);
}, { timeout: 60000, interval: 20 });

async function open(files: Record<string, string> | Map<string, string>, variant = BASE): Promise<Folder> {
  const folder = new Folder(files instanceof Map ? Object.fromEntries(files) : files, 'project');
  await studio.open(folder, { ruleset: RULESET, variant });
  await settled();
  return folder;
}

/** Every seed the page has sent a batch worker, sorted. A job sent again with its input is one job; a seed asked twice is there twice. */
function dispatched(): string[] {
  const jobs = new Map<number, string>();
  for (const thread of threads) if (thread.script === 'batch') for (const message of thread.sent) if (message.type === 'job') jobs.set(message.id, String(message.seed));
  return [...jobs.values()].sort((x, y) => Number(x) - Number(y));
}
/** Marks now, and gives the seeds sent since, sorted. */
function playing(): () => string[] {
  const before = dispatched();
  return () => {
    const since = dispatched();
    for (const seed of before) since.splice(since.indexOf(seed), 1);
    return since;
  };
}

/** The files under a folder, as the project's folder holds them. */
const under = (folder: MemoryFiles, prefix: string): Record<string, string> => Object.fromEntries([...folder.files].filter(([path]) => path.startsWith(prefix)));
const runs = (): string[] => studio.state.batches.map((batch) => batch.path);
const names = (range: { from: number; to: number }): string[] => seedsOf(range);

/** Runs a range, and cancels once so many seeds are in. */
async function runAndCancel(range: { from: number; to: number }, after: number): Promise<string> {
  const running = studio.runBatch(range);
  if (after > 0) {
    await new Promise<void>((resolve) => {
      const stop = studio.subscribe(() => {
        if ((studio.state.progress?.done ?? 0) >= after) { stop(); resolve(); }
      });
    });
  }
  studio.cancelBatch();
  return (await running)!.path;
}

let base: Record<string, string>;
let hash: string;
let digest: string;
let played: BatchRecord[];
let doc: BatchDoc;

beforeAll(async () => {
  useThreads();
  base = exampleFiles();
  const project = await Project.open(new MemoryFiles(base));
  const resolved = project.resolve(RULESET, BASE)!;
  hash = await variantHash(resolved.input);
  digest = await metricsHash(null);
  const compiled = compileInput(resolved.input);
  played = seedsOf({ from: 1, to: 6 }).map((seed) => runJob(compiled, hash, seed, null));
  doc = { format: 1, variant: { id: BASE, hash }, ruleset: RULESET, core: CORE_COMMIT, seeds: { from: 1, to: 6 }, metrics: digest };
}, 120000);

/** The example project with runs laid in it by hand: a path to what the run says and holds. */
async function laid(found: Record<string, { doc?: Partial<BatchDoc>; records: BatchRecord[]; ran?: string }>, extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const files = new MemoryFiles({ ...base, ...extra });
  const project = await Project.open(files);
  for (const [path, run] of Object.entries(found)) writeBatch(project, { ...doc, ...run.doc }, run.records, run.ran, path);
  await project.saved();
  return Object.fromEntries(files.files);
}

describe('a run\'s folder', () => {
  test('is drawn again while anything lies under the name', async () => {
    const taken = `${ROOT}/${BASE}/run-aaaa`;
    const project = await Project.open(new MemoryFiles(await laid({ [taken]: { records: played } })));
    const drawn = ['aaaa', 'aaaa', 'bbbb'];
    expect(newRunPath(project, RULESET, BASE, () => drawn.shift()!)).toBe(`${ROOT}/${BASE}/run-bbbb`);
    expect(drawn).toEqual([]);
    expect(newRunPath(project, RULESET, BASE)).toMatch(new RegExp(`^${ROOT}/${BASE}/run-[0-9a-f]{8}-[0-9a-f-]{27}$`));
    expect(runId(`${ROOT}/${BASE}/run-0123abcd-0000-4000-8000-000000000000`)).toBe('0123abcd');
    expect(runId(legacyPath(RULESET, BASE, hash))).toBe(hash);
  });

  test('says what in records.jsonl does not fit the run, and keeps every line it can read', () => {
    const text = `${recordsText([played[0], played[2], played[0], { ...played[3], variant: 'another' }, { ...played[4], seed: '99' }])}{"seed": 5,\nnot json\n`;
    const read = readRecords(text, doc);
    expect(read.records.map((record) => record.seed)).toEqual(['1', '3', '4', '99']);
    expect(read.damage).toEqual(['2 lines of records.jsonl can\'t be read', 'seed 1 recorded more than once', 'seed 99 outside seeds 1 to 6', 'seed 4 played on another variant']);
    expect(readRecords(recordsText(played), doc)).toEqual({ records: played, damage: [] });
    expect(readRecords(undefined, doc)).toEqual({ records: [], damage: [] });
  });

  test('is the only kind of path a deletion takes', async () => {
    const run = `${ROOT}/${BASE}/run-aaaa`;
    const project = await Project.open(new MemoryFiles(await laid(
      { [run]: { records: played }, [`${ROOT}/${BASE}/run-outer/run-inner`]: { records: played }, [`${ROOT}/${BASE}/run-outer`]: { records: played } },
      { [`${ROOT}/${BASE}/run-torn/batch.yaml`]: 'format: 1\n', [`${ROOT}/${BASE}/run-torn/records.jsonl`]: '' },
    )));
    expect(deleteRefusal(project, run)).toBeNull();
    for (const path of ['studio', 'studio/batches', ROOT, `${ROOT}/${BASE}`, `${run}/batch.yaml`, `${run}/..`, `${run}/../run-aaaa`, `${ROOT}/${BASE}//run-aaaa`, `${ROOT}/${BASE}/run-none`, `${ROOT}/${BASE}/run-torn`,
      `studio/metrics/${RULESET}.yaml`, `studio/variants/${RULESET}/${BASE}/run-aaaa`, `rulesets/${RULESET}`, '']) {
      expect(deleteRefusal(project, path), path).toMatch(/not a run/);
    }
    // A folder that holds another run is an ancestor of it, whatever it says of itself.
    expect(deleteRefusal(project, `${ROOT}/${BASE}/run-outer`)).toMatch(/another run lies inside/);
  });
});

describe('runs of one variant', () => {
  test('the same range twice and another once stay three runs beside a legacy folder, and reopening and comparing two changes no byte', async () => {
    const legacy = legacyPath(RULESET, BASE, hash);
    const folder = await open(await laid({ [legacy]: { records: played } }));
    const before = under(folder, legacy);
    const first = (await studio.runBatch({ from: 1, to: 3 }))!;
    const second = (await studio.runBatch({ from: 1, to: 3 }))!;
    const third = (await studio.runBatch({ from: 2, to: 5 }))!;
    await studio.state.project!.saved();
    expect(new Set([legacy, first.path, second.path, third.path]).size).toBe(4);
    expect(runs().sort()).toEqual([legacy, first.path, second.path, third.path].sort());
    for (const run of [first, second, third]) expect(run.path).toMatch(new RegExp(`^${ROOT}/${BASE}/run-[0-9a-f-]{36}$`));
    // The same range of the same variant is the same evidence, held twice.
    expect(folder.files.get(`${second.path}/records.jsonl`)).toBe(folder.files.get(`${first.path}/records.jsonl`));
    expect(folder.files.get(`${first.path}/records.jsonl`)).toBe(recordsText(played.slice(0, 3)));
    expect(folder.files.get(`${third.path}/records.jsonl`)).toBe(recordsText(played.slice(1, 5)));
    // The clock is in batch.yaml alone, and no record or hash holds the run's name.
    expect(first.doc.ran).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(folder.files.get(`${first.path}/records.jsonl`)).not.toContain(runId(first.path));
    expect(under(folder, legacy)).toEqual(before);

    const kept = new Map(folder.files);
    const reopened = await open(kept);
    expect(runs().sort()).toEqual([legacy, first.path, second.path, third.path].sort());
    expect(studio.state.selectedBatches).toEqual([]);
    for (const [a, b] of [[first.path, second.path], [second.path, legacy], [third.path, first.path]]) {
      studio.toggleBatch(a);
      studio.toggleBatch(b);
      expect(studio.state.selectedBatches).toEqual([a, b]);
      const [left, right] = studio.state.selectedBatches.map((path) => studio.state.batches.find((batch) => batch.path === path)!);
      expect([tally(left).recorded, tally(right).recorded]).toEqual([a, b].map((path) => kept.get(`${path}/records.jsonl`)!.split('\n').filter(Boolean).length));
      studio.toggleBatch(a);
      studio.toggleBatch(b);
    }
    await studio.state.project!.saved();
    expect(reopened.written).toEqual([]);
    expect(reopened.files).toEqual(kept);
    // A legacy run that never noted its start has none.
    expect(studio.state.batches.find((batch) => batch.path === legacy)!.doc.ran).toBeUndefined();
  }, 120000);

  test('cancelled before and after progress, each keeps its range, and resuming one plays only its missing seeds into the run through', async () => {
    // More seeds than the pool has workers, so a cancel leaves some unplayed.
    const range = { from: 1, to: 24 };
    const empty = `${ROOT}/${BASE}/run-empty`;
    const folder = await open(await laid({ [empty]: { doc: { seeds: range }, records: [], ran: '2026-01-02T03:04:05.000Z' } }));
    const through = (await studio.runBatch(range))!;
    const whole = folder.files.get(`${through.path}/records.jsonl`)!;
    expect(whole.split('\n').filter(Boolean).map((line) => (JSON.parse(line) as BatchRecord).seed)).toEqual(names(range));
    const early = await runAndCancel(range, 0);
    const late = await runAndCancel(range, 2);
    await studio.state.project!.saved();
    const held = (path: string) => studio.state.batches.find((batch) => batch.path === path)!;
    // A cancel keeps what came in, and the range that was asked for.
    for (const path of [empty, early, late]) {
      expect(held(path).doc.seeds).toEqual(range);
      expect(tally(held(path)).partial).toBe(true);
    }
    expect(tally(held(empty))).toEqual({ requested: 24, recorded: 0, failures: 0, partial: true });
    // Cancelled before anything came in, a run is kept with nothing in it.
    expect(tally(held(early))).toEqual({ requested: 24, recorded: 0, failures: 0, partial: true });
    expect(folder.files.get(`${early}/records.jsonl`)).toBe('');
    expect(folder.files.get(`${empty}/records.jsonl`)).toBe('');
    expect(tally(held(late)).recorded).toBeGreaterThanOrEqual(2);
    expect(tally(held(through.path)).partial).toBe(false);

    const missing = missingSeeds(range, held(late).records);
    const before = new Map(folder.files);
    let since = playing();
    const resumed = (await studio.resumeBatch(late))!;
    await studio.state.project!.saved();
    expect(resumed.path).toBe(late);
    expect(since()).toEqual(missing);
    expect(folder.files.get(`${late}/records.jsonl`)).toBe(whole);
    // It is the same run: when it started is what it said before.
    expect(folder.files.get(`${late}/batch.yaml`)).toBe(before.get(`${late}/batch.yaml`));
    for (const [path, text] of before) if (!path.startsWith(`${late}/`)) expect(folder.files.get(path), path).toBe(text);
    expect(folder.files.size).toBe(before.size);

    // A run with nothing in it resumes into every seed, beside an identical sibling that stays as it is.
    since = playing();
    await studio.resumeBatch(empty);
    await studio.state.project!.saved();
    expect(since()).toEqual(names(range));
    expect(folder.files.get(`${empty}/records.jsonl`)).toBe(whole);
    expect(folder.files.get(`${empty}/batch.yaml`)).toContain('ran: 2026-01-02T03:04:05.000Z');
    expect(under(folder, through.path)).toEqual(Object.fromEntries([...before].filter(([path]) => path.startsWith(through.path))));
    expect(under(folder, early)).toEqual(Object.fromEntries([...before].filter(([path]) => path.startsWith(early))));
    // A run with every seed has nothing to resume.
    since = playing();
    await studio.resumeBatch(through.path);
    expect(since()).toEqual([]);
  }, 120000);
});

describe('a stale run', () => {
  const partial = `${ROOT}/mine/run-partial`;
  const failing = `${ROOT}/mine/run-failing`;
  const oldCore = `${ROOT}/mine/run-oldcore`;
  const torn = `${ROOT}/mine/run-torn`;
  const error = { ruleset: RULESET, version: '0.5.0', scenario: 'standard', seed: '3', variant: '', error: 'the rules threw at decision 12' };

  /** A project whose variant `mine` holds a partial run, one with a failed seed, one of another core and one with a torn file. */
  async function mine(): Promise<Folder> {
    const files = new MemoryFiles(base);
    const project = await Project.open(files);
    project.createVariant(RULESET, 'mine', project.variant(RULESET, BASE)!);
    const mineHash = await variantHash(project.resolve(RULESET, 'mine')!.input);
    const records = played.map((record) => ({ ...record, variant: mineHash }));
    const of = { ...doc, variant: { id: 'mine', hash: mineHash } };
    writeBatch(project, of, records.slice(0, 2), undefined, partial);
    writeBatch(project, of, [records[0], { ...error, variant: mineHash }, records[4]], undefined, failing);
    writeBatch(project, { ...of, core: 'an-older-core' }, records.slice(0, 2), undefined, oldCore);
    writeBatch(project, of, records.slice(0, 2), undefined, torn);
    project.write(`${torn}/records.jsonl`, `${recordsText(records.slice(0, 2))}{"seed":"3","ruleset":\n`);
    await project.saved();
    return open(files.files, 'mine');
  }
  const held = (path: string) => studio.state.batches.find((batch) => batch.path === path)!;

  /** Asks for a resume that must be refused: nothing is played, nothing is written, and the reason is shown. */
  async function refused(folder: Folder, path: string, why: RegExp): Promise<void> {
    const [files, since, written] = [new Map(folder.files), playing(), folder.written.length];
    studio.set({ error: null });
    expect(await studio.resumeBatch(path)).toBeNull();
    await studio.state.project!.saved();
    expect(studio.state.error).toMatch(why);
    expect(studio.state.error).toContain(runId(path));
    expect(since()).toEqual([]);
    expect(folder.written.length).toBe(written);
    expect(folder.files).toEqual(files);
  }

  test('a failed seed is a result: it stays in the run as a failure, is never played again, and says why', async () => {
    await mine();
    expect(tally(held(failing))).toEqual({ requested: 6, recorded: 3, failures: 1, partial: true });
    expect(missingSeeds(held(failing).doc.seeds, held(failing).records)).toEqual(['2', '4', '6']);
    const match = studio.state.match;
    await studio.openRecord(held(failing), held(failing).records[1]);
    expect(studio.state.error).toBe(`Seed 3 failed in run ${runId(failing)}: the rules threw at decision 12`);
    expect(studio.state.match).toBe(match);
    const since = playing();
    studio.set({ error: null });
    await studio.resumeBatch(failing);
    expect(since()).toEqual(['2', '4', '6']);
    expect(held(failing).records.find((record) => record.seed === '3')).toMatchObject({ error: 'the rules threw at decision 12' });
    expect(tally(held(failing))).toEqual({ requested: 6, recorded: 6, failures: 1, partial: false });
  }, 120000);

  test('of another core, or with a torn file, says so and is not resumed', async () => {
    const folder = await mine();
    expect(studio.staleOf(held(oldCore))).toEqual(['core']);
    expect(studio.resumeBlocksOf(held(oldCore))).toEqual(['another core']);
    await refused(folder, oldCore, /another core/);
    const match = studio.state.match;
    await studio.openRecord(held(oldCore), held(oldCore).records[0]);
    expect(studio.state.error).toMatch(/Seed 1 of run .* was not opened: it was played on another core/);
    expect(studio.state.match).toBe(match);
    // Two records still read, and the line that doesn't is counted.
    expect(held(torn).records.map((record) => record.seed)).toEqual(['1', '2']);
    expect(studio.resumeBlocksOf(held(torn))).toEqual(['1 line of records.jsonl can\'t be read']);
    await refused(folder, torn, /can't be read/);
  }, 120000);

  test('after the metrics change shows why, is not resumed, and a fresh run lands beside it', async () => {
    const folder = await mine();
    expect(studio.staleOf(held(partial))).toEqual([]);
    expect(studio.resumeBlocksOf(held(partial))).toEqual([]);
    const before = studio.state.metricsHash;
    studio.writeFile(metricsPath(RULESET), 'format: 1\nmetrics:\n  pieces: { value: "1 + 1" }\n');
    await vi.waitFor(() => expect(studio.state.metricsHash).not.toBe(before), { timeout: 60000 });
    await settled();
    expect(studio.staleOf(held(partial))).toEqual(['metrics']);
    expect(studio.resumeBlocksOf(held(partial))).toEqual(['the metrics changed']);
    await refused(folder, partial, /the metrics changed/);
    const kept = under(folder, partial);
    const fresh = (await studio.runBatch({ from: 1, to: 2 }))!;
    await studio.state.project!.saved();
    expect(fresh.path).not.toBe(partial);
    expect(studio.staleOf(held(fresh.path))).toEqual([]);
    expect(under(folder, partial)).toEqual(kept);
    for (const path of [failing, oldCore, torn]) expect(runs()).toContain(path);
  }, 120000);

  test('after its variant changes shows why, is not resumed, and none of its seeds opens as a match of what the variant is now', async () => {
    const folder = await mine();
    const was = studio.state.hash;
    const { text } = studio.document('scenarios/standard.yaml');
    studio.writeDocument('scenarios/standard.yaml', text!.replace('title: Standard game', 'title: Another game'));
    await vi.waitFor(() => expect(studio.state.hash).not.toBe(was), { timeout: 60000 });
    await settled();
    await studio.refreshHashes();
    expect(studio.staleOf(held(partial))).toEqual(['variant']);
    expect(studio.resumeBlocksOf(held(partial))).toEqual(['the variant changed']);
    await refused(folder, partial, /the variant changed/);
    const [match, mode] = [studio.state.match, studio.state.mode];
    await studio.openRecord(held(partial), held(partial).records[0]);
    expect(studio.state.error).toMatch(/was not opened: its variant has changed since it was played/);
    expect(studio.state.match).toBe(match);
    expect(studio.state.mode).toBe(mode);

    // With the variant gone the run still reads, and says that instead.
    studio.set({ error: null });
    await studio.select(RULESET, BASE);
    await settled();
    studio.state.project!.deleteVariant(RULESET, 'mine');
    await studio.refreshHashes();
    await studio.state.project!.saved();
    expect(held(partial).records).toHaveLength(2);
    expect(studio.resumeBlocksOf(held(partial))).toEqual(['its variant is gone']);
    await refused(folder, partial, /its variant is gone/);
    await studio.openRecord(held(partial), held(partial).records[0]);
    expect(studio.state.error).toMatch(/was not opened: its variant is gone/);
    expect(studio.state.variant).toBe(BASE);
  }, 120000);

  test('is told apart from a run that can resume, by what it is checked against', () => {
    const batch = { path: partial, doc, records: played.slice(0, 2), damage: [] };
    expect(resumeBlocks(batch, { exists: true, hash, metrics: digest })).toEqual([]);
    expect(resumeBlocks(batch, { exists: true, hash: 'another', metrics: 'others' })).toEqual(['the variant changed', 'the metrics changed']);
    expect(resumeBlocks({ ...batch, damage: ['seed 2 recorded more than once'] }, { exists: false, metrics: digest })).toEqual(['its variant is gone', 'seed 2 recorded more than once']);
  });
});

describe('deleting a run', () => {
  const [a, b] = [`${ROOT}/${BASE}/run-aaaa`, `${ROOT}/${BASE}/run-bbbb`];
  const mixed = () => laid({ [legacyPath(RULESET, BASE, hash)]: { records: played }, [a]: { records: played.slice(0, 3) }, [b]: { records: played.slice(0, 3) } });

  test('asks by name, changes nothing when declined, and when confirmed takes only that run, its selection and its heatmap, for good', async () => {
    const legacy = legacyPath(RULESET, BASE, hash);
    const folder = await open(await mixed());
    const before = new Map(folder.files);
    studio.toggleBatch(a);
    studio.toggleBatch(legacy);
    studio.set({ heat: { metric: 'occupancy' } });
    const asked: string[] = [];
    expect(await studio.deleteBatch(a, (message) => (asked.push(message), false))).toBe(false);
    await studio.state.project!.saved();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(a);
    expect(asked[0]).toContain(`run ${runId(a)}`);
    expect(folder.written).toEqual([]);
    expect(folder.files).toEqual(before);
    expect(runs()).toContain(a);
    expect(studio.state.selectedBatches).toEqual([a, legacy]);
    expect(studio.state.heat).toEqual({ metric: 'occupancy' });

    expect(await studio.deleteBatch(a, () => true)).toBe(true);
    expect(folder.written).toEqual([a]);
    expect(runs().sort()).toEqual([legacy, b].sort());
    // Its selection goes, and the heatmap of the run still selected stays.
    expect(studio.state.selectedBatches).toEqual([legacy]);
    expect(studio.state.heat).toEqual({ metric: 'occupancy' });
    expect(studio.state.error).toBeNull();
    const after = new Map([...before].filter(([path]) => !path.startsWith(`${a}/`)));
    expect(after.size).toBe(before.size - 2);
    expect(folder.files).toEqual(after);

    const reopened = await open(folder.files);
    expect(runs().sort()).toEqual([legacy, b].sort());
    expect(reopened.files).toEqual(after);
  }, 120000);

  test('takes a legacy folder and leaves the runs beside it, and the last selection takes the heatmap with it', async () => {
    const legacy = legacyPath(RULESET, BASE, hash);
    const folder = await open(await mixed());
    const before = new Map(folder.files);
    studio.toggleBatch(legacy);
    studio.set({ heat: { metric: 'occupancy' } });
    expect(await studio.deleteBatch(legacy, () => true)).toBe(true);
    expect(runs().sort()).toEqual([a, b]);
    expect(studio.state.selectedBatches).toEqual([]);
    expect(studio.state.heat).toBeNull();
    expect(folder.files).toEqual(new Map([...before].filter(([path]) => !path.startsWith(`${legacy}/`))));
    expect((await open(folder.files)).files.has(`${legacy}/batch.yaml`)).toBe(false);
  }, 120000);

  test('that the folder refuses is shown, and the run is still held, selected and listed', async () => {
    const folder = await open(await mixed());
    const before = new Map(folder.files);
    studio.toggleBatch(a);
    studio.set({ heat: { metric: 'occupancy' } });
    const revision = studio.state.project!.revision;
    folder.refuses = 'remove';
    expect(await studio.deleteBatch(a, () => true)).toBe(false);
    expect(studio.state.error).toBe(`Run ${runId(a)} was not deleted, and is still in the folder: the folder is locked`);
    expect(runs()).toContain(a);
    expect(studio.state.selectedBatches).toEqual([a]);
    expect(studio.state.heat).toEqual({ metric: 'occupancy' });
    expect(studio.state.project!.text(`${a}/records.jsonl`)).toBe(before.get(`${a}/records.jsonl`));
    expect(studio.state.project!.revision).toBe(revision);
    expect(folder.files).toEqual(before);
    // Once the folder lets go, the same deletion goes through.
    folder.refuses = null;
    expect(await studio.deleteBatch(a, () => true)).toBe(true);
    expect(folder.files.has(`${a}/batch.yaml`)).toBe(false);
  }, 120000);

  test('of a path that is not one run\'s own folder is refused before anyone is asked', async () => {
    const folder = await open(await mixed());
    const before = new Map(folder.files);
    for (const path of [`${ROOT}/${BASE}`, ROOT, 'studio', `${a}/..`, `${a}/batch.yaml`, `${ROOT}/${BASE}/run-none`, `studio/metrics/${RULESET}.yaml`, `rulesets/${RULESET}`]) {
      const confirm = vi.fn(() => true);
      expect(await studio.deleteBatch(path, confirm), path).toBe(false);
      expect(confirm).not.toHaveBeenCalled();
      expect(studio.state.error).toMatch(/was not deleted: it is not a run/);
    }
    await studio.state.project!.saved();
    expect(folder.written).toEqual([]);
    expect(folder.files).toEqual(before);
  }, 120000);

  test('is refused while that run is playing, and a sibling can go meanwhile', async () => {
    const folder = await open(await mixed());
    const confirm = vi.fn(() => true);
    // Asked the moment the run starts to play.
    const asked = new Promise<[boolean, boolean]>((resolve) => {
      const stop = studio.subscribe(() => {
        if (studio.state.progress?.path !== a) return;
        stop();
        resolve(Promise.all([studio.deleteBatch(a, confirm), studio.deleteBatch(b, () => true)]));
      });
    });
    const resuming = studio.resumeBatch(a);
    expect(await asked).toEqual([false, true]);
    expect(confirm).not.toHaveBeenCalled();
    await resuming;
    await studio.state.project!.saved();
    expect(folder.files.get(`${a}/records.jsonl`)).toBe(recordsText(played));
    expect(folder.files.has(`${b}/batch.yaml`)).toBe(false);
  }, 120000);
});

test('a run the folder refuses to take is not called saved', async () => {
  const folder = await open(base);
  folder.refuses = 'write';
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const run = (await studio.runBatch({ from: 1, to: 2 }))!;
  error.mockRestore();
  expect(studio.state.error).toBe(`Run ${runId(run.path)} was not saved to the folder, and lasts only for this page: the disk is full`);
  expect(folder.files.has(`${run.path}/batch.yaml`)).toBe(false);
  expect(listBatches(studio.state.project!, RULESET).map((batch) => batch.path)).toEqual([run.path]);
}, 120000);

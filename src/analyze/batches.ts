// Batches on disk (spec 10.1): each run in a folder of its own. `batch.yaml`
// says what was run, and `records.jsonl` holds one line per seed, in seed
// order. A record holds no clock and no machine, so the same range run again
// on the same core gives the same records (S12), in another folder.

import { parse, stringify } from '../yaml.ts';
import { CORE_COMMIT } from '../core.ts';
import { failed, type BatchRecord, type MetricsDoc } from '../engine/index.ts';
import { canonical, digest } from '../engine/input.ts';
import type { Project } from '../project/project.ts';
import { STUDIO_FORMAT } from '../project/schemas.ts';

const ROOT = 'studio/batches';

export interface BatchDoc {
  format: number;
  variant: { id: string; hash: string };
  ruleset: string;
  core: string;
  seeds: { from: number; to: number };
  /** A hash of the metric definitions the records were measured with. */
  metrics: string;
  ran?: string;
}

export interface Batch {
  /** Its folder, which is what names the run: `studio/batches/<ruleset>/<variant>/run-<uuid>`, or a legacy `<hash>`. */
  path: string;
  doc: BatchDoc;
  /** The records that can be read, one for each seed. */
  records: BatchRecord[];
  /** What is wrong with `records.jsonl`, in words. A run with any of it is read and never resumed. */
  damage: string[];
}

/** The folder a variant's one batch had before each run had its own. Such folders are still read. */
export const legacyPath = (ruleset: string, variant: string, hash: string): string => `${ROOT}/${ruleset}/${variant}/${hash}`;

/**
 * A folder for a new run, beside the variant's others. The name is drawn
 * again while anything is held under it, so a new run never lands on an old one.
 */
export function newRunPath(project: Project, ruleset: string, variant: string, uuid: () => string = () => crypto.randomUUID()): string {
  for (;;) {
    const path = `${ROOT}/${ruleset}/${variant}/run-${uuid()}`;
    if (!project.has(path) && project.under(path).length === 0) return path;
  }
}

/** A run's name, short enough for a list: the start of its UUID, or a legacy folder's hash. */
export function runId(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.startsWith('run-') ? name.slice(4, 12) : name;
}
export const metricsPath = (ruleset: string): string => `studio/metrics/${ruleset}.yaml`;
export const seedsOf = (range: { from: number; to: number }): string[] =>
  Array.from({ length: Math.max(0, range.to - range.from + 1) }, (_, index) => String(range.from + index));

/** A hash of the metric definitions, so a batch knows when they changed under it. */
export const metricsHash = (doc: MetricsDoc | null): Promise<string> => digest(canonical(doc?.metrics ?? {}));

export const recordsText = (records: BatchRecord[]): string => records.map((record) => `${JSON.stringify(record)}\n`).join('');

const listed = (seeds: string[]): string => `seed${seeds.length === 1 ? '' : 's'} ${seeds.slice(0, 5).join(', ')}${seeds.length > 5 ? ` and ${seeds.length - 5} more` : ''}`;

/**
 * Reads a run's `records.jsonl` against its `batch.yaml`. Every line that
 * parses is kept, the first for each seed, and what doesn't fit the run is
 * said: a line that can't be read, a seed recorded twice or outside the
 * range, or a record played on another variant.
 */
export function readRecords(text: string | undefined, doc: BatchDoc): { records: BatchRecord[]; damage: string[] } {
  const records: BatchRecord[] = [];
  const range = new Set(seedsOf(doc.seeds));
  const seen = new Set<string>();
  let unread = 0;
  const twice: string[] = [];
  const outside: string[] = [];
  const other: string[] = [];
  for (const line of (text ?? '').split('\n').filter(Boolean)) {
    let record: BatchRecord | undefined;
    try {
      const parsed = JSON.parse(line) as BatchRecord | null;
      if (parsed && typeof parsed === 'object' && typeof parsed.seed === 'string') record = parsed;
    } catch {
      // Counted below.
    }
    if (!record) unread += 1;
    else if (seen.has(record.seed)) twice.push(record.seed);
    else {
      seen.add(record.seed);
      records.push(record);
      if (!range.has(record.seed)) outside.push(record.seed);
      else if (record.variant !== doc.variant.hash) other.push(record.seed);
    }
  }
  const damage: string[] = [];
  if (unread > 0) damage.push(`${unread} line${unread === 1 ? '' : 's'} of records.jsonl can't be read`);
  if (twice.length > 0) damage.push(`${listed([...new Set(twice)])} recorded more than once`);
  if (outside.length > 0) damage.push(`${listed(outside)} outside seeds ${doc.seeds.from} to ${doc.seeds.to}`);
  if (other.length > 0) damage.push(`${listed(other)} played on another variant`);
  return { records, damage };
}

/** Every batch of a ruleset in the project. */
export function listBatches(project: Project, ruleset: string): Batch[] {
  return project.under(`${ROOT}/${ruleset}`).filter((path) => path.endsWith('/batch.yaml')).flatMap((file) => {
    const { doc } = project.studioDoc<BatchDoc>('batch', file);
    const path = file.slice(0, -'/batch.yaml'.length);
    return doc ? [{ path, doc, ...readRecords(project.text(`${path}/records.jsonl`), doc) }] : [];
  });
}

/**
 * Writes a run into its folder: what was run, and the records in, in seed
 * order. `ran` is when it started. Without a path it is the variant's legacy
 * folder; a run of the studio's names its own.
 */
export function writeBatch(project: Project, doc: BatchDoc, records: BatchRecord[], ran?: string, path: string = legacyPath(doc.ruleset, doc.variant.id, doc.variant.hash)): Batch {
  const order = new Map(seedsOf(doc.seeds).map((seed, index) => [seed, index]));
  const sorted = [...records].filter((record) => order.has(record.seed)).sort((a, b) => order.get(a.seed)! - order.get(b.seed)!);
  const held = { ...doc, format: STUDIO_FORMAT, core: doc.core || CORE_COMMIT, ...(ran ? { ran } : {}) };
  project.write(`${path}/batch.yaml`, stringify(held));
  project.write(`${path}/records.jsonl`, recordsText(sorted));
  return { path, doc: held, records: sorted, damage: [] };
}

/** How much of its range a run holds. A failed seed is a result: it is recorded, and counted apart. */
export function tally(batch: Batch): { requested: number; recorded: number; failures: number; partial: boolean } {
  const range = new Set(seedsOf(batch.doc.seeds));
  const held = batch.records.filter((record) => range.has(record.seed));
  return { requested: range.size, recorded: held.length, failures: held.filter(failed).length, partial: held.length < range.size };
}

/** The seeds of a range that a batch has no record for yet: what a resumed batch still plays. */
export function missingSeeds(range: { from: number; to: number }, records: BatchRecord[]): string[] {
  const have = new Set(records.map((record) => record.seed));
  return seedsOf(range).filter((seed) => !have.has(seed));
}

export type Stale = 'variant' | 'core' | 'metrics';

/**
 * Why a batch is stale: its variant no longer resolves to its hash, the core
 * commit differs, or the metric definitions changed. Stale batches stay
 * readable and are marked; a fresh run lands beside them.
 */
export function staleness(batch: Batch, now: { hash?: string; metrics: string }): Stale[] {
  const why: Stale[] = [];
  if (now.hash !== batch.doc.variant.hash) why.push('variant');
  if (batch.doc.core !== CORE_COMMIT) why.push('core');
  if (now.metrics !== batch.doc.metrics) why.push('metrics');
  return why;
}

export const STALE: Record<Stale, string> = { variant: 'the variant changed', core: 'another core', metrics: 'the metrics changed' };

/**
 * Why a run can't be resumed, in words; none when it can. A run is resumed
 * only into what it was played on: its variant as it resolves now, this
 * core, these metrics, and records that fit its range.
 */
export function resumeBlocks(batch: Batch, now: { exists: boolean; hash?: string; metrics: string }): string[] {
  const stale = staleness(batch, now);
  return [
    ...(now.exists ? [] : ['its variant is gone']),
    ...stale.filter((why) => now.exists || why !== 'variant').map((why) => STALE[why]),
    ...batch.damage,
  ];
}

/**
 * Why a path can't be deleted as a run; null when it can. A run's folder is
 * `studio/batches/<ruleset>/<variant>/<name>`, holds a `batch.yaml` that
 * reads, and has no other run beneath it.
 */
export function deleteRefusal(project: Project, path: string): string | null {
  const parts = path.split('/');
  const named = parts.length === 5 && `${parts[0]}/${parts[1]}` === ROOT && parts.every((part) => part !== '' && part !== '.' && part !== '..');
  if (!named || !listBatches(project, parts[2]).some((batch) => batch.path === path)) return 'it is not a run\u2019s folder';
  if (project.under(path).some((file) => file.endsWith('/batch.yaml') && file !== `${path}/batch.yaml`)) return 'another run lies inside it';
  return null;
}

/** A numeric column of a batch: a metric, or a field of core's record. */
export interface Column {
  key: string;
  label: string;
  read(record: BatchRecord): number | boolean | string | null;
}

export function columnsOf(batches: Batch[]): Column[] {
  const fields: Column[] = [
    { key: 'decisions', label: 'decisions', read: (record) => (failed(record) ? null : record.decisions) },
    { key: 'events', label: 'events', read: (record) => (failed(record) ? null : record.events) },
    { key: 'forced', label: 'forced', read: (record) => (failed(record) ? null : record.forced) },
    { key: 'options.mean', label: 'options (mean)', read: (record) => (failed(record) ? null : record.options.mean) },
    { key: 'options.max', label: 'options (max)', read: (record) => (failed(record) ? null : record.options.max) },
  ];
  const names = new Set<string>();
  for (const batch of batches) for (const record of batch.records) if (!failed(record)) for (const name of Object.keys(record.metrics)) names.add(name);
  return [...fields, ...[...names].map((name): Column => ({ key: `metric.${name}`, label: name, read: (record) => (failed(record) ? null : record.metrics[name] ?? null) }))];
}

/** The numbers a column holds across records, with booleans as 0 and 1. */
export const numbersOf = (column: Column, records: BatchRecord[]): number[] =>
  records.flatMap((record) => {
    const value = column.read(record);
    return typeof value === 'number' ? [value] : typeof value === 'boolean' ? [Number(value)] : [];
  });

export { parse as parseYaml };

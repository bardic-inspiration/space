// From a resolved variant to a compiled run. A `RunInput` is plain data, so
// it crosses `postMessage`; a registry and a match do not, so the page, the
// session worker and every batch worker each compile the same input, in two
// steps: the rules, which scenarios share, and then the scenario.
//
// The documents of an input are never changed in place: an edit gives a new
// one. A document's hash is kept with it.

import {
  CORE_COMMIT, RandomSeat, UtilitySeat, bindSeats, compile, compileBehaviors, loadContent, loadScenario,
  type Behaviors, type ContentLibrary, type ExportDoc, type Registry, type Scenario, type Seat,
} from '../core.ts';
import type { Issue } from './protocol.ts';

/** What core takes to play a variant (spec 4.2). Appearance is never part of it (S20). */
export interface RunInput {
  kit: unknown;
  ruleset: unknown;
  /** The modules the ruleset lists, in its order. */
  modules: unknown[];
  extensions: unknown[];
  /** Behavior sets, in merge order. */
  behaviors: unknown[];
  /** Content documents: what a scenario's entities may be placed from. */
  content: unknown[];
  /** With the variant's map and limits applied. */
  scenario: unknown;
  /** Every map document of the ruleset, by id. */
  maps: Record<string, unknown>;
  /** Seat to behavior name, or `random`. */
  bind: Record<string, string>;
  /**
   * What fills each of the scenario's slots, by slot name: the whole of what
   * core's `exportEntities` gave, its build steps included. Core replays
   * those steps and refuses an export they do not give.
   */
  entrants?: Record<string, ExportDoc>;
}

export interface Compiled {
  registry: Registry;
  behaviors: Behaviors;
  scenario: Scenario;
  /** A driver for every seat, under the input's bindings with `over` laid on top. */
  seats(over?: Record<string, string>): Record<string, Seat>;
}

/** What the first step gives: everything that a scenario is loaded against. */
export interface Rules {
  registry: Registry;
  behaviors: Behaviors;
  content: ContentLibrary;
}

/** The kit, ruleset, modules, extensions, behavior sets and content, compiled. Throws core's `CompileError`. */
export function compileRules(input: RunInput): Rules {
  const registry = compile({ kit: input.kit, base: input.ruleset, modules: input.modules, extensions: input.extensions });
  const behaviors = compileBehaviors(registry, input.behaviors);
  const content = loadContent(registry, input.content);
  return { registry, behaviors, content };
}

/** The second step: the scenario on its map, and who drives each seat. Throws core's `CompileError`. */
export function loadInput({ registry, behaviors, content }: Rules, input: RunInput): Compiled {
  const scenario = loadScenario(registry, input.scenario, { maps: input.maps, content, entrants: input.entrants });
  const seats = (over: Record<string, string> = {}) => {
    const bind = { ...input.bind, ...over };
    return bindSeats(scenario, behaviors, Object.fromEntries(
      Object.entries(bind).map(([seat, name]): [string, string | Seat] => [seat, name === 'random' ? new RandomSeat() : name]),
    ));
  };
  seats();
  return { registry, behaviors, scenario, seats };
}

/** Both steps at once, keeping nothing. The same calls as in every thread. */
export const compileInput = (input: RunInput): Compiled => loadInput(compileRules(input), input);

/** JSON with every object's keys sorted, so equal data gives equal text. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item === undefined ? null : item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * JSON with every map's keys in the order they stand in. Core reads many maps
 * of the documents it compiles rules from in that order: a ruleset's globals,
 * the params of a function, the fields an effect sets, the entries of
 * content. So those documents are named by this text, and two that differ
 * only in the order of a map are two documents (`tests/map-order.ts`).
 */
export const written = (value: unknown): string => JSON.stringify(value ?? null);

/** The first 16 hex digits of SHA-256 over a text. */
export async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A hash of each document, worked out once for as long as the document stands. */
function hashes(text: (doc: unknown) => string): (doc: unknown) => Promise<string> {
  const held = new WeakMap<object, Promise<string>>();
  return (doc) => {
    if (!doc || typeof doc !== 'object') return digest(text(doc));
    let hash = held.get(doc);
    if (!hash) held.set(doc, hash = digest(text(doc)));
    return hash;
  };
}

/** For a document the rules are compiled from: its keys as written. */
const orderedHash = hashes(written);
/** For a scenario, a map document and an export, where no order of keys changes a match: its keys sorted. */
const sortedHash = hashes((doc) => canonical(doc ?? null));

const each = (docs: unknown[]) => Promise.all(docs.map(orderedHash));

const LISTS = ['modules', 'extensions', 'behaviors', 'content'] as const;
const DOCUMENTS = ['kit', 'ruleset', 'scenario'] as const;
const isMap = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Core refused the input: every reason, by path, with core's code for each. */
export class InputErrors extends Error {
  readonly issues: Issue[];
  constructor(issues: Issue[]) {
    super(issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
    this.issues = issues;
  }
}

/**
 * Throws `InputErrors` for an input with a part missing: a document that is
 * not there, a list that is no list, or maps or bindings that are no map.
 * What is in each part is core's to refuse.
 */
function whole(input: RunInput): void {
  const given = (input ?? {}) as unknown as Record<string, unknown>;
  const issues: Issue[] = [
    ...DOCUMENTS.filter((part) => given[part] === undefined).map((part) => ({ path: part, message: `the input has no ${part}` })),
    ...LISTS.filter((part) => !Array.isArray(given[part])).map((part) => ({ path: part, message: `the input's ${part} are not a list` })),
    ...(['maps', 'bind'] as const).filter((part) => !isMap(given[part])).map((part) => ({ path: part, message: `the input's ${part} are not a map` })),
    ...(given.entrants === undefined || isMap(given.entrants) ? [] : [{ path: 'entrants', message: "the input's entrants are not a map" }]),
  ];
  if (issues.length > 0) throw new InputErrors(issues);
}

/** The hashes of the documents the rules are compiled from. */
async function ruleHashes(input: RunInput) {
  const [kit, ruleset, modules, extensions, behaviors, content] = await Promise.all([
    orderedHash(input.kit), orderedHash(input.ruleset), each(input.modules), each(input.extensions), each(input.behaviors), each(input.content),
  ]);
  return { kit, ruleset, modules, extensions, behaviors, content };
}

/** A name for what `compileRules` reads of an input: two scenarios of one ruleset share it. Rejects with `InputErrors` when a part is missing. */
export async function rulesHash(input: RunInput): Promise<string> {
  whole(input);
  return digest(canonical(await ruleHashes(input)));
}

/**
 * The hash of each export, by the slot it is given for, under every name
 * given: core refuses a name the scenario has no slot for, and an input it
 * refuses is not the variant without that name. Undefined when none is given,
 * so an input with no entrants and one with an empty set are one variant.
 */
async function entrantHashes(input: RunInput): Promise<Record<string, string> | undefined> {
  const given = Object.entries(input.entrants ?? {});
  if (given.length === 0) return undefined;
  return Object.fromEntries(await Promise.all(given.map(async ([slot, doc]) => [slot, await sortedHash(doc)] as const)));
}

/**
 * The variant hash (S8): a name for everything that decides how a match
 * plays, the core commit included. It names a batch, and a record carries it.
 * It is taken over the hashes of the documents, the bindings, and the
 * entrants by slot. Rejects with `InputErrors` when a part is missing.
 */
export async function variantHash(input: RunInput, core: string = CORE_COMMIT): Promise<string> {
  whole(input);
  const [rules, scenario, maps, entrants] = await Promise.all([
    ruleHashes(input),
    sortedHash(input.scenario),
    Promise.all(Object.entries(input.maps).map(async ([id, doc]) => [id, await sortedHash(doc)] as const)),
    entrantHashes(input),
  ]);
  return digest(canonical({ core, input: { ...rules, scenario, maps: Object.fromEntries(maps), bind: input.bind, entrants } }));
}

/** What the clients are asked to play: an input, the name of its rules and the name of the whole. */
export interface Run {
  /** The variant hash. */
  hash: string;
  /** The hash of the documents its rules are compiled from. */
  rules: string;
  input: RunInput;
}

/**
 * The run every client shares. Both names are worked out here, from the
 * input alone, and it rejects with `InputErrors` for an input with a part
 * missing. The input is kept as given, so the host leaves it unchanged
 * while the run stands, and makes a new run of an edited one.
 */
export async function makeRun(input: RunInput): Promise<Run> {
  whole(input);
  const [hash, rules] = await Promise.all([variantHash(input), rulesHash(input)]);
  return Object.freeze({ input, rules, hash });
}

/** What drives a seat, for display: a behavior's name, or `random`. */
export const driverOf = (seat: Seat | undefined): string => (seat instanceof UtilitySeat ? seat.behavior.name : seat?.name ?? 'random');

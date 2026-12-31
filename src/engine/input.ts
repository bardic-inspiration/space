// From a resolved variant to a compiled run. A `RunInput` is plain data, so
// it crosses `postMessage`; a registry and a match do not, so the page, the
// session worker and every batch worker each compile the same input, in two
// steps: the rules, which scenarios share, and then the scenario.
//
// The documents of an input are never changed in place: an edit gives a new
// one. A document's hash is kept with it.

import {
  CORE_COMMIT, RandomSeat, UtilitySeat, bindSeats, compile, compileBehaviors, loadContent, loadScenario,
  type Behaviors, type ContentLibrary, type Registry, type Scenario, type Seat,
} from '../core.ts';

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
  const scenario = loadScenario(registry, input.scenario, { maps: input.maps, content });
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

/** The first 16 hex digits of SHA-256 over a text. */
export async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const documents = new WeakMap<object, Promise<string>>();

/** A document's hash, worked out once for as long as the document stands. */
function documentHash(doc: unknown): Promise<string> {
  if (!doc || typeof doc !== 'object') return digest(canonical(doc ?? null));
  let held = documents.get(doc);
  if (!held) documents.set(doc, held = digest(canonical(doc)));
  return held;
}

const each = (docs: unknown[]) => Promise.all(docs.map(documentHash));

/**
 * What names a content document: its hash, and beside it the ids of its
 * entries in the order written. Core loads shared entries in that order, and
 * the hash alone, taken with every key sorted, is blind to it. A document
 * with no map of entries is named by its hash, and core says what is wrong.
 */
async function contentKey(doc: unknown): Promise<string | { hash: string; entries: string[] }> {
  const hash = await documentHash(doc);
  const entries = doc && typeof doc === 'object' ? (doc as { entries?: unknown }).entries : undefined;
  return entries && typeof entries === 'object' && !Array.isArray(entries) ? { hash, entries: Object.keys(entries) } : hash;
}

/** The hashes of the documents the rules are compiled from. */
async function ruleHashes(input: RunInput) {
  const [kit, ruleset, modules, extensions, behaviors, content] = await Promise.all([
    documentHash(input.kit), documentHash(input.ruleset), each(input.modules), each(input.extensions), each(input.behaviors), Promise.all(input.content.map(contentKey)),
  ]);
  return { kit, ruleset, modules, extensions, behaviors, content };
}

/** A name for what `compileRules` reads of an input: two scenarios of one ruleset share it. */
export const rulesHash = async (input: RunInput): Promise<string> => digest(canonical(await ruleHashes(input)));

/**
 * The variant hash (S8): a name for everything that decides how a match
 * plays, the core commit included. It names a batch, and a record carries it.
 * It is taken over the hashes of the documents, and the bindings.
 */
export async function variantHash(input: RunInput, core: string = CORE_COMMIT): Promise<string> {
  const [rules, scenario, maps] = await Promise.all([
    ruleHashes(input),
    documentHash(input.scenario),
    Promise.all(Object.entries(input.maps).map(async ([id, doc]) => [id, await documentHash(doc)] as const)),
  ]);
  return digest(canonical({ core, input: { ...rules, scenario, maps: Object.fromEntries(maps), bind: input.bind } }));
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
 * input alone. The input is kept as given, so the host leaves it unchanged
 * while the run stands, and makes a new run of an edited one.
 */
export async function makeRun(input: RunInput): Promise<Run> {
  const [hash, rules] = await Promise.all([variantHash(input), rulesHash(input)]);
  return Object.freeze({ input, rules, hash });
}

/** What drives a seat, for display: a behavior's name, or `random`. */
export const driverOf = (seat: Seat | undefined): string => (seat instanceof UtilitySeat ? seat.behavior.name : seat?.name ?? 'random');

// Which maps core reads in order, found by trying each (`docs/inspecting.md`,
// "Compiled once"). Each map of each document of an input is turned the other
// way round, one at a time. Where core then plays seed 1 differently, or
// refuses the input, the run must have another name: a map that core reads in
// order and the name is blind to lets two inputs share a compiled registry.
// `tests/map-order.test.ts` asks this of every recorded scenario at each push,
// over the first decisions of a match, and `npm run parity` over the whole.

import { CompileError } from '../src/core.ts';
import { failed, runJob } from '../src/analyze/metrics.ts';
import { compileRules, loadInput, makeRun, type RunInput, type Rules } from '../src/engine/input.ts';

type Doc = Record<string, unknown>;
type Path = (string | number)[];

const isMap = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !Array.isArray(value);
const turned = (map: Doc): Doc => Object.fromEntries(Object.entries(map).reverse());

/** The path of every map under a value whose keys can stand in another order. */
function mapsUnder(value: unknown, at: Path = []): Path[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => mapsUnder(item, [...at, index]));
  if (!isMap(value)) return [];
  const keys = Object.keys(value);
  const here = String(Object.keys(turned(value))) === String(keys) ? [] : [at];
  return [...here, ...keys.flatMap((key) => mapsUnder(value[key], [...at, key]))];
}

/** A copy of a value with the map at a path turned round, and everything off the path shared. */
function turnedAt(value: unknown, path: Path): unknown {
  if (path.length === 0) return turned(value as Doc);
  const [head, ...rest] = path;
  if (Array.isArray(value)) return value.map((item, index) => (index === head ? turnedAt(item, rest) : item));
  return Object.fromEntries(Object.entries(value as Doc).map(([key, item]) => [key, key === head ? turnedAt(item, rest) : item]));
}

const RULE_PARTS = ['kit', 'ruleset', 'modules', 'extensions', 'behaviors', 'content'] as const;

/** What core makes of an input at seed 1: the log's hash, or why it has none. */
function playedOf(input: RunInput, base?: { input: RunInput; rules: Rules }): string {
  try {
    const shared = base && RULE_PARTS.every((part) => input[part] === base.input[part]);
    const compiled = loadInput(shared ? base.rules : compileRules(input), input);
    const record = runJob(compiled, '', '1', null);
    return failed(record) ? `threw: ${record.error}` : record.logHash;
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return `refused: ${error.issues.map((issue) => `${issue.code} ${issue.path}`).join('; ')}`;
  }
}

export interface Asked {
  /** Play no further than this many decisions. Without it, a match is played to its end. */
  decisions?: number;
  /** Which of the maps to try, by their index: a share of them, for a run split over cores. */
  pick?: (index: number) => boolean;
  /** The documents tried before. Scenarios of one ruleset share its documents, and each is tried once. */
  tried?: WeakSet<object>;
}

/**
 * Every map of an input that core reads in order though the run's name is
 * blind to it: turned round, it plays otherwise under the same variant hash.
 * `tried` counts the maps whose turning kept the name, which is how many
 * times core was asked.
 */
export async function unnamedOrders(given: RunInput, { decisions, pick = () => true, tried: before }: Asked = {}): Promise<{ found: string[]; maps: number; tried: number }> {
  const scenario = given.scenario as Doc;
  const input: RunInput = decisions === undefined ? given : { ...given, scenario: { ...scenario, limits: { ...(scenario.limits as Doc), maxDecisions: decisions } } };
  const base = { input, rules: compileRules(input) };
  const [run, played] = [await makeRun(input), playedOf(input, base)];
  const found: string[] = [];
  // A rule document stands at `kit`, `ruleset` or `<list>.<index>`. One tried under another scenario is left out.
  const documentOf = ([part, at]: Path): unknown => (part === 'kit' || part === 'ruleset' ? input[part] : RULE_PARTS.includes(part as 'kit') && at !== undefined ? (input[part as 'modules'] as unknown[])[at as number] : undefined);
  const paths = mapsUnder(input).filter((path) => !isMap(documentOf(path)) || !before?.has(documentOf(path) as object)).filter((_path, index) => pick(index));
  for (const part of RULE_PARTS) for (const doc of [input[part]].flat()) if (isMap(doc)) before?.add(doc);
  let tried = 0;
  for (const path of paths) {
    const other = turnedAt(input, path) as RunInput;
    if ((await makeRun(other)).hash !== run.hash) continue;
    tried += 1;
    const now = playedOf(other, base);
    if (now !== played) found.push(`${path.join('.')}: ${played} became ${now}`);
  }
  return { found, maps: paths.length, tried };
}

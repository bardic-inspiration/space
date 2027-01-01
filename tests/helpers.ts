// Node-side loading for the tests: core's checkout, as it sits in node_modules.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { MatchRecord } from '../src/core.ts';
import { compileInput, type Compiled } from '../src/engine/input.ts';
import { MemoryFiles } from '../src/project/files.ts';
import type { Project } from '../src/project/project.ts';

export const CORE_ROOT = fileURLToPath(new URL('../node_modules/@bardic-inspiration/core/', import.meta.url));
export const EXAMPLES_ROOT = fileURLToPath(new URL('../examples/', import.meta.url));

function walk(root: string, dir: string, into: Record<string, string>): void {
  for (const name of readdirSync(`${root}${dir}`).sort()) {
    const path = dir ? `${dir}/${name}` : name;
    if (statSync(`${root}${path}`).isDirectory()) walk(root, path, into);
    else if (/\.(yaml|jsonl)$/.test(name)) into[path] = readFileSync(`${root}${path}`, 'utf8');
  }
}

/** The files of a core checkout that make a project: the kit and the rulesets. */
export function coreFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  walk(CORE_ROOT, 'kit', files);
  walk(CORE_ROOT, 'rulesets', files);
  return files;
}

/** The studio's bundled examples: core's files and the shipped `studio/` folder. */
export function exampleFiles(): Record<string, string> {
  const files = coreFiles();
  walk(EXAMPLES_ROOT, 'studio', files);
  return files;
}

/** The images the bundled looks name, by their path in the project. */
export function exampleArt(): Record<string, Blob> {
  const found: Record<string, Blob> = {};
  const walkArt = (dir: string) => {
    for (const name of readdirSync(`${EXAMPLES_ROOT}${dir}`).sort()) {
      const path = `${dir}/${name}`;
      if (statSync(`${EXAMPLES_ROOT}${path}`).isDirectory()) walkArt(path);
      else if (/\.(png|jpe?g|webp|glb|gltf|bin|obj|mtl)$/.test(name)) found[path] = new Blob([readFileSync(`${EXAMPLES_ROOT}${path}`)]);
    }
  };
  walkArt('studio');
  return found;
}

export const coreProject = () => new MemoryFiles(coreFiles());
export const exampleProject = () => new MemoryFiles(exampleFiles());

/** A variant of a project, compiled. One that is not sound throws. */
export const compiledOf = (project: Project, ruleset: string, variant: string): Compiled => compileInput(project.resolve(ruleset, variant)!.input);

export type RecordedMatch = Pick<MatchRecord, 'ruleset' | 'scenario' | 'seed' | 'logHash' | 'version'>;

/** Every match core recorded: seeds 1 to 40 of each scenario it ships. */
export const recordedMatches = (): RecordedMatch[] =>
  readdirSync(`${CORE_ROOT}data/matches`).filter((name) => name.endsWith('.jsonl')).sort()
    .flatMap((name) => readFileSync(`${CORE_ROOT}data/matches/${name}`, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as RecordedMatch));

/**
 * The recorded matches the gate replays: all but D&D's, whose 280 take nine
 * minutes, and of those the first three seeds of each scenario. `npm run
 * parity` replays every one.
 */
export const sampledMatches = (): RecordedMatch[] =>
  recordedMatches().filter((record) => record.ruleset !== 'dnd-5e-2024' || Number(record.seed) <= 3);

/** Records by `<ruleset>/<scenario>`. */
export function byScenario(records: RecordedMatch[]): [string, RecordedMatch[]][] {
  const found = new Map<string, RecordedMatch[]>();
  for (const record of records) {
    const name = `${record.ruleset}/${record.scenario}`;
    found.set(name, [...(found.get(name) ?? []), record]);
  }
  return [...found];
}

/** The bundled matches have no trajectory. Record one with the pinned engine on the yard map. */
export function flightRules() {
  const rules = parse(coreFiles()['rulesets/junkyard/ruleset.yaml']);
  rules.signals.flight = { params: { trajectory: 'list<cell>' } };
  rules.signals.footprint = { params: { cells: 'list<cell>' } };
  rules.flow.unshift(
    { emit: 'flight', with: { trajectory: '[cell(1, 1), cell(4, 0), cell(7, 5)]' } },
    { emit: 'footprint', with: { cells: '[cell(7, 5), cell(8, 5)]' } },
  );
  return rules;
}

// Breaks each string of a variant's documents in turn, and says where every
// error that names the broken string is shown (`docs/project.md`).

import { LineCounter, isMap, isScalar, isSeq, parse, parseDocument } from 'yaml';
import { CompileError } from '../src/core.ts';
import { compileInput } from '../src/engine/input.ts';
import type { Project } from '../src/project/project.ts';

export interface Spot {
  path: string;
  line: number;
  /** The line of the `uses` above a pattern's argument. */
  uses?: number;
  from: number;
  to: number;
}

/** Every string a document holds as a value, with where it is written. Prose is left out. */
export function strings(text: string): Spot[] {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter });
  const lineOf = (node: unknown) => counter.linePos((node as { range: number[] }).range[0]).line;
  const found: Spot[] = [];
  const visit = (node: unknown, path: string[], line: number, uses?: number) => {
    if (isMap(node)) {
      for (const pair of node.items) {
        const key = String((pair.key as { value: unknown }).value);
        if (['doc', 'title', 'message'].includes(key)) continue;
        visit(pair.value, [...path, key], lineOf(pair.key), path.length === 0 && key === 'uses' ? lineOf(pair.key) : uses);
      }
    } else if (isSeq(node)) node.items.forEach((item, index) => visit(item, [...path, String(index)], lineOf(item), uses));
    else if (isScalar(node) && typeof node.value === 'string') found.push({ path: path.join('.'), line, uses, from: node.range![0], to: node.range![1] });
  };
  visit(doc.contents, [], 1);
  return found;
}

export const BROKEN = 'nope_zz';

/** A text with one of its strings replaced. */
export const breakAt = (text: string, spot: Spot): string =>
  `${text.slice(0, spot.from)}${BROKEN}${text.slice(spot.from, spot.to).endsWith('\n') ? '\n' : ''}${text.slice(spot.to)}`;

export type Mode = 'alone' | 'with an empty extension' | 'with an extension that uses a pattern';
export const MODES: Mode[] = ['alone', 'with an empty extension', 'with an extension that uses a pattern'];

export interface Shown {
  file: string;
  line?: number;
  path: string;
  message: string;
}

export interface Broken {
  /** The document broken, as a path under the ruleset's folder. */
  rel: string;
  spot: Spot;
  shown: Shown[];
}

/** Whether an error is shown where the string was broken, or at the `uses` that brought it in. */
export const onItsLine = ({ rel, spot }: Broken, shown: Shown): boolean =>
  shown.file.endsWith(`/${rel}`) && (shown.line === spot.line || shown.line === spot.uses);

export const where = ({ rel, spot }: Broken, shown: Shown): string =>
  `${rel} ${spot.path} (line ${spot.line}): shown at ${shown.file.split('/').at(-1)}:${shown.line} ${shown.path}`;

/** A ruleset's text that lets an extension add to what a pattern adds to. */
function opened(text: string): string {
  const entries = '  - kinds\n  - signals\n  - reactions\n';
  return /^open:\n/m.test(text) ? text.replace(/^open:\n/m, `open:\n${entries}`) : `${text}\nopen:\n${entries}`;
}

/** An extension that adds nothing, or one that uses a pattern and writes beside what the pattern adds. */
function extension(text: string, kind: string, pattern: boolean): string {
  const { format, ruleset } = parse(text) as { format: number; ruleset: { id: string; version: string } };
  return [
    `format: ${format}`, 'extension: { id: probe, version: 1.0.0 }', `extends: { id: ${ruleset.id}, version: ${ruleset.version} }`,
    ...(!pattern ? [] : [
      'uses:', `  - { pattern: pool, with: { kind: ${kind}, name: zzpool, max: "3" } }`,
      'kinds:', `  ${kind}:`, '    derived:', '      zzraw: { type: int, value: "1 + 1" }',
      'reactions:', '  - on: zzpool.empty', '    do:', '      - { emit: zzpool.gain, with: { target: target, amount: "1" } }',
    ]),
  ].join('\n') + '\n';
}

/** Every document a ruleset is made of but its behaviors, maps and scenarios: the ruleset, then its modules. */
const layersOf = (project: Project, ruleset: string): string[] => [
  project.text(`rulesets/${ruleset}/ruleset.yaml`)!,
  ...project.ids(ruleset, undefined, 'modules').map((module) => project.text(`rulesets/${ruleset}/modules/${module}.yaml`)!),
];

const firstKind = (documents: string[]): string => documents.flatMap((text) => Object.keys((parse(text) as { kinds?: object }).kinds ?? {}))[0];

/**
 * Uses a pattern in an extension of a ruleset that opens no more than it ships
 * with, so that core refuses what the pattern adds. Returns the extension's
 * text and where core's errors about it are shown.
 */
export function shutOut(project: Project, ruleset: string): { text: string; shown: Shown[] } {
  const id = 'sweep-shut';
  project.createVariant(ruleset, id, project.variants(ruleset)[0]);
  const documents = layersOf(project, ruleset);
  const text = extension(documents[0], firstKind(documents), true);
  project.writeShadow(ruleset, id, 'extensions/probe.yaml', text);
  project.writeVariant(ruleset, id, { ...project.variant(ruleset, id)!.doc, extensions: ['probe'] });
  const resolved = project.resolve(ruleset, id)!;
  try {
    compileInput(resolved.input);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return { text, shown: project.locate(resolved, error.issues) };
  }
  return { text, shown: [] };
}

/**
 * Makes a variant of a ruleset in the mode asked for, and breaks each string of
 * each document it writes, or of those `rels` names, in turn. A spot core
 * refuses with an error that names the broken string is yielded.
 */
export function* sweep(project: Project, ruleset: string, mode: Mode): Generator<Broken> {
  const id = `sweep-${MODES.indexOf(mode)}`;
  project.createVariant(ruleset, id, project.variants(ruleset)[0]);
  const texts = new Map<string, string>();
  const write = (rel: string, text: string) => project.writeShadow(ruleset, id, rel, text);
  const base = project.text(`rulesets/${ruleset}/ruleset.yaml`)!;
  texts.set('ruleset.yaml', mode === 'with an extension that uses a pattern' ? opened(base) : base);
  if (mode !== 'alone') {
    const kind = firstKind(layersOf(project, ruleset));
    texts.set('extensions/probe.yaml', extension(base, kind, mode === 'with an extension that uses a pattern'));
    project.writeVariant(ruleset, id, { ...project.variant(ruleset, id)!.doc, extensions: ['probe'] });
  }
  for (const module of project.ids(ruleset, undefined, 'modules')) texts.set(`modules/${module}.yaml`, project.text(`rulesets/${ruleset}/modules/${module}.yaml`)!);
  for (const [rel, text] of texts) write(rel, text);
  compileInput(project.resolve(ruleset, id)!.input);
  // An empty extension's strings name itself and its ruleset, which is no rule.
  if (mode === 'with an empty extension') texts.delete('extensions/probe.yaml');
  for (const [rel, text] of texts) {
    for (const spot of strings(text)) {
      write(rel, breakAt(text, spot));
      const resolved = project.resolve(ruleset, id)!;
      try {
        compileInput(resolved.input);
      } catch (error) {
        if (!(error instanceof CompileError)) continue;
        const issues = error.issues.filter((issue) => issue.message.includes(BROKEN));
        if (issues.length > 0) yield { rel, spot, shown: project.locate(resolved, issues) };
      }
    }
    write(rel, text);
  }
}

/**
 * The errors core reports somewhere other than the string that is wrong: by
 * where the string is, what core then says.
 */
const ELSEWHERE: [RegExp, RegExp][] = [
  // A map or a scenario lacks what the ruleset now asks of it.
  [/^seats\./, /^the ruleset fixes the seats/],
  [/^space\.places\./, /^the ruleset needs every map/],
  // At what reads, offers or is passed what the string declares.
  [/\.derived\..*\.value$/, /cannot be read:/],
  [/^intents\..*\.actor$/, /is acted by a/],
  [/^(uses\..*\.with\.kind|reports\..*\.subject)$/, /kind\.nope_zz/],
  // Core names a menu's entry by the menu alone, or at what offers the menu.
  [/^menus\./, /^unknown intent/],
];

/** The errors of a sweep that are shown away from where their string was broken, and how many there were in all. */
export function misplaced(project: Project, ruleset: string, mode: Mode): { errors: number; wrong: string[] } {
  let errors = 0;
  const wrong: string[] = [];
  for (const broken of sweep(project, ruleset, mode)) {
    for (const shown of broken.shown) {
      errors += 1;
      if (onItsLine(broken, shown) || ELSEWHERE.some(([path, message]) => path.test(broken.spot.path) && message.test(shown.message))) continue;
      wrong.push(where(broken, shown));
    }
  }
  return { errors, wrong };
}

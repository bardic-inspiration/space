// Where an error is shown (`docs/project.md`): each expression of a ruleset is
// broken in turn, and the line shown is compared with the line broken.

import { describe, expect, test } from 'vitest';
import { LineCounter, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { CompileError } from '../src/core.ts';
import { compileInput } from '../src/engine/input.ts';
import { Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

interface Spot {
  path: string;
  line: number;
  /** The line of the `uses` above a pattern's argument. */
  uses?: number;
  from: number;
  to: number;
}

/** Every string a document holds as a value, with where it is written. Prose is left out. */
function strings(text: string): Spot[] {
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

const withModules = (ruleset: string) => project.ids(ruleset, undefined, 'modules').length > 0;

describe.each(project.rulesets().filter((ruleset) => !withModules(ruleset)))('%s', (ruleset) => {
  test('an error in any expression is shown on its line, or at the `uses` that brought it in', () => {
    const variant = project.variants(ruleset)[0];
    project.createVariant(ruleset, 'broken', variant);
    const text = project.text(`rulesets/${ruleset}/ruleset.yaml`)!;
    const wrong: string[] = [];
    let refused = 0;
    for (const spot of strings(text)) {
      const tail = text.slice(spot.from, spot.to).endsWith('\n') ? '\n' : '';
      project.writeShadow(ruleset, 'broken', 'ruleset.yaml', `${text.slice(0, spot.from)}nope_zz${tail}${text.slice(spot.to)}`);
      const resolved = project.resolve(ruleset, 'broken')!;
      try {
        compileInput(resolved.input);
      } catch (error) {
        if (!(error instanceof CompileError)) continue;
        // Core read an expression there if it looked the broken name up. Other strings are names, and their faults are reported where they are used.
        const issues = error.issues.filter((issue) => issue.message.includes('Unknown variable: nope_zz'));
        if (issues.length === 0) continue;
        refused += 1;
        for (const issue of project.locate(resolved, issues)) {
          if (issue.file.endsWith('/ruleset.yaml') && (issue.line === spot.line || issue.line === spot.uses)) continue;
          wrong.push(`${spot.path} (line ${spot.line}): shown at ${issue.file.split('/').at(-1)}:${issue.line} ${issue.path}`);
        }
      }
    }
    expect(refused).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });
});

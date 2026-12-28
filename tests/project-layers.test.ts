// The documents a variant is made of when it has extensions: which content it
// is given, and on whose line an error in a shared list is shown.

import { describe, expect, test } from 'vitest';
import { parse, stringify } from 'yaml';
import { CompileError } from '../src/core.ts';
import { compileInput } from '../src/engine/input.ts';
import { Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

/** A variant of its own, with these files written and these extensions listed. */
function variantWith(ruleset: string, id: string, scenario: string, extensions: string[], files: Record<string, string>): string {
  project.createVariant(ruleset, id, project.variant(ruleset, `@${scenario}`)!);
  for (const [rel, text] of Object.entries(files)) project.writeShadow(ruleset, id, rel, text);
  project.writeVariant(ruleset, id, { ...project.variant(ruleset, id)!.doc, extensions });
  return `studio/variants/${ruleset}/${id}/files`;
}

/** The file and line of what core refused of a variant. */
function shown(ruleset: string, id: string): string[] {
  const resolved = project.resolve(ruleset, id)!;
  try {
    compileInput(resolved.input);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return project.locate(resolved, error.issues).map((issue) => `${issue.file}:${issue.line}`);
  }
  throw new Error('nothing was refused');
}

const lineWith = (text: string, part: string) => text.split('\n').findIndex((line) => line.includes(part)) + 1;

test('content that names an extension is left out without it', () => {
  const ruleset = 'dnd-5e-2024';
  const content = 'format: 4\nextensions: [rally]\n';
  const files = variantWith(ruleset, 'bare', 'worg-vs-scout', [], { 'content/shouts.yaml': content });
  expect(project.resolve(ruleset, 'bare')!.sources.content).not.toContain(`${files}/content/shouts.yaml`);
  const withIt = variantWith(ruleset, 'rallied', 'worg-vs-scout', ['rally'], { 'content/shouts.yaml': content });
  expect(project.resolve(ruleset, 'rallied')!.sources.content).toContain(`${withIt}/content/shouts.yaml`);
});

describe('two extensions that add to one list', () => {
  const ruleset = 'dnd-5e-2024';
  const version = project.doc<{ ruleset: { version: string } }>(`rulesets/${ruleset}/ruleset.yaml`)!.ruleset.version;
  const extension = (id: string, value: string) => `format: 4
extension: { id: ${id}, version: 0.1.0 }
extends: { id: ${ruleset}, version: ${version} }
reactions:
  - on: turn.start
    do:
      - observe: { to: actor, report: ${id}, key: "'${id}'", with: { left: ${value} } }
reports:
  ${id}: { recall: false, fields: { left: int } }
`;

  test.each(['first', 'second'])('an error in the %s one is shown on its line', (broken) => {
    const texts = Object.fromEntries(['first', 'second'].map((id) => [id, extension(id, id === broken ? 'nope_zz' : '1')]));
    const files = variantWith(ruleset, `two-${broken}`, 'worg-vs-scout', ['first', 'second'],
      Object.fromEntries(Object.entries(texts).map(([id, text]) => [`extensions/${id}.yaml`, text])));
    expect(shown(ruleset, `two-${broken}`)).toContain(`${files}/extensions/${broken}.yaml:${lineWith(texts[broken], 'nope_zz')}`);
  });
});

describe('a list of the ruleset\'s that two extensions add to', () => {
  const rules = () => parse(project.text('rulesets/junkyard/ruleset.yaml')!) as {
    ruleset: { version: string }; open: string[]; menus: { act: string[] }; reactions: { do: Record<string, unknown>[] }[];
  };
  const extension = (id: string, body: string) => `format: 4
extension: { id: ${id}, version: 0.1.0 }
extends: { id: junkyard, version: ${rules().ruleset.version} }
${body}`;

  test('has an error in one of the ruleset\'s own items shown on its line', () => {
    const changed = rules();
    changed.open.push('reactions.+');
    changed.reactions[0].do[0] = { destroy: 'nope_zz' };
    const text = stringify(changed);
    const added = 'reactions:\n  - { on: machine.woke, do: [{ emit: machine.woke, with: { machine: machine } }] }\n';
    const files = variantWith('junkyard', 'items', 'yard', ['one', 'two'],
      { 'ruleset.yaml': text, 'extensions/one.yaml': extension('one', added), 'extensions/two.yaml': extension('two', added) });
    expect(shown('junkyard', 'items')).toContain(`${files}/ruleset.yaml:${lineWith(text, 'nope_zz')}`);
  });

  test('has an error that core names by the list alone shown on the ruleset\'s list', () => {
    const changed = rules();
    changed.menus.act[0] = 'nope_zz';
    const text = stringify(changed);
    const added = (item: string) => `menus: { act: [${item}] }\nintents:\n  ${item}: { actor: machine, effects: [] }\n`;
    const files = variantWith('junkyard', 'menu', 'yard', ['one', 'two'],
      { 'ruleset.yaml': text, 'extensions/one.yaml': extension('one', added('wave')), 'extensions/two.yaml': extension('two', added('bow')) });
    const found = shown('junkyard', 'menu');
    expect(found.filter((at) => at.includes('/extensions/'))).toEqual([]);
    expect(found.some((at) => at.startsWith(`${files}/ruleset.yaml:`))).toBe(true);
  });
});

test('a bad `open` entry of D&D is shown on its line, with an extension in use', () => {
  const ruleset = 'dnd-5e-2024';
  const text = project.text(`rulesets/${ruleset}/ruleset.yaml`)!.replace('  - kinds.+\n', '  - nope_zz.+\n  - kinds.+\n');
  const files = variantWith(ruleset, 'open', 'worg-vs-scout', ['rally'], { 'ruleset.yaml': text });
  expect(shown(ruleset, 'open')).toContain(`${files}/ruleset.yaml:${lineWith(text, 'nope_zz')}`);
});

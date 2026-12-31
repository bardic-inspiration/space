// The bundled examples as the build parsed them (`docs/project.md`): the same
// values, entry order and hashes as their text gives, and none of it read as
// YAML again. What is edited, shadowed or read from a folder parses its own text.

import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { CompileError } from '../src/core.ts';
import { compileInput, variantHash } from '../src/engine/input.ts';
import { bundle, differs } from '../src/project/bundle.ts';
import { exampleFiles } from '../src/project/examples.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { yamlReads } from '../src/yaml.ts';
import { exampleFiles as filesOnDisk } from './helpers.ts';

const src = import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

const built = exampleFiles();
/** The same files with their text alone, as a folder gives them. */
const asText = () => new MemoryFiles(Object.fromEntries(built.files));
const variantsOf = (project: Project) => project.rulesets().flatMap((ruleset) => project.variants(ruleset).map((variant) => [ruleset, variant.id] as const));

test('the build bundles every example file with the text it has on disk', () => {
  const disk = Object.fromEntries(Object.entries(filesOnDisk()).filter(([path]) => path.endsWith('.yaml') && !path.endsWith('/ledger.yaml') || path.startsWith('studio/')));
  expect(Object.fromEntries(built.files)).toEqual(disk);
});

test('every bundled value and its entry order is what parsing the text gives', () => {
  expect(built.files.size).toBeGreaterThan(150);
  for (const [path, text] of built.files) {
    const value = built.parsed(path)?.value;
    expect(differs(value, parse(text)), path).toBeNull();
    expect(JSON.stringify(value), path).toBe(JSON.stringify(parse(text)));
  }
});

test('an unmodified example resolves with no YAML read, to the variant hash its text gives', async () => {
  const before = yamlReads.count;
  const project = await Project.open(exampleFiles());
  const inputs = variantsOf(project).map(([ruleset, id]) => [ruleset, id, project.resolve(ruleset, id)!] as const);
  for (const [ruleset, id, resolved] of inputs) {
    expect(resolved.issues, `${ruleset}/${id}`).toEqual([]);
    expect(project.rulesRead(ruleset, id)).toBe(true);
  }
  expect(yamlReads.count).toBe(before);

  const texts = await Project.open(asText());
  expect(variantsOf(texts)).toEqual(variantsOf(project));
  expect(inputs.length).toBeGreaterThan(20);
  for (const [ruleset, id, resolved] of inputs) {
    const read = texts.resolve(ruleset, id)!;
    expect(differs(resolved.input, read.input), `${ruleset}/${id}`).toBeNull();
    expect(resolved.sources).toEqual(read.sources);
    expect(await variantHash(resolved.input), `${ruleset}/${id}`).toBe(await variantHash(read.input));
  }
});

test('a project with text alone reads it as YAML, and says its rules are not read yet', async () => {
  const project = await Project.open(asText());
  expect(project.rulesRead('dnd-5e-2024', '@worg-vs-scout')).toBe(false);
  const before = yamlReads.count;
  project.resolve('dnd-5e-2024', '@worg-vs-scout');
  expect(yamlReads.count).toBeGreaterThan(before + 20);
  expect(project.rulesRead('dnd-5e-2024', '@worg-vs-scout')).toBe(true);
});

describe('what is written comes from its own text', () => {
  const ruleset = 'junkyard';
  const rel = 'scenarios/yard.yaml';

  test('a shadow edit is parsed, and taking it back gives the first value for the first text', async () => {
    const project = await Project.open(exampleFiles());
    const base = `rulesets/${ruleset}/${rel}`;
    const text = project.text(base)!;
    expect(text).toBe(filesOnDisk()[base]);
    const first = project.doc(base);
    project.createVariant(ruleset, 'mine', project.variant(ruleset, '@yard')!);
    const shadow = project.effective(ruleset, 'mine', rel);
    const edited = `${text}\nadded_zz: { more: 7 }\n`;

    project.writeShadow(ruleset, 'mine', rel, edited);
    let before = yamlReads.count;
    const path = project.effective(ruleset, 'mine', rel);
    expect(path).not.toBe(shadow);
    expect(project.doc<{ added_zz: unknown }>(path)!.added_zz).toEqual({ more: 7 });
    expect(yamlReads.count).toBe(before + 1);
    expect(project.resolve(ruleset, 'mine')!.sources.scenario).toBe(path);
    // The base file keeps its text and its value.
    expect(project.text(base)).toBe(text);
    expect(project.doc(base)).toBe(first);

    // Undo: the text before the edit is a text of the shadow's own, and is read.
    before = yamlReads.count;
    project.writeShadow(ruleset, 'mine', rel, text);
    expect(differs(project.doc(path), first)).toBeNull();
    expect(yamlReads.count).toBe(before + 1);
    expect(await variantHash(project.resolve(ruleset, 'mine')!.input)).toBe(await variantHash(project.resolve(ruleset, '@yard')!.input));
  });

  test('a value is never used for a text it was not parsed from', async () => {
    const files = new MemoryFiles({ 'rulesets/x/ruleset.yaml': 'a: 1\n', 'studio/project.yaml': 'title: one\n' }, 'Held', { 'rulesets/x/ruleset.yaml': { a: 1 }, 'studio/project.yaml': { title: 'one' } });
    const project = await Project.open(files);
    expect(project.doc('studio/project.yaml')).toEqual({ title: 'one' });
    project.write('studio/notes.yaml', 'b: 2\n');
    // The first write stamps the project's file: its value now comes from the new text.
    expect(project.doc<{ title: string; core: string }>('studio/project.yaml')!.core).toBeDefined();
    expect(project.doc('rulesets/x/ruleset.yaml')).toEqual({ a: 1 });
  });

  test('an error in an unmodified example is shown on the line its text has', async () => {
    const project = await Project.open(exampleFiles());
    const base = `rulesets/${ruleset}/${rel}`;
    const line = project.text(base)!.split('\n').findIndex((row) => /^seats:/.test(row)) + 1;
    expect(line).toBeGreaterThan(1);
    expect(project.place(base, ['seats'], { path: 'scenario.seats', message: 'said' })).toEqual({ file: base, line, path: 'scenario.seats', message: 'said' });
  });

  test('an error in a shadow is shown on the line of the shadow\'s text', async () => {
    const project = await Project.open(exampleFiles());
    project.createVariant(ruleset, 'broken', project.variant(ruleset, '@yard')!);
    const text = `# moved down a line\n${project.text(`rulesets/${ruleset}/${rel}`)!}`.replace(/^map: .*$/m, 'map: nope_zz');
    project.writeShadow(ruleset, 'broken', rel, text);
    const resolved = project.resolve(ruleset, 'broken')!;
    let issues: ReturnType<Project['locate']> = [];
    try {
      compileInput(resolved.input);
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      issues = project.locate(resolved, error.issues);
    }
    expect(issues.map((issue) => [issue.file, issue.line])).toContainEqual([resolved.sources.scenario, text.split('\n').findIndex((row) => row.startsWith('map: nope_zz')) + 1]);
  });
});

describe('a file the build cannot carry fails it, by its path', () => {
  test.each([
    ['does not parse', 'a: [1, 2\nb: 3\n', /^rulesets\/x\/bad\.yaml does not parse: /],
    ['holds a number JSON has no word for', 'a:\n  b: [1, .inf]\n', /^rulesets\/x\/bad\.yaml cannot be bundled: a\.b\.1 /],
    ['holds something that is not a number', 'a: .nan\n', /^rulesets\/x\/bad\.yaml cannot be bundled: a /],
    ['holds a set', 'a: !!set { x, y }\n', /^rulesets\/x\/bad\.yaml cannot be bundled: a /],
  ])('one that %s', (_what, text, said) => {
    expect(() => bundle({ 'rulesets/x/good.yaml': 'a: 1\n', 'rulesets/x/bad.yaml': text })).toThrow(said);
  });

  test('a difference in the order of entries is told from none', () => {
    expect(differs({ a: 1, b: [2, { c: null }] }, { a: 1, b: [2, { c: null }] })).toBeNull();
    expect(differs({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe('a');
    expect(differs({ a: [1, 2] }, { a: [2, 1] })).toBe('a.0');
    expect(differs({ a: 0 }, { a: -0 })).toBe('a');
    expect(differs({ a: 1 }, { a: '1' })).toBe('a');
  });
});

test('the page reads YAML through `src/yaml.ts` alone, which counts each read', () => {
  const direct = Object.entries(src).filter(([path, text]) => !/\/(yaml|project\/bundle)\.ts$/.test(path) && /from 'yaml'/.test(text)).map(([path]) => path);
  expect(Object.keys(src).length).toBeGreaterThan(50);
  expect(direct).toEqual([]);
  expect(src['../src/project/examples.ts']).not.toMatch(/bundle\.ts/);
});

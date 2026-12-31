// A menu's bad entry (`docs/project.md`): core names the menu and quotes the
// entry, and the error opens the document and the line that wrote it. The
// same from values the build parsed as from a project's text.

import { describe, expect, test } from 'vitest';
import { CompileError } from '../src/core.ts';
import { compileInput } from '../src/engine/input.ts';
import { bundle } from '../src/project/bundle.ts';
import { exampleFiles as bundled } from '../src/project/examples.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { Project, type FileIssue } from '../src/project/project.ts';
import { exampleFiles } from './helpers.ts';

const PF = 'pathfinder-2e-slice';
const DND = 'dnd-5e-2024';
const texts = Object.fromEntries(Object.entries(exampleFiles()).filter(([path]) => path.endsWith('.yaml')));

/** A project whose files have these changes, each a text with one part replaced. */
const SOURCES = {
  'bundled values': (files: Record<string, string>) => new MemoryFiles(files, 'Examples', bundle(files).values),
  'a disk project': (files: Record<string, string>) => new MemoryFiles(files, 'Folder'),
};
type Source = keyof typeof SOURCES;

function changed(changes: [path: string, from: string, to: string][]): Record<string, string> {
  const files = { ...texts };
  for (const [path, from, to] of changes) {
    expect(files[path], path).toContain(from);
    files[path] = files[path].replace(from, to);
  }
  return files;
}

/** What core refuses of a variant, each error with where it is shown. */
function refused(project: Project, ruleset: string, id: string): { issue: { path: string; message: string }; shown: FileIssue }[] {
  const resolved = project.resolve(ruleset, id)!;
  expect(resolved.issues).toEqual([]);
  try {
    compileInput(resolved.input);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return error.issues.map((issue) => ({ issue: { path: issue.path, message: issue.message }, shown: project.locate(resolved, [issue])[0] }));
  }
  throw new Error('nothing was refused');
}

const lineWith = (text: string, part: string) => text.split('\n').findIndex((line) => line.includes(part)) + 1;
const UNKNOWN = 'unknown intent "nope_zz"';
const ofMenu = (found: ReturnType<typeof refused>, menu: string) => found.filter(({ issue }) => issue.path === `ruleset.menus.${menu}`);

/** D&D with the `rally` extension, which adds to the ruleset's `turn` menu. */
function rallied(project: Project, id = 'rallied'): string {
  project.createVariant(DND, id, project.variant(DND, '@worg-vs-scout')!);
  project.writeVariant(DND, id, { ...project.variant(DND, id)!.doc, extensions: ['rally'] });
  return id;
}

describe.each(Object.keys(SOURCES) as Source[])('from %s', (source) => {
  const open = (changes: [string, string, string][]) => {
    const files = changed(changes);
    return Project.open(SOURCES[source](files)).then((project) => ({ project, files }));
  };

  test('Pathfinder: a bad entry in a module\'s menu opens that module at the entry\'s line', async () => {
    const file = `rulesets/${PF}/modules/magic.yaml`;
    // On lines of its own, so that the entry's line is not the menu's.
    const { project, files } = await open([[file, '  turn: [cast, heal]', '  turn:\n    - cast\n    - nope_zz\n    - heal']]);
    const line = lineWith(files[file], '- nope_zz');
    expect(line).toBe(lineWith(texts[file], 'turn: [cast, heal]') + 2);
    const found = refused(project, PF, '@roadside');
    const unknown = found.filter(({ issue }) => issue.message === UNKNOWN);
    expect(ofMenu(found, 'turn')).toHaveLength(1);
    // The menu's own error, and that of each prompt that offers the menu.
    expect(unknown.length).toBeGreaterThan(1);
    for (const { issue, shown } of unknown) expect(shown, issue.path).toEqual({ file, line, path: issue.path, message: UNKNOWN });
  });

  test('D&D beside `rally`: a bad entry in the ruleset\'s menu opens `ruleset.yaml` at its line', async () => {
    const file = `rulesets/${DND}/ruleset.yaml`;
    const { project, files } = await open([[file, '  turn: [attack, useAttack,', '  turn: [attack, nope_zz,']]);
    const line = lineWith(files[file], 'nope_zz');
    const found = refused(project, DND, rallied(project));
    expect(ofMenu(found, 'turn')).toHaveLength(1);
    for (const { issue, shown } of found.filter(({ issue }) => issue.message === UNKNOWN)) expect(shown, issue.path).toEqual({ file, line, path: issue.path, message: UNKNOWN });
  });

  test('D&D beside `rally`: a bad entry the extension adds opens the extension at its line', async () => {
    const file = `rulesets/${DND}/extensions/rally.yaml`;
    const { project, files } = await open([[file, '  turn: [rally]', '  turn:\n    - rally\n    - nope_zz']]);
    const [{ issue, shown }] = ofMenu(refused(project, DND, rallied(project)), 'turn');
    expect(shown).toEqual({ file, line: lineWith(files[file], '- nope_zz'), path: issue.path, message: UNKNOWN });
  });

  test('a name two documents write keeps core\'s path and message, and names both without choosing a line', async () => {
    const [base, added] = [`rulesets/${DND}/ruleset.yaml`, `rulesets/${DND}/extensions/rally.yaml`];
    const { project, files } = await open([[base, '  turn: [attack, useAttack,', '  turn: [attack, nope_zz,'], [added, '  turn: [rally]', '  turn:\n    - rally\n    - nope_zz']]);
    const [{ issue, shown }] = ofMenu(refused(project, DND, rallied(project)), 'turn');
    expect(issue).toEqual({ path: 'ruleset.menus.turn', message: UNKNOWN });
    expect(shown).toEqual({
      // The menu in the first of them, which is where both entries of the base are.
      file: base, line: lineWith(files[base], '  turn: ['), path: issue.path, message: UNKNOWN,
      candidates: [{ file: base, line: lineWith(files[base], 'nope_zz') }, { file: added, line: lineWith(files[added], '- nope_zz') }],
    });
  });

  test('with no modules, a bad entry opens the ruleset at the entry\'s line', async () => {
    const file = 'rulesets/junkyard/ruleset.yaml';
    const { project, files } = await open([[file, '  act: [attach, lay,', '  act:\n    - attach\n    - nope_zz\n    - lay\n  zz: [']]);
    const [{ issue, shown }] = ofMenu(refused(project, 'junkyard', '@yard'), 'act');
    expect(shown).toEqual({ file, line: lineWith(files[file], '- nope_zz'), path: issue.path, message: UNKNOWN });
  });
});

describe('a variant of the bundled examples', () => {
  test('a bad entry in a shadow of a module opens the shadow at the entry\'s line', async () => {
    const project = await Project.open(bundled());
    project.createVariant(PF, 'mine', project.variant(PF, '@roadside')!);
    const text = `# a line more than the base has\n${project.text(`rulesets/${PF}/modules/magic.yaml`)!.replace('  turn: [cast, heal]', '  turn:\n    - cast\n    - nope_zz')}`;
    project.writeShadow(PF, 'mine', 'modules/magic.yaml', text);
    const [{ issue, shown }] = ofMenu(refused(project, PF, 'mine'), 'turn');
    expect(shown).toEqual({ file: `studio/variants/${PF}/mine/files/modules/magic.yaml`, line: lineWith(text, '- nope_zz'), path: issue.path, message: UNKNOWN });
  });

  test('a bad entry a pattern adds is shown at the `uses` of the document that uses it', async () => {
    const project = await Project.open(bundled());
    const kit = `${project.text('kit/patterns.yaml')!.trimEnd()}\n  zzmenu:\n    doc: Adds an entry to a menu.\n    params:\n      menu: { doc: The menu. }\n      entry: { doc: The entry. }\n    emits:\n      menus:\n        \${menu}: ["\${entry}"]\n`;
    const files = Object.fromEntries((project.files as MemoryFiles).files);
    const rules = `rulesets/${PF}/modules/magic.yaml`;
    files['kit/patterns.yaml'] = kit;
    files[rules] = `${files[rules]}\nuses:\n  - { pattern: zzmenu, with: { menu: turn, entry: nope_zz } }\n`;
    const patterned = await Project.open(new MemoryFiles(files));
    const resolved = patterned.resolve(PF, '@roadside')!;
    let issues: { path: string; message: string }[] = [];
    try {
      compileInput(resolved.input);
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      issues = error.issues;
    }
    const menu = issues.filter((issue) => issue.path === 'ruleset.menus.turn' && issue.message === UNKNOWN);
    expect(menu, JSON.stringify(issues.slice(0, 5))).toHaveLength(1);
    expect(patterned.locate(resolved, menu)).toEqual([{ file: rules, line: lineWith(files[rules], 'uses:'), path: 'ruleset.menus.turn', message: UNKNOWN }]);
  });

  test('an error that quotes no entry is shown as before: on the ruleset\'s menu where there are no modules', async () => {
    const project = await Project.open(bundled());
    const resolved = project.resolve('junkyard', '@yard')!;
    const file = 'rulesets/junkyard/ruleset.yaml';
    const said = { path: 'ruleset.menus.act', message: 'an entry is not known' };
    expect(project.locate(resolved, [said])).toEqual([{ file, line: lineWith(project.text(file)!, '  act: ['), ...said }]);
    // An entry no document holds is the same.
    const other = { path: 'ruleset.menus.act', message: 'unknown intent "gone_zz"' };
    expect(project.locate(resolved, [other])).toEqual([{ file, line: lineWith(project.text(file)!, '  act: ['), ...other }]);
  });
});

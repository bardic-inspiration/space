// What a project holds beside the ruleset: modules, content, and the
// behavior sets a variant gets, with each error on its own file and line.

import { describe, expect, test } from 'vitest';
import { CompileError } from '../src/core.ts';
import { compileInput, variantHash } from '../src/engine/input.ts';
import { Project, type FileIssue } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';

const DND = 'dnd-5e-2024';
const SLICE = 'pathfinder-2e-slice';
const project = await Project.open(exampleProject());

const names = (paths: string[]) => paths.map((path) => path.slice(path.lastIndexOf('/') + 1, -'.yaml'.length));

/** Writes a changed copy of one document into a variant of its own, and gives what core refused, placed in files. */
function refused(ruleset: string, scenario: string, rel: string, from: string, to: string, extensions?: string[]): { issues: FileIssue[]; file: string; line: number } {
  const id = `v${project.variants(ruleset).length}`;
  project.createVariant(ruleset, id, project.variant(ruleset, `@${scenario}`)!);
  if (extensions) project.writeVariant(ruleset, id, { ...project.variant(ruleset, id)!.doc, extensions });
  const text = project.text(`rulesets/${ruleset}/${rel}`)!;
  expect(text.split(from), `${from} is in ${rel} once`).toHaveLength(2);
  project.writeShadow(ruleset, id, rel, text.replace(from, to));
  const file = `studio/variants/${ruleset}/${id}/files/${rel}`;
  const resolved = project.resolve(ruleset, id)!;
  try {
    compileInput(resolved.input);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    // The line where the changed text begins to differ.
    const changed = text.replace(from, to);
    const at = [...changed].findIndex((letter, index) => letter !== text[index]);
    return { issues: project.locate(resolved, error.issues), file, line: changed.slice(0, at).split('\n').length };
  }
  throw new Error('nothing was refused');
}

describe('what a variant is given', () => {
  test('the modules its ruleset lists, in that order, and every content document', () => {
    const { input, sources } = project.resolve(DND, '@pack-ambush')!;
    const listed = project.doc<{ modules: string[] }>(`rulesets/${DND}/ruleset.yaml`)!.modules;
    expect(input.modules.map((doc) => (doc as { module: { id: string } }).module.id)).toEqual(listed);
    expect(names(sources.modules)).toEqual(listed);
    expect(sources.content).toHaveLength(project.ids(DND, undefined, 'content').length);
    expect(project.resolve('checkers', '@standard')!.input).toMatchObject({ modules: [], content: [] });
  });

  test('with no `behaviors`, `default` and then the other sets by name. `rally` is one when its extension is', () => {
    const plain = names(project.resolve(DND, '@pack-ambush')!.sources.behaviors);
    const rest = plain.slice(1);
    expect(plain[0]).toBe('default');
    expect(rest).toEqual([...rest].sort());
    expect(plain).toHaveLength(17);
    expect(plain).not.toContain('rally');
    project.createVariant(DND, 'rallying', project.variant(DND, '@pack-ambush')!);
    project.writeVariant(DND, 'rallying', { ...project.variant(DND, 'rallying')!.doc, extensions: ['rally'] });
    expect(names(project.resolve(DND, 'rallying')!.sources.behaviors)).toEqual(['default', ...[...rest, 'rally'].sort()]);
  });

  test('a variant that lists its behavior sets gets those alone, in its order', () => {
    project.createVariant(DND, 'few', project.variant(DND, '@pack-ambush')!);
    project.writeVariant(DND, 'few', { ...project.variant(DND, 'few')!.doc, behaviors: ['wizard', 'default'] });
    expect(names(project.resolve(DND, 'few')!.sources.behaviors)).toEqual(['wizard', 'default']);
  });

  test('a module and a content document can be shadowed, and either changes the variant hash', async () => {
    const hash = async (id: string) => variantHash(project.resolve(DND, id)!.input);
    project.createVariant(DND, 'shadowed', project.variant(DND, '@pack-ambush')!);
    expect(project.documents(DND, 'shadowed')).toEqual(expect.arrayContaining(['modules/combat.yaml', 'content/weapons.yaml']));
    const seen = [await hash('shadowed')];
    for (const rel of ['modules/combat.yaml', 'content/weapons.yaml']) {
      project.writeShadow(DND, 'shadowed', rel, `${project.text(`rulesets/${DND}/${rel}`)!}\nx-note: mine\n`);
      expect(project.resolve(DND, 'shadowed')!.sources[rel.startsWith('modules') ? 'modules' : 'content']).toContain(`studio/variants/${DND}/shadowed/files/${rel}`);
      seen.push(await hash('shadowed'));
    }
    expect(new Set(seen).size).toBe(3);
  });
});

describe('an error is placed on the document that wrote it', () => {
  test.each([
    ['a field\'s value, by a path only it has', 'modules/core.yaml', '"!self.defeated && self.hp > 0"', '"!self.defeated && self.hpp > 0"'],
    ['a check of a kind two modules add checks to, in the first', 'modules/core.yaml', 'self.speed % 5 == 0', 'self.sped % 5 == 0'],
    ['a check of a kind two modules add checks to, in the second', 'modules/combat.yaml', '"self.weak.all(k,', '"self.weakk.all(k,'],
    ['a reaction after those its patterns add', 'modules/combat.yaml', 'actor.movement: 0, actor.diagonals: 0 }\n  - on: wound', 'actor.movemant: 0, actor.diagonals: 0 }\n  - on: wound'],
    ['a reaction of a module with no patterns', 'modules/conditions.yaml', "in: \"all.effect.filter(e, e.ends == 'sourceTurnStart'", "in: \"all.effect.filter(e, e.endz == 'sourceTurnStart'"],
    ['a step of a procedure', 'modules/magic.yaml', '      - call: tellBook\n        with: { who: actor }\n\nprocedures', '      - call: tellBok\n        with: { who: actor }\n\nprocedures'],
    ['what its schema refuses', 'modules/magic.yaml', 'requires: ', 'requirez: '],
  ])('%s', (_what, rel, from, to) => {
    const found = refused(SLICE, 'roadside', rel, from, to);
    expect(found.issues[0]).toMatchObject({ file: found.file, line: found.line });
  });

  test('what a pattern made of a wrong argument, at the `uses` that brought the pattern in', () => {
    const found = refused(SLICE, 'roadside', 'modules/core.yaml', 'name: hp, max: self.hpFull', 'name: hp, max: self.hpFuller');
    expect(found.issues[0]).toMatchObject({ file: found.file, line: project.text(found.file)!.split('\n').indexOf('uses:') + 1 });
  });

  test.each([
    ['a reaction, which it adds to a list the modules began', "with: { left: actor.rallies } }\n\nintents", "with: { left: actor.ralies } }\n\nintents"],
    ['an intent of its own', 'reports.me[0].fields.hp * 2', 'reports.me[0].fields.hpp * 2'],
    ['a field it adds to a module\'s kind', 'default: 1, carry', 'default: x, carry'],
  ])('in an extension over modules: %s', (_what, from, to) => {
    const found = refused(DND, 'worg-vs-scout', 'extensions/rally.yaml', from, to, ['rally']);
    expect(found.issues[0]).toMatchObject({ file: found.file, line: found.line });
  });

  test.each([
    ['a field its kind lacks', 'pack-ambush', 'name: Longbow, ', 'nom: Longbow, '],
    ['a key the format lacks', 'worg-vs-scout', 'entries:', 'entriez:'],
  ])('in a content document: %s', (_what, scenario, from, to) => {
    const found = refused(DND, scenario, 'content/weapons.yaml', from, to);
    expect(found.issues).toContainEqual(expect.objectContaining({ file: found.file, line: found.line }));
    expect(found.issues[0].file).toBe(found.file);
  });
});

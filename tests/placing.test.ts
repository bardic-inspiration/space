// Placing creatures from content: the scenario's text, and what core makes of it.

import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { contentEntries, fieldsOf, findEntries, freeId, listed, mustGive, refusalsOf } from '../src/build/content.ts';
import { addFrom, deleteEntity, removeField, setField } from '../src/build/entities.ts';
import { CompileError } from '../src/core.ts';
import { compileInput } from '../src/engine/input.ts';
import { Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const resolved = project.resolve('dnd-5e-2024', '@worg-vs-scout')!;
const text = project.text(resolved.sources.scenario)!;
const entries = contentEntries(resolved.input.content);
const worg = entries.find((entry) => entry.id === 'worg')!;
const creature = compileInput(resolved.input).registry.kinds.get('creature')!;
const added = addFrom(text, { id: 'worg-2', from: 'worg', fields: { seat: 'wild', side: 'monsters', pos: [4, 6, 0] } });
/** Core's answer to a scenario's text: the match it compiles, or its refusals as Space places them. */
const load = (written: string) => {
  try {
    return { compiled: compileInput({ ...resolved.input, scenario: parse(written) }), issues: [] };
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return { compiled: null, issues: project.locate(resolved, error.issues) };
  }
};

describe('the list of content', () => {
  test('finds an entry by its name and by its id, and groups by kind', () => {
    const ids = (sought: string) => findEntries(entries, sought).flatMap(([, found]) => found.map((entry) => entry.id));
    expect(ids('Priest Acolyte')).toContain('priest-acolyte');
    expect(ids('patrol-sco')).toEqual(['patrol-scout']);
    const groups = findEntries(entries, 'worg');
    expect(groups.map(([kind]) => kind)).toContain('creature');
    for (const [kind, found] of groups) expect(found.every((entry) => entry.kind === kind)).toBe(true);
  });

  test('asks of a creature only its seat, side and cell', () => {
    expect(mustGive(creature, worg).sort()).toEqual(['pos', 'seat', 'side']);
  });

  test('makes an id from the entry that no entity has', () => {
    expect(freeId('worg', new Set(['scout']))).toBe('worg');
    expect(freeId('worg', new Set(['worg', 'worg-2']))).toBe('worg-3');
  });
});

describe('the scenario’s text', () => {
  test('gains one entry and is otherwise byte for byte what it was', () => {
    const line = '  - { id: worg-2, from: worg, fields: { seat: wild, side: monsters, pos: [4, 6, 0] } }\n';
    expect(added.replace(line, '')).toBe(text);
    expect(added).toContain(line);
  });

  test('plays with the second creature', () => {
    const { compiled } = load(added);
    expect(compiled!.scenario.setup.some((event) => event.t === 'create' && event.id === 'worg-2')).toBe(true);
  });

  test('holds an override until it is taken back', () => {
    const over = setField(added, 2, 'fallsAtZero', true);
    expect(fieldsOf(creature, worg, { seat: 'wild', side: 'monsters', pos: [4, 6, 0], fallsAtZero: true })).toEqual({
      given: expect.arrayContaining(['seat', 'side', 'pos']), overridden: ['fallsAtZero'], inherited: Object.keys(worg.fields),
    });
    expect(over).toContain('fallsAtZero: true');
    expect(removeField(over, 2, 'fallsAtZero')).toBe(added);
  });

  test('loses the fields key with the last override, and a block map its line', () => {
    const flat = 'entities:\n  - { id: a, from: worg }\n';
    expect(removeField(setField(flat, 0, 'name', 'Old'), 0, 'name')).toBe(flat);
    const block = 'entities:\n  - id: a\n    fields:\n      seat: wild\n      name: Old\n      side: m\n';
    expect(removeField(block, 0, 'name')).toBe('entities:\n  - id: a\n    fields:\n      seat: wild\n      side: m\n');
  });

  test('loses with an entity the links that name it or a copy made for it', () => {
    const linked = `${added}links:\n  - { rel: wields, from: worg-2, to: bite }\n  - { rel: wields, from: scout, to: bow }\n  - { rel: wields, from: scout, to: worg-2/tooth }\n`;
    expect(deleteEntity(linked, 2, 'worg-2')).toBe(`${text}links:\n  - { rel: wields, from: scout, to: bow }\n`);
  });
});

describe('a refusal from core', () => {
  test('is found on the entry it is about', () => {
    const { issues } = load(addFrom(text, { id: 'worg-2', from: 'worg', fields: { side: 'monsters', pos: [4, 6, 0] } }));
    const rows = listed([{ id: 'worg', from: 'worg' }, { id: 'scout', from: 'scout' }, { id: 'worg-2', from: 'worg' }], new Map());
    expect(refusalsOf(issues, rows[2]).map((issue) => issue.message).join()).toContain('seat');
    expect(refusalsOf(issues, rows[0])).toEqual([]);
  });
});

// Folding the log by selection (`docs/inspecting.md`): which rows are groups,
// what Fold and Unfold act on, and the row that marks a cursor folded away.

import { describe, expect, test } from 'vitest';
import { play } from '../src/engine/session.ts';
import { NO_FOLDS, groupsOf, picked, rowsOf, setFolded, targetsOf, toggled, type Folds } from '../src/log/folds.ts';
import { isTold } from '../src/log/told.ts';
import { buildTree, rowOf } from '../src/log/tree.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const compiled = compiledOf(project, 'dnd-5e-2024', '@sunken-crypt');
const { log } = play(compiled, 1);
const tree = buildTree(log, 1 + compiled.scenario.setup.length);
const groups = groupsOf(tree);
const ids = (rows: { node: { id: string } }[]) => rows.map((row) => row.node.id);

describe('the groups of a log', () => {
  test('are every row with rows under it, Setup included', () => {
    expect(groups[0].id).toBe('setup');
    expect(groups.length).toBeGreaterThan(50);
    expect(groups.every((node) => node.children.length > 0)).toBe(true);
    const parents = new Set(tree.bySeq.filter(Boolean).flatMap((node) => (node.children.length > 0 ? [node.id] : [])));
    expect(new Set(groups.map((node) => node.id))).toEqual(new Set(['setup', ...parents]));
  });

  test('leave out a row whose rows the view all hides', () => {
    const shown = new Set(groupsOf(tree, isTold).map((node) => node.id));
    const onlyTold = groups.filter((node) => node.entry && !isTold(node.entry) && node.children.every((child) => child.entry && isTold(child.entry) && child.children.length === 0));
    expect(onlyTold.length).toBeGreaterThan(0);
    expect(onlyTold.filter((node) => shown.has(node.id))).toEqual([]);
  });
});

describe('Fold and Unfold', () => {
  test('a log starts with Setup folded and every other group open', () => {
    const rows = rowsOf(tree, NO_FOLDS);
    expect(rows[0].node.id).toBe('setup');
    expect(rows[1].depth).toBe(0);
    expect(rows).toHaveLength(1 + log.length - tree.roots[0].children.length);
  });

  test('with rows selected, act on those alone', () => {
    const [first, second] = groups.filter((node) => node.kind === 'entry' && !node.parent);
    const selected = picked(picked(NO_FOLDS, first.id), second.id);
    expect(targetsOf(selected, groups)).toEqual([first.id, second.id]);
    const before = rowsOf(tree, selected);
    const folded = setFolded(selected, targetsOf(selected, groups), true);
    const gone = (node: typeof first): number => node.children.reduce((count, child) => count + 1 + gone(child), 0);
    expect(rowsOf(tree, folded)).toHaveLength(before.length - gone(first) - gone(second));
    expect(folded.selected).toEqual(selected.selected);
    expect(ids(rowsOf(tree, setFolded(folded, targetsOf(folded, groups), false)))).toEqual(ids(before));
  });

  test('with none selected, act on every group, Setup included', () => {
    expect(targetsOf(NO_FOLDS, groups)).toEqual(groups.map((node) => node.id));
    const folded = setFolded(NO_FOLDS, targetsOf(NO_FOLDS, groups), true);
    expect(rowsOf(tree, folded).every((row) => row.depth === 0)).toBe(true);
    const open = setFolded(folded, targetsOf(folded, groups), false);
    expect(rowsOf(tree, open)).toHaveLength(1 + log.length);
  });

  test('a row picked twice is not selected, and a chevron folds one row and opens it again', () => {
    expect(picked(picked(NO_FOLDS, 'e40'), 'e40').selected.size).toBe(0);
    const node = groups[5];
    const once: Folds = toggled(NO_FOLDS, node.id);
    expect(rowsOf(tree, once).length).toBeLessThan(rowsOf(tree, NO_FOLDS).length);
    expect(ids(rowsOf(tree, toggled(once, node.id)))).toEqual(ids(rowsOf(tree, NO_FOLDS)));
    expect(rowsOf(tree, toggled(NO_FOLDS, 'setup')).length).toBe(rowsOf(tree, NO_FOLDS).length + tree.roots[0].children.length);
  });

  test('a cursor folded away is marked by the nearest row above it that shows', () => {
    const deep = tree.bySeq.findLast((node) => node?.parent?.parent?.kind === 'entry')!;
    const outer = deep.parent!.parent!;
    const rows = rowsOf(tree, setFolded(NO_FOLDS, [deep.parent!.id], true));
    expect(rows[rowOf(tree, rows, deep.first)].node).toBe(deep.parent);
    const all = rowsOf(tree, setFolded(NO_FOLDS, targetsOf(NO_FOLDS, groups), true));
    let top = outer;
    while (top.parent) top = top.parent;
    expect(all[rowOf(tree, all, deep.first)].node).toBe(top);
  });
});

// Which rows of a watched log are folded and which are selected. Setup starts
// folded and every other row open, so each is held as what departs from that.

import { flatten, type Hidden, type LogTree, type Row, type TreeNode } from './tree.ts';

export interface Folds {
  /** The rows folded, but for Setup. */
  closed: ReadonlySet<string>;
  /** Setup, when it is open. */
  opened: ReadonlySet<string>;
  /** The rows **Fold** and **Unfold** act on. */
  selected: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();
const SETUP: ReadonlySet<string> = new Set(['setup']);

/** A log nobody has folded or selected in. */
export const NO_FOLDS: Folds = { closed: NONE, opened: NONE, selected: NONE };

/** The rows on show under these folds. */
export const rowsOf = (tree: LogTree, folds: Folds, hidden?: Hidden): Row[] => flatten(tree, folds.closed, folds.opened, hidden);

/** Every row with rows under it in the view, in log order, whatever is folded. */
export const groupsOf = (tree: LogTree, hidden?: Hidden): TreeNode[] =>
  flatten(tree, NONE, SETUP, hidden).flatMap((row) => (row.children > 0 ? [row.node] : []));

export const isFolded = (folds: Folds, id: string): boolean => (id === 'setup' ? !folds.opened.has(id) : folds.closed.has(id));

const flipped = (held: ReadonlySet<string>, id: string, has = !held.has(id)): ReadonlySet<string> => {
  const next = new Set(held);
  if (has) next.add(id);
  else next.delete(id);
  return next;
};

/** Folds or opens the rows named. */
export function setFolded(folds: Folds, ids: readonly string[], fold: boolean): Folds {
  const closed = new Set(folds.closed);
  let opened = folds.opened;
  for (const id of ids) {
    if (id === 'setup') opened = fold ? NONE : SETUP;
    else if (fold) closed.add(id);
    else closed.delete(id);
  }
  return { ...folds, closed, opened };
}

/** One row's chevron. */
export const toggled = (folds: Folds, id: string): Folds => setFolded(folds, [id], !isFolded(folds, id));

/** One row's select control. */
export const picked = (folds: Folds, id: string): Folds => ({ ...folds, selected: flipped(folds.selected, id) });

/** What **Fold** and **Unfold** act on: the selected rows, or every group when none is. */
export const targetsOf = (folds: Folds, groups: readonly TreeNode[]): string[] =>
  (folds.selected.size > 0 ? [...folds.selected] : groups.map((node) => node.id));

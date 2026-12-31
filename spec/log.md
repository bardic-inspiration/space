# Folding the log and the inspector

[Plan #98](https://github.com/bardic-inspiration/space/issues/98) · [Plan #25, phase 2](https://github.com/bardic-inspiration/space/issues/25) · `src/ui/RunPanel.tsx`, `src/ui/Decision.tsx`, `src/log/tree.ts`, `src/ui/studio.ts` · extend [Board view](../docs/studio.md#board-view) and [Inspecting a match](../docs/inspecting.md).

## The log

Every row that has rows under it, Setup included, has a **select** control of its own beside its chevron. Clicking the row still seeks, and the chevron still folds that one row. The log's header has **Fold** and **Unfold**. They act on the selected rows, or on every row with rows under it when none is selected, and on rows outside the viewport too. **Clear** drops the selection.

Folding never moves the cursor. When the row at the cursor is folded away, the nearest row above it that still shows is marked and scrolled to. The selection and the folds belong to one watched log: the match and a fork or second match beside it each keep their own, and stepping, closing the panel and opening it again keep them. They last for the page, and are written to no file.

## The inspector

Decision, Fork here, the debug overlay, the selected entity, the cell and Match are sections that each fold on their own. A folded section stays folded while stepping and when the selection changes. The Decision header stays in view while the inspector scrolls, with the seat, the agent and how many options there are. Its options and details scroll inside a bounded box. While options load, the sections below keep their place: a selected piece's fields don't move.

Run gives the board the full width while both panels are closed.

Every new control is reached with Tab and worked with Space or Enter, and says whether it is open (`aria-expanded`) or selected (`aria-checked`). The fork controls and the timeline keep working at 390 px and at desktop width.

**Design choice.** Why: a selection separate from the cursor lets a tester fold two fights out of a long replay without losing their place. Fold state lives in the store beside the watched log, because component state is lost each time the panel closes. Nothing here changes a record, variant hash or replay position (INV-1). The calls on where the controls sit were the planner's.

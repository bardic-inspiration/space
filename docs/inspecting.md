# Inspecting a match

What Run tells about a decision and a cell.

## A decision

The inspector names the seat, the agent (the entity that decides), what drives the seat, and each option with its score. Scores are what core's `explainChoice` gives for the behavior bound to the seat. A seat that plays at random has none.

An option may have ranges, such as how much to raise. It is listed once, with a value for each: the amount in the log for the option the match chose, else what the behavior would choose, else the least.

The debug overlay lists the calls each option made to core's grid host. A host knows only the grid, so the overlay lays over its answer what blocks movement and what a closed corner cuts off, as core does. A cut cell has a cross.

## Forks

A step that chooses an option holds its `intent`, its `params` and, for an option with ranges, `values`:

```yaml
steps:
  - choose: { intent: raise, params: {}, values: { to: 120 } }
```

A fork that chooses what its parent chose, amount included, gives its parent's log.

## A cell

A cell reads `(3, 4)` on a flat map and `(3, 4, 2)` on a map with levels, the third number being its level. It reads so in the log, the inspector, the overlay and as the pointer passes.

A square picked on the board of a map with levels is the highest cell of its column that blocks movement, or level 0 when none does. A referee's change to the ground is written with all three numbers. A heatmap counts by column.

The Map tab shows a map with levels and doesn't edit it. The Files tab edits its text. Dragging a creature there leaves it on its level.

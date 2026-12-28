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

## Compiled once

Compiling takes two steps. The first compiles the rules: the kit, ruleset, modules, extensions, behavior sets and content. The second loads the scenario on its map and binds its seats. The page, the session worker and each batch worker keep the rules of the last two rulesets, and the last few variants loaded against them. So editing a scenario, a map or a binding, or switching between scenarios that share their rules, compiles no rules.

A document is hashed once for as long as its text stands. The variant hash is taken over the hashes of the documents, the bindings and the core commit.

A worker is sent an input once per variant hash. A worker that has dropped it asks again.

While the page parses and compiles rules it doesn't hold, the top bar says "Loading the rules…".

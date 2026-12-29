# Spec: the board

How a map with levels is drawn and looked into is in [`docs/board.md`](../docs/board.md). Board heights are in cells, up from the bottom of level 0.

## The looks that ship

Plan: #33, task #40.

**What.** D&D and Pathfinder read as fights, in the log and on the board, and a batch of either measures what a designer asks first.

**Shape.** For `dnd-5e-2024` and `pathfinder-2e-slice`, a `default.yaml` look and a metrics file:

- **The board:** `size`, icons by role, side colors, dim when out of the fight, and an HP bar. D&D's layers get looks: difficult, stairs, ladder, water, bars, low walls, obscured, dark and ice. Effects mark a hit, a miss, a spell on its target or its area, and a save.
- **The log:** sections for rounds and turns. Sentences for the intents chosen, and the signals emitted, in seeds 1 to 3 of every scenario of the two rulesets, so that no entry of a kind seen ten times or more reads as raw fields. Signals that only wire rules together stay generic.
- **Metrics:** rounds, damage dealt and hits by side, creatures standing, and where creatures fell, as a heatmap.
- **`tests/looks.test.ts`** binds every shipped look and metrics file to its ruleset with no issue, whatever the ruleset.

**Not changing.** Nothing here reaches a match, a hash or a batch's play.

**Makes false.** Nothing in `docs/`.

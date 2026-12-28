# Spec: the board

On core's new rulesets with no work here, Pathfinder reads well. D&D is one red rectangle, because every level of the map is drawn on the ground and rock covers the pieces. Battleship, spades and gin rummy show an empty board, stud shows none, and both sides of a chess game are gray.

One level is one cell high. Board heights are in cells, up from the bottom of level 0.

## Maps with levels

Plan: #33, task #36.

**What.** A map with levels is drawn as ground that rises and falls, with each piece at its height, so that a D&D fight can be followed: who is on the ledge, who is in the pit, who is flying. All seven D&D scenarios have levels, from 1 to 8.

**Shape.**

- **Relief.** The cells that block movement are solid. Each column is drawn to the top of its solid cells, shaded by height, with an ink edge wherever it drops to a neighbor, heavier for a longer drop. A gap under a solid cell, as under a bridge, shows when the board is tilted.
- **Pieces stand at their level.** `BoardPoint` gains `h?: number`, the height of a thing's base. A piece above the top of its column has a badge with how many levels up it is. A piece under something solid is outlined through it, so none is ever lost.
- **Pieces fan out** when they share a cell on one level. On different levels of a column the higher is drawn over the lower, offset enough to see both.
- **Large creatures.** A token takes `size`, an expression for the cells it covers on a side, 1 when absent. Its `at` is the lowest corner. D&D's look gives `self.squares`.
- **Layers.** With no look, the map draws the layers a ruleset says are public: 12 of D&D's 28, the rest being its own bookkeeping. A value is drawn on the floor of its cell. A solid cell is not tinted unless the look gives its value a color. The legend lists the values on the map as it stands, not every value a layer may take.
- **A color for each side** with no look: a token takes the color of the kind's one field of type `seat`, whatever its name. Chess and draughts call it `owner`.

**Not changing.** A flat map's picture, `raise` included. Board coordinates and the square under a cell.

**Makes false.** [`docs/studio.md`](../docs/studio.md#board-view): "Square maps show zero-based coordinates" stays true, and "Continuous walls follow the footprint of raised cells" is for flat maps alone.

## Looking into a map

Plan: #33, task #37.

**What.** A tester looks at one level of a map: under a gallery, inside a crypt, at the floor a fight is on. Clicking, painting, and the drawing of effects and rule checks work at the right height.

**Shape.**

- **Level** in the board's tools, on a map with levels: All, or one of them. Choosing one cuts the map there: what is above is left out, and solid cells at that level are drawn as cut, in ink. Pieces above are left out and counted beside the control ("2 above").
- **Picking.** A click takes the nearest piece under the pointer, at its height, tilted or not. Otherwise it takes a cell: at the level chosen, or, with All, the cell that rests on the top of the column.
- A referee paints the cell a click picks.
- **At their height:** the selection ring, map marks, the debug overlay's host calls, and replay effects. A line joins two heights. A circle or a cone lies on its center's level. A heatmap lies on the top of each column.
- Following a match doesn't change the level. Selecting an entity from the log or the tray, on a level that is cut away, sets it to All.

It is a view control under `INV-1`.

**Makes false.** Nothing in `docs/`.

## Seas and shots

Plan: #33, task #38.

**What.** Battleship shows two seas side by side, each with one fleet and the shots that fell on it. Both fleets are placed on the same 36 squares, so on one board they would cover each other. A miss is recorded nowhere but in what the shooter was told, so an instrument can draw reports.

**Shape.** Two forms, and one key for a presentation file:

```yaml
format: 1
presentation: { ruleset: battleship, title: Two seas }
boards: { red: Red's sea, blue: Blue's sea }
instruments:
  sea: { form: map }
  fleet: { form: area, of: ship, cells: self.cells, board: self.owner, color: { by: owner }, dim: self.sunk }
  shots:
    form: mark
    report: shot
    at: at
    board: "agent.seat == 'red' ? 'blue' : 'red'"
    glyph: { by: hit, values: { "true": cross, "false": dot } }
```

- **`boards`** draws the map once for each entry, side by side with its title above. `board` on an instrument is an expression that gives a key. Without `board` an instrument is on every one. A key that isn't listed draws nothing and is an issue once.
- **`area`** covers the cells of a `list<cell>` with one outlined shape. A click on it selects the entity. With no look, a kind with one `list<cell>` field and no `cell` field gets one.
- **`mark`** draws a glyph for each report of a type that agents hold: `report` names the type, `at` the field that is its cell, and `glyph` a glyph, or one by a field's value. `agent` is the agent told, in `board` and `color`. The glyphs are `cross`, `dot` and `ring`.
- A cell picked on any of the boards is the same cell of the map, and the selection shows on all of them.
- Heatmaps, effects and the overlay draw on the first board, unless their entity is on another.

**Not changing.** A fork beside its parent is still two boards of the page, each with its seas.

**Makes false.** Nothing in `docs/`.

## Tables and pieces

Plan: #33, task #39.

**What.** The card games and the other board games can be followed without reading the log. Spades and gin rummy have maps with few places on them, and stud has none, so a look can bring its own table.

**Shape.**

- **`table`**, a container for a ruleset with no grid or no space: `{ form: table, size: [12, 8], places: { chair0: { at: [6, 0.5] } } }`. Its places add to the map's. Where both name one, the map's stands. `size` is needed only when there is no map.
- **Cards** may be face down with a count, for a list whose cards are nobody's to see, such as gin's stock: `count` in place of `cards`, with `back: true`.
- **Chess symbols** join the icons: `king`, `queen`, `rook`, `bishop`, `knight`, `pawn`, and `crown` for a draughts king.
- One look, `default.yaml`, for each of `chess`, `international-draughts`, `spades`, `gin-rummy` and `seven-card-stud`: the pieces or cards, whose turn or trick it is, scores where the game keeps them, a section for each hand, and sentences for the moves. `checkers` and `holdem` have theirs.

**Not changing.** Hidden cards are shown and marked when viewing Everything.

**Makes false.** Nothing in `docs/`.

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

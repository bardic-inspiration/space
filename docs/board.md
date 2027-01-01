# The board

How a map with levels is drawn, how pieces stand on it, how a map is drawn more than once, and how card tables and piece games are laid out. The rest of the board is in [`studio.md`](studio.md#board-view). A site that is not the Studio mounts the same board on a map and tokens of its own: [the board in a page of your own](package.md#the-board-in-a-page-of-your-own).

## Maps with levels

A map whose ruleset is vertical is drawn as ground that rises and falls. One level is one cell high, and heights count up from the bottom of level 0.

**Ground.** The cells that block movement are solid. Each column is drawn to the top of its highest solid cell. The highest ground is the lightest, in both themes. An ink edge marks where a column drops to a neighbor, and is wider for a longer drop. A gap under a solid cell, as under a bridge, shows when the board is tilted.

**Pieces** stand with their base at their level.

- One above the top of its column has a badge, such as `↑2`, for how many levels up it is, and a stem down to the ground.
- One under something solid, or under a larger piece, is outlined through it. So is any part of a piece that the ground hides when the board is tilted.
- Pieces that share a cell fan out in it. On different levels of a column they stay full size and are moved apart, the higher over the lower.
- A smaller piece on the cells of a larger one lies on top of it.

**Layers.** A value is drawn on the floor of its cell, and further values of that cell inside the first. A value that goes on up a column, as fog does, is drawn once, on its lowest floor. A solid cell takes a color only where the look gives its value one, mixed with the shade of its height. `raise` and `checker` are for flat maps, and do nothing here.

## At their height

The selection ring, map marks, replay effects, the debug overlay's host calls and the chips and cards placed on a cell are drawn at their cell's height. The ring round a selected token is as wide as the cells the token covers. A line joins two heights. A circle or a cone lies on its center's level. A heatmap lies on the top of each column. A point with no height of its own is taken to lie at the height most columns have.

## Looking into a map

The board's tools have **Level** on a map with levels: All, or one of them. Choosing one cuts the map there. What is above is left out, and solid cells at that level are drawn as cut, in ink. Pieces above are counted beside the control, such as "2 above". An effect or an overlay line that reaches above the level is left out whole.

Following a match doesn't change the level. Selecting an entity that stands above it, from the log for instance, sets it back to All. So does opening another variant, and so does changing the variant's scenario or map to one that doesn't have the level. A second board whose map lacks it, such as another variant's heatmap, is drawn whole. It is a view control: it changes no record, variant hash or replay position (INV-1).

**Picking.** A click takes the nearest piece under the pointer, at its height, tilted or not. Otherwise it takes a cell: the cell of the level chosen, or, with All, the cell that rests on the top of the column the line of sight meets. A referee paints the cell a click picks.

## Which layers and values are shown

Where a ruleset says which of its map layers are public, the map draws those, and a private one only if the look names it under `layers`. D&D has 28 layers, and 12 are public. A ruleset that marks none has all of them drawn.

The legend lists the values on the map at the cursor.

## Size and color of a piece

A token takes `size`, an expression for how many cells it covers on a side, 1 when absent. Its `at` is then its lowest corner, and a click on any of its cells picks it.

```yaml
instruments:
  creature: { form: token, of: creature, at: self.pos, size: self.squares }
```

With no look, a token takes the color of its kind's one field of type `seat`, whatever the field is called. Where a look colors only some values of a field, the others take colors from the palette that it has not used.

## Boards side by side

A presentation file's `boards` draws the map once for each entry, side by side, with its title above. Battleship has two seas, since both fleets are placed on the same squares:

```yaml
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

`board` on an instrument is an expression that gives a key of `boards`. Without it, the instrument is on every board. What has a key that isn't listed is not drawn, and the key is an issue once, when a state first gives it.

A cell picked on any board is the same cell of the map, and a selected cell shows on all of them. A selected entity shows where it lies. Heatmaps and effects are drawn on the first board, unless their entity is on another. So is the debug overlay, whose entity is the one that decides.

A fork beside its parent is two boards of the page, each with all of these.

## What can't be worked out

A look's expression is checked against the ruleset when the look is read, and one that names what isn't there is an issue. It can still fail on a particular state: before setup has written a global it reads, or on what one agent may know, where a field is hidden. Then its value is unknown and the rest of the board is drawn as usual.

An expression that fails once setup has run is noted below the board, once, with its place in the file, the entry and core's reason. A note is not an error: the variant runs. It may be a mistake that compiles, such as `[self.pos][1]`, or a value that is missing on that state. A failure before setup has finished is not noted, since a global that setup writes isn't there yet.

| Unknown | What is shown |
|---|---|
| A token's, chips' or cards' `at` | It has no place on the map, and goes to the Tray. |
| `cells`, `board`, `cards` or `count` | That instrument draws nothing for that entity. An unknown count is not zero. |
| `size`, `dim` | One cell; not faded. |
| A card's `rank`, `suit` or `text` | `?` on the card. |
| A tracked `value` or `max` | A dash; the value without a bar. |

On what one agent may know ([seeing as one agent](inspecting.md#seeing-as-one-agent)), what an instrument reads and the agent can't see is drawn as unknown, which is not the same as a value that is missing:

| Unseen | What is shown |
|---|---|
| `cards` or a cards' `count` | One card face down, with `?` on it. |
| A chips' `count` | An empty outline with `?`. |
| A field in a `label` or a place | `?`, so a place named by it isn't found. |
| A tracked `value` or `max` | `?`. |
| `at`, `cells`, `board`, `size`, `dim` | As in the table above. |

An entity the agent can't see is not drawn at all. A view raises no note about a look.

## Areas

`area` covers the cells of a `list<cell>` with one outlined shape, in its `color` and faded when `dim`. A click on any of its cells selects the entity, which is then outlined.

With no look, a kind with a `list<cell>` field and no `cell` field gets one. Of several such lists, it takes the one field with no default: a Battleship ship's `cells`, not its `hits`.

## Marks

`mark` draws a glyph for each report of one type that an agent holds, so that what is recorded only in what an agent was told can be seen. Rewinding takes marks away with the reports.

- `report` names the report type, and `at` its field that is a cell.
- `glyph` is `cross`, `dot` or `ring`, or one of them by the value of a field: `{ by, values }`. A report whose value has none is not drawn.
- `board` and `color` see the agent told as `agent`. Without `color`, a mark is in the theme's ink.

A click goes through a mark to what it lies on.

## Tables

`table` is the stage for a ruleset with no grid or no space, drawn as a map with no grid. Its places are a point, or a rectangle with `size`:

```yaml
instruments:
  table:
    form: table
    size: [16, 10]
    places: { chair0: { at: [3, 1.2] }, deck: { at: [4.3, 4.2], size: [1.4, 1.6], label: Deck } }
```

- Where the ruleset has a space, the table's places add to the map's. Where both name one, the map's position stands, and the table gives only its look. The table takes no `size`.
- Where it has none, `size` is needed.
- A table for a ruleset with a grid is an issue, and the map stands.
- A place whose `label` is empty, on a map or a table, is somewhere to put things and is not drawn.

## Cards face down

A `cards` instrument with `count`, an int, in place of `cards`, and `back: true`, draws one card face down with the number on it: a pile whose cards are nobody's to see, such as gin rummy's stock.

## Cards in sentences

A template's last step `face` writes a card, or a list of them, as rank and suit: `{params.card.face}` is `Q♠`. A card is a number of core's deck, 0 to 51, with rank `card / 4 + 2` and suit `card % 4`. Any other number writes nothing.

`{path | 'text'}` writes the text when the path gives nothing: no value, an empty list or an empty string, as the face of a number that is no card. Gin rummy's `barred` reads *barred from discard: Q♦* when the bar is set and *barred from discard: no card* when it is lifted, with `{value.face | 'no card'}`. `{flag ? 'text'}` writes the text when the value is true.

A sentence for a report that takes a field's face also tells the inspector that the field holds cards ([what agents are told](inspecting.md#what-agents-are-told)).

## Pieces and card games

The icons include chess's `king`, `queen`, `rook`, `bishop`, `knight` and `pawn`, and `crown` for a draughts king.

Chess, international draughts, spades, gin rummy and seven-card stud each ship a `default` look. Who is to act is a card beside them, except in draughts, whose state doesn't hold it: there, as everywhere, the [board's caption](studio.md#who-is-to-decide) says who is to decide. Hands a ruleset hides are shown and marked, as everything is.

## Art

What a look's [`art`](studio.md#art) names is drawn in place of the plain form, once its file is read. Until then, and for good when the file can't be read, the plain form is drawn, or nothing where the art was scenery.

- **A background** is stretched over its `cells`, or over the whole map. It lies on the ground and under what a layer paints, so rock, rough ground and a change to either still show. It covers the grid's lines: one that should keep them has them drawn in, or is partly clear.
- **Scenery** lies flat on what a layer paints, and under a heatmap and the pieces.
- **A piece** has its image in place of its counter's face, `size` cells wide for each cell of its footprint. The counter's rim stays, in the piece's color. A piece that is out, where the look dims it, has its image faded.
- **A piece's model** stands on its counter, on the middle of the piece's footprint. The counter stays whole, in the piece's color, so the side still shows and the piece still dims: a piece that is out has its counter flattened and its model see-through.
- **Scenery's model** stands on the surface of the square it covers, on its middle: on the ground of a flat map, and on a map with levels at the level `at` gives, or on top of its column. One above the level a map is cut at is left out, as a piece is.
- **A card** has its image over its whole face or back. The corner mark of a list hidden from some seats is drawn over it.

A model is fitted by its base: it is scaled, the same in every direction, until the longer side of the box around it, seen from above, is `size` cells, and it is as tall as that makes it. Its lowest point is on the surface it stands on, and the middle of its base is over the middle of its footprint, wherever the file has its origin. `turn` then turns it about that middle, clockwise as seen from above; the fit is taken before the turn, so a turn of 45 degrees can carry a square base's corners past its cells. A model stands still: an animation it carries never plays, and a board with models draws no frame while nothing changes.

An image is as wide as `size` and as tall as its own proportions make it. `anchor` is a point of it, `[0, 0]` its top left corner and `[1, 1]` its bottom right, and lies at the center of what the image stands for. What is clear in an image shows the board under it.

Selection, map marks, replay effects, a heatmap and the debug overlay are drawn over art. Cells and pieces are picked as without it, at any zoom: a click goes by the token's footprint and the card's outline, whatever the shape of the image or of the model. A model is not itself picked: a click on a tall one picks what lies on the ground under the pointer, and scenery is never picked.

Each board holds the images and models of the look it shows. Choosing another look or scenario, or closing the board, gives back every texture the look brought, every geometry and material its models brought, and what was painted for it. Closing a board also gives back its listeners and its WebGL context, and closing it twice does no harm. A counter that a frame drew while its piece's image was being read is given back when the image arrives, so a look holds the same textures however long its images take. `Board.textureCount` and `Board.geometryCount` are the renderer's own counts, for a test of that.

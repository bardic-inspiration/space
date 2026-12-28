# The board

How a map with levels is drawn, and how pieces stand on it. The rest of the board is in [`studio.md`](studio.md#board-view).

## Maps with levels

A map whose ruleset is vertical is drawn as ground that rises and falls. One level is one cell high, and heights count up from the bottom of level 0.

**Ground.** The cells that block movement are solid. Each column is drawn to the top of its highest solid cell. The highest ground is the lightest, in both themes. An ink edge marks where a column drops to a neighbor, and is wider for a longer drop. A gap under a solid cell, as under a bridge, shows when the board is tilted.

**Pieces** stand with their base at their level.

- One above the top of its column has a badge, such as `↑2`, for how many levels up it is, and a stem down to the ground.
- One under something solid, or under a larger piece, is outlined through it. So is any part of a piece that the ground hides when the board is tilted.
- Pieces that share a cell fan out in it. On different levels of a column they stay full size and are moved apart, the higher over the lower.
- A smaller piece on the cells of a larger one lies on top of it.

**Layers.** A value is drawn on the floor of its cell, and further values of that cell inside the first. A value that goes on up a column, as fog does, is drawn once, on its lowest floor. A solid cell takes a color only where the look gives its value one, mixed with the shade of its height. `raise` and `checker` are for flat maps, and do nothing here.

A point with no height of its own, such as a cell an effect names, is taken to lie at the height most columns have. The selection ring, map marks, heatmaps and the debug overlay are drawn at the bottom of the map, so higher ground hides them.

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

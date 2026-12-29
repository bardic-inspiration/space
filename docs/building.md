# Building scenarios

The Build mode's Entities tab: who stands in a scenario, and where. Each edit rewrites one node of the scenario's YAML and keeps the rest of the file. Editing a base variant first asks for a new variant's name.

## Adding from content

**Add from content** lists the entries of the loaded content documents by kind, with a filter by name and id.

- A chosen entry asks for what the scenario must give: the kind's fields that have no default and that the entry doesn't fill. For a D&D creature those are `seat`, `side` and `pos`. A click on the board sets the cell and adds `{ id, from, fields }`. Its id is the entry's, with a number when that is taken.
- An entry of a kind with no such cell is added with a button. A shared entry, such as a stat block, is added as `{ from }` alone: core takes no id and no fields for it.
- Choosing and filtering change no file, match record, variant hash or replay position (INV-1).

## The entities of a scenario

The tab lists what the scenario writes, whether or not core accepts it. Choosing one there, or its token, shows:

- For one placed `from` an entry, the entry's name, and its fields in three groups: those only the scenario gives, those it overrides, and those it inherits. Editing an inherited field writes an override. Taking it back, or typing the entry's own value, removes it from the text.
- What core refuses about it, such as a missing seat. A refused scenario is not compiled, so the board keeps the last one that was.
- Its links. Deleting an entity removes the links that name it, or a copy made for it (`<id>/<entry>`).

## Moving

Dragging a token writes the cell a [click there picks](board.md#looking-into-a-map) into its `cell` field: on a map with levels, the level too. A field of that type shows as numbers, `x`, `y` and `level`, and can be typed. With Alt held, a drop on a point place at that cell writes the place's name. A click that stays in its cell moves nothing.

On a map with levels, the Map tab says that the map is edited as text, and opens it in the Files tab.

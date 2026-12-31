# Building scenarios

The Build mode's Entities tab: who stands in a scenario, and where. Each edit rewrites one node of the scenario's YAML and keeps the rest of the file. Editing a base variant first asks for a new variant's name.

## Adding from content

**Add from content** lists the entries of the loaded content documents by kind, with a filter by name and id.

- A chosen entry asks for what the scenario must give: the kind's fields that have no default and that the entry doesn't fill. For a D&D creature those are `seat`, `side` and `pos`. A click on the board sets the cell and adds `{ id, from, fields }`. So do `x`, `y` and, on a map with levels, `level` typed into the form, and its button. Its id is the entry's, with a number when that is taken.
- An entry of a kind with no such cell is added with a button. A shared entry, such as a stat block, is added as `{ from }` alone: core takes no id and no fields for it.
- Choosing and filtering change no file, match record, variant hash or replay position (INV-1).

## The entities of a scenario

The tab lists what the scenario writes, whether or not core accepts it. Choosing one there, or its token, shows:

- For one placed `from` an entry, the entry's name, and its fields in three groups: those only the scenario gives, those it overrides, and those it inherits. Editing an inherited field writes an override. Taking it back, or typing the entry's own value, removes it from the text.
- What core refuses about it, such as a missing seat. A refused scenario is not compiled, so the board keeps the last one that was.
- In the inspector, its fields as they stand at the start, [as Run lists them](inspecting.md#an-entity): those worth reading, a filter and **All fields**. Neither changes a variant or its hash (INV-1).
- Its links. Deleting an entity removes the links that name it, or a copy made for it (`<id>/<entry>`).

## Where an entity may be put

Every cell it covers must be on the map and not solid: one cell, or for a larger creature the square the board draws it over, from its lowest corner. A cell typed or clicked that fails this is refused with a reason. One put above the chosen Level sets it back to All.

A piece whose look gives its kind no `size` covers one cell. Build checks that cell and says nothing about size, as for a draughts piece or a Pathfinder creature added with only its position.

Where the look gives a size, a creature being added is measured before the rest of it is filled in, such as its seat or side. A size that is known has its whole square checked from its lowest corner. One that still can't be worked out is different: Build checks the one cell, adds the entity if that cell is free, and a notice says that only the one cell was checked. A missing seat or side may still have core refuse the scenario, which is shown on the entity.

`placement` in `src/build/footing.ts` gives that answer, a refusal or a warning, to the Build form, to a drop on the board and to any other host of the board. A look says what an entity covers with `footprint`.

## Moving

Dragging a token moves its `cell` field as far as the cell dropped on is from the cell grabbed, so that a creature larger than one cell may be grabbed anywhere. At an edge of the map it stops with all of it still on the map. A [click](board.md#looking-into-a-map) says what both cells are. On a map with levels, how much higher or lower the one dropped on is, the entity goes too; where that would put it in the ground or off the map, it takes the level of the cell dropped on. Where it can't stand there either, it stays and the reason is shown. A field of that type shows as numbers, `x`, `y` and `level`, and can be typed. With Alt held, a drop on a point place at that cell writes the place's name. A click that stays in its cell moves nothing.

On a map with levels, the Map tab says that the map is edited as text, and opens it in the Files tab.

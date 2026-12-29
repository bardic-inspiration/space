# Spec: building scenarios

## Placing creatures from content

Plan: #33, task #44.

**What.** A tester adds a worg or a hero to a D&D scenario by picking it from the ruleset's content, and drags creatures about on a map with levels. Nearly every entity of the D&D scenarios is written `from` a content entry, which the Entities tab can neither add nor show.

**Shape.**

- **Add from content** lists the entries of the loaded content by kind, with a filter by name and id. It writes `{ id, from, fields }`, with an id made from the entry's and the fields the scenario must give: the kind's seat and side fields, and its one `cell` field, set by a click on the board.
- An entity with a `from` shows its entry's name, and the fields it overrides apart from those it inherits. Setting one back to the entry's value removes the override.
- A cell field is written `[x, y, z]` on a map with levels. A dragged creature lands in the cell [a click there picks](../docs/board.md#looking-into-a-map), and its level can be typed.
- Deleting an entity removes the links that name it, and core's refusals show on the entity, for these as for the rest.
- The Map tab says that a map with levels is edited as text, and opens it in the Files tab.

**Not changing.** Every edit still rewrites one node of the YAML and keeps the rest of the file.

**Makes false.** Nothing in `docs/`.

# Piece size in Build

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · [Space #78](https://github.com/bardic-inspiration/space/issues/78) · clarify [Where an entity may be put](../docs/building.md#where-an-entity-may-be-put).

A piece whose look specifies no size covers one cell. Build checks that cell and gives no size warning, including a draughts piece or Pathfinder creature with only a position. An explicit size that cannot yet be evaluated is different. Build checks one cell, adds the entity if that succeeds and warns that only one cell was checked. A known size uses the whole square from its lowest corner. The distinction is shared by the Build form and the board's placement diagnostics.

**Design choice.** Preserve the ability to finish a partially filled entity. A missing seat or side can still cause a separate Core refusal. Selecting a template does not edit a document or move the cursor (INV-1).

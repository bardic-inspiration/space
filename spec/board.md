# Spec: the board

Spades and gin rummy show an empty board, and stud shows none.

How a map with levels is drawn and looked into is in [`docs/board.md`](../docs/board.md). Board heights are in cells, up from the bottom of level 0.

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

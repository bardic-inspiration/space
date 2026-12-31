# The studio

What the studio shows and how presentation files configure it.

Space visualizes core matches for testing and demonstration. Run replays a
match and compares a fork with its parent. Build edits inputs and Analyze
compares batches of matches.

## Board view

The bundled examples open on The Citadel, a Pathfinder fight on its own map
([examples](examples.md)). A folder uses its own rulesets and variants. Run gives the board the
full width until the viewer opens the log or inspector. Selecting a piece or
cell opens inspection. Stepping to a decision also opens inspection. The timeline
stays available with either panel open. Build and Analyze keep their tools
beside the board or above it on a narrow screen.

Present board hides the interface except for the exit control. Playback
shortcuts remain active. Escape dismisses a menu, presentation or panel.

Square maps show zero-based coordinates with the origin at top left. A map
with levels is drawn as [relief](board.md#maps-with-levels). On a flat map,
continuous walls follow the footprint of raised cells. Neutral walls use the
theme’s ink for contrast. Patterns distinguish terrain. Fit and the zoom
buttons act on both boards in a comparison.

## Token symbols

A token instrument may supply an `icons` dictionary keyed by the rendered
label. A matching entry takes precedence over the fixed `icon`. Tokens without
either use the first two characters of their label. Hover and inspection keep
the full label or entity details available without printing text below each
piece.

## Replay effects

Run draws the last applied event on each board, including
when stepping or seeking. Each new seek replaces the previous effect.
Playback lets effects fade without waiting for them. Layers → Replay effects
switches them off on both boards without changing selection, diagnostics,
terrain, heatmaps or tracked values.

Stock effects use the following conventions in intent parameters and signal
arguments. Points are cell centers or the board positions of entity IDs.
A missing point skips only the geometry that needs it.

| Recorded data | Drawing |
|---|---|
| `source`, `from`, `actor` or `attacker` with `target`, `to` or `at` | A line between the two. An intent that names no source starts at the agent that decided it. A line indicates direction of play and makes no claim about a hit. |
| `at` alone | A point. |
| `trajectory` (ordered cells), or `projectile: true` with both endpoints | A moving marker on the recorded path or straight segment. |
| `cells`, or consecutive ground writes with the same cause | Fill just those cells through the cursor. |
| `center` and positive `radius` in board units | A circle. Include `toward` and `angle` (full width in degrees) for a cone. |
| `polygon` | Fill the ordered vertices. |
| `affected` (an entity or list of entities) | Ring each affected piece independently of the area. |
| A numeric field write caused by a matching pool signal (`<field>.lose` or `<field>.gain` with `target`) or to a directly tracked field | Ring the piece and show the signed difference once, using the actual write even if the signal requests more. |

## Tracked values and signal overrides

In `studio/presentation/dnd-5e-2024/default.yaml`, this
complete look keeps the default instruments. Reopen the project and choose
the default look. Remove `effects` to restore the stock line and keep the bar.

```yaml
format: 1
presentation: { ruleset: dnd-5e-2024 }
tracked:
  creature:
    default:
      - { label: HP, value: self.hp, max: self.hpMax, display: bar }
effects:
  signal:
    attack.hit: { kind: line, from: attacker, to: target, flash: true, color: "#d34f32" }
```

Each token kind can supply a `default` list. A list under `scenarios` keyed by
scenario ID replaces that default. A list under `entities` keyed by entity ID
takes precedence over both. An empty list hides the fields. Hover, focus or
inspect a token to read the fields below its name. Only entries with
`always: true` stay visible.

`value` and optional `max` are presentation expressions over `self` at the
cursor. Text accepts strings and numbers. A bar uses value divided by max,
or a fraction such as `double(self.hp) / double(self.hpMax)` if max is
omitted. Only the fill is clamped. A missing value shows a dash and an
unavailable or nonpositive maximum leaves the current value as text.

Signal overrides name arguments. Use `kind: point` or `entity` with `to`,
`line` or `projectile` with `from` and `to`, or `area` with `cells`. A line or
projectile can also `flash` its destination. A color alone restyles stock
geometry. Unknown signals and invalid references produce diagnostics.

## Art

An author makes images in other tools and names them in a presentation file,
under `art`. Space reads and draws them. Core still decides terrain,
occupancy and legal moves, and the forms still decide footprints and what a
click picks. Art changes no record, variant hash or replay position (INV-1).

```yaml
art:
  scenarios: [citadel]            # the scenarios this art is for
  background:                     # a flat map only
    image: art/citadel/floor.webp
    cells: [0, 0, 26, 14]         # x, y, width, height in cells; the whole map by default
  instruments:
    creature:                     # the name of a token instrument of this look
      image: art/hero.png
      size: 1                     # how wide it is drawn, in cells for each cell of footprint; 1 by default
      anchor: [0.5, 0.5]          # the point of the image that sits at the footprint's center
      by: self.role               # optional: an expression that picks from values
      values: { guard: { image: art/guard.png } }
      entities: { haldo: { image: art/haldo.png, size: 1.4 } }
    hand:                         # a cards instrument
      faces: "art/cards/{face}.png"
      back: art/cards/back.png
  scenery:
    - { image: art/rug.png, at: [4, 6], size: 3 }
```

- **Opting in.** Art is drawn only in the scenarios `scenarios` lists, by
  their ids, so two scenarios of one ruleset choose separately. Every other
  scenario gets the same look without its art. With no `scenarios` the art is
  drawn in none, and that is an issue.
- **Which art a piece gets:** its entry in `entities`, else the entry of
  `values` that `by` gives, else the instrument's own `image`, else the plain
  counter. An entry takes the instrument's `size` and `anchor` unless it gives
  its own.
- **Cards.** `faces` is one file for each face. `{face}` is the rank and the
  first letter of the suit, such as `QD` or `10S`, or the card's words where
  its face is text. `{card}` is what the list holds for the card, such as its
  number. A card face down draws `back`, or the plain back. The face of a card
  the viewer can't see is never read.
- **Scenery** covers the square of `size` cells whose lowest corner is the
  cell `at`. On a map with levels, `at` may give a level as a third number,
  and without one the image lies on top of its column.
- **Paths** are relative to the look file's folder,
  `studio/presentation/<ruleset>/`, and stay inside it: no `..`, no leading
  `/`, no URL. The extension gives the format: `.png`, `.jpg`, `.jpeg` or
  `.webp`.

**What goes wrong** is an issue on the look file, at the key, that names the
file: one that is missing, one that can't be read as an image, an extension
the board doesn't draw, a path outside the folder, a `background` on a map
with levels, or art for an instrument the look doesn't have or one that is
neither a token nor cards. That one piece, pile, background or scenery item
is drawn as it is without art, and the rest keep theirs. `art` is checked a
key at a time, so a mistake in it never costs the rest of the look.

[The board](board.md#art) says how an image lies on the board, and
[the project](project.md#art) when its file is read.

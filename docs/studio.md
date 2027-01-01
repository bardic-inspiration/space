# The studio

What the studio shows and how presentation files configure it.

Space visualizes core matches for testing and demonstration. Run replays a
match, compares a fork with its parent and watches two matches side by side.
Build edits inputs and Analyze compares batches of matches.

## Board view

The bundled examples open on The Citadel, a Pathfinder fight on its own map
([examples](examples.md)). A folder uses its own rulesets and variants. Run gives the board the
full width of the work area until the viewer opens the log or inspector. Selecting a piece or
cell opens inspection. Stepping to a decision also opens inspection. The timeline
stays available with either panel open. The log folds by selection, and the inspector's sections
fold on their own ([inspecting](inspecting.md#folding-the-log)). Build and Analyze keep their tools
beside the board or above it on a narrow screen.

Present board hides the interface except for the exit control. Playback
shortcuts remain active. Escape dismisses a menu, presentation or panel.

Square maps show zero-based coordinates with the origin at top left. A map
with levels is drawn as [relief](board.md#maps-with-levels). On a flat map,
continuous walls follow the footprint of raised cells. Neutral walls use the
theme’s ink for contrast. Patterns distinguish terrain. Fit and the zoom
buttons act on both boards in a comparison.

## Who is to decide

Each board in Run names who is to decide, in its caption: **To decide:** and the agent's label and seat, after a dot in the seat's color where the look or the default colors by seat. It is the agent of the decision at that board's cursor or the next after it, read from the log (`decidingAt` in `src/log/cursor.ts`). So it shows in every game and with no look, draughts included, whose state doesn't say whose turn it is. Past the last decision the caption reads how the match ended, *Ended: result win, winner white*, and names no agent. With a fork open each board reads its own log at its own cursor, after **Fork** or **Parent**. With [a second match](#two-matches-side-by-side) open, each reads its own after the match's name.

A look's own turn instruments stay as they are, beside it. In [a view](inspecting.md#seeing-as-one-agent), the caption names the agent only when the viewer sees it, and reads `?` otherwise. **The one deciding** in View as follows the same agent, on the board in focus, and keeps its own rule past the last decision. With two boards, both are drawn as that one agent sees them: the other board's caption can name a different agent to decide, and it is not drawn as that one. Where the agent isn't live on the other board, that board shows everything and its caption says so, after who is to decide: *worg is not live here: showing everything*.

The caption changes no record, variant hash or replay position (INV-1).

## Two matches side by side

A tester watches a second match beside the first without making a fork: another seed, or the same seed under another variant of the project. So two seeds of one fight can be compared, and one seed of a fight before and after an edit.

**Choosing the two.** In Run, the match menu's **Beside** takes a seed and a variant of the ruleset in hand, the open one unless another is picked. In Analyze, each record's row in the table and in Outliers has **Beside**, which puts that seed of that run's variant beside the match being watched and goes to Run. The first match stays as it is, at its cursor. Opened with a fork in focus, that is the entry the parent's board showed, which past the fork point is not the fork's own; **Close the fork** leaves the first match there too.

A batch row is opened under the same checks as [opening it alone](#batch-history), and one more: the run's variant must still resolve to the hash it was played on, the core must be the same, and the regenerated log must hash to the record's `logHash`. A row that fails one is refused with the reason, and so is a variant that is gone or has errors, and a match of another ruleset, which shares no decisions to step by. A refusal leaves what is on the boards as it was.

The store holds the second match as `beside`, apart from a fork's `branch` (`src/ui/studio.ts`). It carries its own variant, compile, look and log, so each board draws its own map, and the inspector reads its decisions against its own variant. A fork and a second match are not open together: two boards are the most a phone shows, so opening one closes the other, and a notice says so. A fork leaves the first match; with the second in focus, **Fork here** says so. Playing the first match again, or choosing another variant, closes the second. **Close match 2**, under the transport, closes it and leaves the first at its cursor; pressed while another second match is still being opened, it drops that one too, and nothing is left playing.

**Reading them.** The first match keeps the left board, or the top one on a narrow screen, and the second the other. On a phone held upright with the log or the inspector open, the two boards stand side by side again and take two thirds of the height, so that neither is a sliver; each caption wraps to keep its seed and hash. A notice or an error shown there is held to two lines: a longer one is scrolled to its end, a shadow along the strip's lower edge says there is more, and **Dismiss** stands beside the text, in sight wherever it is scrolled to. The tools and the transport give up their padding for the strip, so at 390 by 844 each board keeps 160 px of height and its map 120 under a notice, as without one. Each caption names its match by number, variant title, seed and log hash, before who is to decide on its own log. Each board shows the state a standalone replay of its match gives at its cursor.

**Focus.** One match is in focus: the log, the inspector, the transport, the timeline and the keys follow it, and its board is outlined. A click on the other board, or **Match 1** and **Match 2** under the transport, focuses the other. Changing focus moves neither board.

**Stepping.** **Together**, the default, keeps the two at the same decision: when the focused match stands before its `n`th decision, so does the other (`sameDecision` in `src/log/compare.ts`). A match with fewer decisions waits at its end, and its caption says it has ended. With **Together** off each match has its own cursor, and the transport and the keys step the focused one alone. Turning it back on brings the other to the focused one's decision. The timeline draws the focused log, and a ring marks where the other stands on it: the decision of the same number. Beside the controls, the other match's own event count is spelled out.

**First difference** puts both cursors at the first event, after the seed, at which the two logs differ, compared as core wrote them (`firstDifference`). If one log is the start of the other, that is the end of the shorter. If they are the same, a notice says so and nothing moves.

Fit, zoom, tilt and level act on both boards, as with a fork. Nothing here changes a record, a variant hash or the first match's replay position (INV-1).

Decisions are what two unrelated matches share, and the fork viewer already lines up on them. Events line up only until the logs part, which is what **First difference** finds.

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

## Batch history

**Run** in Analyze always starts a new batch, in a folder of its own:
`studio/batches/<ruleset>/<variant>/run-<uuid>/`. The folder's path is the
run's name. Two runs of the same range and variant stay two runs, and both
are there when the folder is opened again. A new run plays every seed, takes
nothing from another run and never lands on a folder that exists. The bundled
examples are held in memory, so their runs last only for the page. A legacy
`<hash>/` folder beside them is read the same way.

Each folder holds a format-1 `batch.yaml` and a `records.jsonl` with one line
per seed, in seed order ([`batches.ts`](../src/analyze/batches.ts)). `ran` in
`batch.yaml` is when the run started, in UTC. The clock and the UUID are in no
record and no hash, so the same range of the same variant gives the same
`records.jsonl` in each run.

The list tells runs apart by variant, the first eight characters of the UUID
(a legacy folder's hash), the start time, the inclusive range, how many seeds
are recorded, how many of those failed, and whether the run is partial,
complete or running. A legacy run that never noted its start says `time
unknown`. A run is partial while it holds fewer seeds than its range.
Selecting runs compares them by path, and wherever two are read together each
is named with its short ID.

A row of the table opens its seed in Run only when the run's variant still
resolves to the hash the record was played on and the core is the same. The
regenerated log is then checked against the record's `logHash`. Otherwise the
row is refused with the reason, and the match on the board stays. A failed
seed is a record: it shows as `failed`, counts as recorded, and a click shows
its error.

### Resume

Cancel keeps the records that came in and the range that was asked for.
**Resume** on a partial run plays only the seeds that run has no record for,
into that run. Earlier lines are kept, a failed seed is not played again, and
the result is the file an uninterrupted run gives. When it started doesn't
change.

The variant, the core commit, the metrics and the records are checked when
Resume is pressed. A run is not resumed, and says why, when:

- its variant is gone, has errors or no longer resolves to its hash;
- it was played on another core;
- the metrics changed;
- `records.jsonl` has a line that can't be read, a seed twice, a seed outside
  the range or a record of another variant.

Such a run stays readable, and its name carries `stale` in comparisons. A
heatmap is drawn over the run's own variant's map, so a run whose variant
changed is not drawn at all. A run stale only by its metrics is drawn and
marked.

### Delete

**Delete** asks with the run's name and path. Declining changes nothing.
Confirming removes that run's folder, its selection and its heatmap, and no
other run. The folder is asked first: if it refuses, the error is shown and
the run stays listed, selected and held.

A run that is playing is refused. So is any path that isn't
`studio/batches/<ruleset>/<variant>/<name>` with a `batch.yaml` that reads,
and any folder with another run inside it.

A run the folder refuses to take is shown with an error that says it lasts
only for the page.

## Art

An author makes images and 3D models in other tools and names them in a
presentation file, under `art`. Space reads and draws them. Core still decides terrain,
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
      entities:
        haldo: { image: art/haldo.png, size: 1.4 }
        varn: { model: art/varn.glb, size: 0.6, turn: 90 }   # a model in place of an image
    hand:                         # a cards instrument
      faces: "art/cards/{face}.png"
      back: art/cards/back.png
  scenery:
    - { image: art/rug.png, at: [4, 6], size: 3 }
    - { model: art/tower.gltf, at: [3, 4, 0], size: 2, turn: 90 }
```

- **Opting in.** Art is drawn only in the scenarios `scenarios` lists, by
  their ids, so two scenarios of one ruleset choose separately. Every other
  scenario gets the same look without its art. With no `scenarios` the art is
  drawn in none, and that is an issue.
- **Which art a piece gets:** its entry in `entities`, else the entry of
  `values` that `by` gives, else the instrument's own `image` or `model`, else
  the plain counter. An entry takes the instrument's `size`, `anchor` and
  `turn` unless it gives its own.
- **Cards.** `faces` is one file for each face. `{face}` is the rank and the
  first letter of the suit, such as `QD` or `10S`, or the card's words where
  its face is text. `{card}` is what the list holds for the card, such as its
  number. A card face down draws `back`, or the plain back. The face of a card
  the viewer can't see is never read.
- **Scenery** covers the square of `size` cells whose lowest corner is the
  cell `at`. On a map with levels, `at` may give a level as a third number,
  and without one it lies or stands on top of its column.
- **A model** is named by `model` where an image is named by `image`, on a
  piece or as scenery: an entry has one or the other. `size` is how many cells
  its base is fitted to, for each cell of a piece's footprint, and `turn` is
  degrees clockwise as seen from above. A model has no `anchor`, an image no
  `turn`, and a background and cards take no model. [Models](#models) says
  what each format reads.
- **Paths** are relative to the look file's folder,
  `studio/presentation/<ruleset>/`, and stay inside it: no `..`, no leading
  `/`, no URL. The extension gives the format: `.png`, `.jpg`, `.jpeg` or
  `.webp` for an image, and `.glb`, `.gltf` or `.obj` for a model.

**What goes wrong** is an issue on the look file, at the key, that names the
file: one that is missing, one that can't be read as an image or as a model,
an extension the board doesn't draw, a path outside the folder, a model whose
companion file is missing, unreadable, named by URL or outside the folder, a
`background` on a map with levels, or art for an instrument the look doesn't
have or one that is neither a token nor cards. That one piece, pile,
background or scenery item is drawn as it is without art, and the rest keep
theirs: a piece falls back to its plain counter, and scenery is left out. `art` is checked a
key at a time, so a mistake in it never costs the rest of the look.

[The board](board.md#art) says how an image lies on the board and how a model
stands on it, and [the project](project.md#art) when a file is read.

### Models

Three formats, all static. A model stands as its file first has it: an
animation it carries never plays, and its lights and cameras are left out.
Up is +Y, which is what glTF fixes and what most tools write to an `.obj`.
The model's own units don't matter, since its base is fitted to `size`.

| Format | Export with | Reads beside it |
|---|---|---|
| `.glb` | glTF Binary, +Y up, no compression | Nothing: buffers and textures are inside it. |
| `.gltf` | glTF Separate or glTF Embedded, +Y up, no compression | Each buffer (`.bin`) and each texture its `uri`s name, or none where they are written into the file as `data:` URIs. |
| `.obj` | Wavefront OBJ with materials, triangles or quads, +Y up, normals and UVs written | The `.mtl` its `mtllib` line names, and each texture that names with `map_Kd` and the like. An `.obj` with no `mtllib` is drawn plain white. |

- **Companion files** are found from the model's own folder and stay inside
  the look's folder: `stone.png`, `textures/stone.png` and `../shared/stone.png`
  are read, and a URL or a path that leaves the look's folder is refused, with
  an issue that names it. A texture is any picture the browser reads; PNG,
  JPEG and WebP are the ones the tests cover.
- **Not read:** Draco and Meshopt compression and KTX2 textures, which need
  decoders the site doesn't carry. A model that requires one is an issue, as
  a corrupt file is. Export without them.
- **In Blender,** for a `.glb` or `.gltf`: File, Export, glTF 2.0, with
  Format set to glTF Binary or glTF Separate, "+Y Up" on, and Compression
  off. For an `.obj`: File, Export, Wavefront, with Forward Axis -Z, Up
  Axis Y, and Materials, UV Coordinates and Normals on. Keep the `.mtl` and
  the textures beside the `.obj`, and check that the `.mtl` names each
  texture by a relative path, since some tools write the path it had on the
  author's disk.
- **Light.** Models are lit by the board's own light, which is bright and
  even, so a pale material reads paler than in the tool that made it.

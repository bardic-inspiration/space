# The studio

What the studio shows and how presentation files configure it.

Space visualizes core matches for testing and demonstration. Run replays a
match and compares a fork with its parent. Build edits inputs and Analyze
compares batches of matches.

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

Each board in Run names who is to decide, in its caption: **To decide:** and the agent's label and seat, after a dot in the seat's color where the look or the default colors by seat. It is the agent of the decision at that board's cursor or the next after it, read from the log (`decidingAt` in `src/log/cursor.ts`). So it shows in every game and with no look, draughts included, whose state doesn't say whose turn it is. Past the last decision the caption reads how the match ended, *Ended: result win, winner white*, and names no agent. With a fork open each board reads its own log at its own cursor, after **Fork** or **Parent**.

A look's own turn instruments stay as they are, beside it. In [a view](inspecting.md#seeing-as-one-agent), the caption names the agent only when the viewer sees it, and reads `?` otherwise. **The one deciding** in View as follows the same agent, and keeps its own rule past the last decision.

The caption changes no record, variant hash or replay position (INV-1).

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

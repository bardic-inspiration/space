# Spatial Test Studio — Specification

`status: draft`

<!-- TEMPLATE: status is one of
- draft    — being written; nothing is built from it yet.
- building — the initial build plan is open; the spec isn't yet true of main.
- current  — true of main, except sections marked `Planned (#N):`, where #N
             is the plan issue building them.

Right-size this spec: keep the parts the project needs and delete the rest. A
small tool's spec can fit on a page. How to write and use it:
docs/spec-driven-development.md. -->

The source of truth for **what to build**. Written in the present tense: it
describes the system as it is on `main`, except where marked `Planned`. Its
history is in git (`git log -- SPEC.md`), not in this file.

## Purpose & non-goals

Space visualizes core matches for testing and demonstration. Run replays a
match and compares a fork with its parent. Build edits inputs and Analyze
compares batches of matches.

## Invariants

- **INV-1 — Presentation is independent of play.** Changing a look or a view
  control preserves the match record, variant hash and replay position.

## Behavior

### Board view

The bundled examples open on The Citadel, a Pack ambush variant with its own
map. A folder uses its own rulesets and variants. Run gives the board the
full width until the viewer opens the log or inspector. Selecting a piece or
cell opens inspection. Stepping to a decision also opens inspection. The timeline
stays available with either panel open. Build and Analyze keep their tools
beside the board or above it on a narrow screen.

Present board hides the interface except for the exit control. Playback
shortcuts remain active. Escape dismisses a menu, presentation or panel.

Square maps show zero-based coordinates with the origin at top left.
Continuous walls follow the footprint of raised cells. Neutral walls use the
theme’s ink for contrast. Patterns distinguish terrain. Fit and the zoom
buttons act on both boards in a comparison.

### Token symbols

A token instrument may supply an `icons` dictionary keyed by the rendered
label. A matching entry takes precedence over the fixed `icon`. Tokens without
either use the first two characters of their label. Hover and inspection keep
the full label or entity details available without printing text below each
piece.

### Replay effects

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
| `source`, `from`, `actor` or `attacker` with `target`, `to` or `at` | A line between the two. An intent with a target can also name its acting entity by kind, as in Junkyard's `bot`. A line indicates direction of play and makes no claim about a hit. |
| `at` alone | A point. |
| `trajectory` (ordered cells), or `projectile: true` with both endpoints | A moving marker on the recorded path or straight segment. |
| `cells`, or consecutive ground writes with the same cause | Fill just those cells through the cursor. |
| `center` and positive `radius` in board units | A circle. Include `toward` and `angle` (full width in degrees) for a cone. |
| `polygon` | Fill the ordered vertices. |
| `affected` (an entity or list of entities) | Ring each affected piece independently of the area. |
| A numeric field write caused by a matching pool signal (`<field>.lose` or `<field>.gain` with `target`) or to a directly tracked field | Ring the piece and show the signed difference once, using the actual write even if the signal requests more. |

### Tracked values and signal overrides

In `studio/presentation/dnd-5e-2024-slice/default.yaml`, this
complete look keeps the default instruments. Reopen the project and choose
the default look. Remove `effects` to restore the stock line and keep the bar.

```yaml
format: 1
presentation: { ruleset: dnd-5e-2024-slice }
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

## Quality bars

<!-- TEMPLATE: budgets as numbers — latency, size, supported platforms,
security posture. -->

## Open questions

Undecided, and **not contract** — don't build against these; resolve one by
editing the spec, then delete it here.

- None yet.

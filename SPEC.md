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
  control preserves the match record and variant hash.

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

## Quality bars

<!-- TEMPLATE: budgets as numbers — latency, size, supported platforms,
security posture. -->

## Open questions

Undecided, and **not contract** — don't build against these; resolve one by
editing the spec, then delete it here.

- None yet.

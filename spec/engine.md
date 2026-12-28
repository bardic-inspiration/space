# Spec: the engine

Space runs on core's `main` at [`d9de106`](https://github.com/bardic-inspiration/core/commit/d9de106239b048b525c7217ceea5d114017ab8b7), which holds the v3.0.0 build, unreleased: eleven rulesets in format 4, D&D 5e and Pathfinder 2e among them. It ran on `63ab4e2`, from before v1.0.0, with four rulesets.

A throwaway port at that commit measured what follows, on four cores with seed 1. The port played 14 of the 18 shipped scenarios in Chromium. Thirteen gave the `logHash` core records, and the last did once it had every behavior set.

| Measured | D&D 5e | The other ten rulesets |
|---|---|---|
| Parsing the YAML | 1.7 s | small |
| Compiling rules and behaviors | 1.6 s | 25 ms or less |
| One match | 0.2 to 3.9 s | 30 ms to 1.3 s |
| Log entries | 584 to 5,738 | 124 to 9,995 |

## Where core comes from

Plan: #33, task #34.

**What.** Core is an npm dependency on GitHub's tarball of one commit. A git dependency no longer works: npm packs one by its `files` list, and core's leaves out its source, its rulesets and its recorded matches, all of which Space reads. A remote tarball is unpacked whole. The npm package holds v2.0.0 and no rulesets.

**Shape.**

- `package.json`: `"@bardic-inspiration/core": "https://codeload.github.com/bardic-inspiration/core/tar.gz/<full commit>"`. `rpg-core` goes.
- The alias `core/*` means `node_modules/@bardic-inspiration/core/*`, in `tsconfig.json` (`paths`) and `vite.config.ts` (`resolve.alias`). Source is imported as `core/src/index.ts`, past the package's closed `exports`.
- `src/core.ts` stays the one door for `src/`, core's internals included. `tests/` may import core directly.
- `CORE_COMMIT` is the commit in the dependency's URL.
- The rewrite of ssh to https goes from CI, `.agents/kit.json`, `README.md` and `AGENTS.md`, with `CORE_READ_TOKEN`. Dependabot ignores the new name.

Why not a submodule: every checkout, the gate's worktrees included, would need a second command, where `npm ci` is one. The lockfile's `integrity` holds the tarball to what was tested. If GitHub ever repacks it, `npm ci` fails loudly and a reinstall mends it.

**Not changing.** The commit is part of every variant hash. Bumping core is done by hand, on its own.

**Makes false.** [`AGENTS.md`](../AGENTS.md#commands) and [`README.md`](../README.md#install-and-run): the git dependency and its ssh. The comments in `vite.config.ts` that core builds validators with `new Function` (Space's own `ajv` does, so the policy stays).

## What a project holds

Plan: #33, task #34.

**What.** A project reads the two folders core's rulesets gained: `modules/`, which a ruleset is split into, and `content/`, the creatures, spells and items a scenario places from.

**Shape.**

- `RunInput` gains `modules: unknown[]`, those the ruleset lists, in its order, and `content: unknown[]`.
- Content documents and behavior sets that name `extensions` are used when the variant has all of them.
- A variant with no `behaviors` gets every set that applies: `default` first, then the rest by name, as core's `loadProject` does. A variant that lists some gets those alone. It was `default` alone, with which `sunken-crypt` plays a different match from the one core recorded.
- A variant may shadow a module or a content document, as it does any other. The Files tab lists them.
- An issue in one is placed on its file and line. Core names a module's by index or id (`modules.3…`, `modules.combat…`), and content's by index.

**Not changing.** Format 1 of Space's own documents. The layout under `studio/`.

A folder in core's older formats is not migrated: core refuses each document by name, and Space shows that. Why: Space has never been released, and core reads one format.

**Makes false.** Nothing in `docs/`.

## Playing a match

Plan: #33, task #34.

**What.** Space plays, explains, forks and replays with core's current calls.

**Shape.**

- **No host of Space's own.** `src/host/studioHost.ts` goes, and core uses its reference host. Core now owns blocking, corners and layers, and asks a host only for grid geometry, so a second one could only agree or be wrong.
- `DecisionInfo` gains `agent`, the entity that decides. Its scores come from `match.explainChoice(behavior)`. `match.scores` is not used, because core's plan 464 removes it.
- A fork's `choose` step gains `values?: Record<string, number>`, for an option with ranges, such as how much to raise. Existing forks stay valid.
- `RuleError` takes a code.

**Not changing.** Snapshots every 32 decisions. That a fork choosing what its parent chose gives the parent's log.

**Makes false.** Nothing in `docs/`.

## A cell's level

Plan: #33, task #34.

**What.** A cell on a map with levels has a `z`, and nothing in Space drops it. Every shipped D&D map has levels. The board draws them in [Maps with levels](board.md#maps-with-levels).

**Shape.**

- `Cell` in `src/core.ts` is `{ x: number; y: number; z?: number }`. The selection, the board's pointer, marks and the overlay hold one.
- A cell reads `(3, 4)` on a flat map and `(3, 4, 2)` on one with levels, in the log, the inspector and hover text.
- The inspector matches a cell on all its coordinates. With no `z` on a map with levels, it shows the highest cell of the column that blocks movement, or level 0.
- A referee's change is written `at: [x, y, z]` on a map with levels.
- A heatmap counts by column: its keys stay `"x,y"`.
- The map tab shows a map with levels and doesn't edit it.

**Makes false.** Nothing in `docs/`.

## The examples that ship

Plan: #33, task #34.

**What.** The bundled examples follow core's rulesets. `dnd-5e-2024-slice` is gone from core, and `dnd-5e-2024` takes its place.

**Shape.**

- Space opens on **The Citadel**, now a variant of `pathfinder-2e-slice`'s `roadside` with a scenario of its own that stands five creatures in it. Why Pathfinder: it opens in under a second, where D&D takes four or five, and its maps are flat, as the Citadel is.
- `pack-hunters` and `open-field` move to `dnd-5e-2024`. `dagger-duel` goes, because its behavior set scores intents that no longer exist.
- `dnd-5e-2024`'s look keeps the names, side colors, HP bar and hit and miss effects. [The looks that ship](board.md#the-looks-that-ship) adds the rest.
- `junkyard`'s metrics use its new names: `machine`, `machine.built`, `machine.collapsed`.

The choice of opening example was the spec author's.

**Makes false.** [`docs/studio.md`](../docs/studio.md#board-view): "The Citadel, a Pack ambush variant", and the YAML example's ruleset.

## What the tests replay

Plan: #33, task #34.

**What.** Core records 720 matches, seeds 1 to 40 of 18 scenarios. Replaying D&D's 280 takes about nine minutes on one core, so the gate replays part of them and a command replays all.

**Shape.**

- `npm run validate` replays all 440 records of the other ten rulesets, and seeds 1 to 3 of D&D's seven scenarios.
- `npm run parity` replays all 720, across processes. Whoever bumps core runs it and puts the result in the PR.
- The sample is one function in `tests/helpers.ts`, which every test of recorded matches uses.
- A test about a ruleset that has gone keeps its claim and moves to one that shows it. The PR lists each test that moved, and each claim that no shipped ruleset can show.

Why it is not a weaker check: the old suite replayed 240 records, and this replays 461. What it proves is that Space plays as core does. Core's own gate proves the rest.

**Makes false.** [`docs/testing.md`](../docs/testing.md#layout): the layout, which gains `parity`.

## Notices

Plan: #33, task #34.

**What.** The Pathfinder slice is under the ORC License, which asks for its notice wherever the material goes, and the built site carries it.

**Shape.** `README.md`'s License section names both licensed rulesets. The build copies core's `NOTICE.md` into `dist/`, and the match menu links to it.

**Not changing.** Space's own license.

**Makes false.** [`README.md`](../README.md#license): that only 5e's examples are under another license, and "SRD 5.2" for 5.2.1.

## Rules compiled once

Plan: #33, task #41.

**What.** A ruleset is compiled once, and a change to a scenario, a map or a binding reuses it. Someone placing creatures in a D&D scenario doesn't wait for 60,000 lines of rules after each move.

**Shape.**

- `compileInput` is two steps. `compileRules` takes the kit, ruleset, modules, extensions, behavior sets and content, and gives the registry, behaviors and content library. `loadScenario` gives the rest.
- `rulesHash(input)` names the first step's documents. The page, the session worker and each batch worker keep the last two compiled rules by it, beside the inputs they keep now.
- A document is hashed once for as long as its text stands, so an edit hashes only what it changed.
- The page sends a session worker its input once per hash, and again when the worker answers `need-input`, as batch workers already work.
- While the page parses and compiles rules it doesn't hold, the match menu says "Loading the rules…", painted before the work starts.

**Not changing.** What a variant hash covers, though its value changes with the core commit as it always has. That a compile error leaves the last good match on the board.

**Makes false.** Nothing in `docs/`.

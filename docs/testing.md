# Testing

How the tests are laid out, and the rules they follow. Commands are in [`AGENTS.md`](../AGENTS.md).

## Layout

Vitest, with its projects declared in [`vite.config.ts`](../vite.config.ts):

- **`unit`:** `tests/*.test.ts`, run in Node.
- **`browser`:** `tests/browser/*.test.ts`, which drive the built site in headless Chromium through Playwright, so they need `npm run build` first (`npm run validate` does it). They leave screenshots in `tests/browser/shots/`, which is not committed. Each file opens a site and a page of its own with `openSite` from `tests/browser/site.ts`, and the files run one at a time, because some of them measure speed.
- **`consumer`:** `tests/consumer/`, run by `npm run test:consumer` after `npm run pack:space`. It installs the packed engine and board in [a second host](package.md#the-second-host) outside the checkout, with npm, so it needs the registry or a warm npm cache. Its board tests need WebGL, which headless Chromium draws in software. It also writes [the rehearsal's report](#the-report).
- **`parity-1`, `parity-2` and so on:** `tests/parity/`, run by `npm run parity` alone, once per core of the machine. Each run takes its share of the seeds.

Shared helpers are in `tests/helpers.ts`. Fixtures are the bundled examples under `examples/studio/` and core's own rulesets and recorded matches, read from the pinned dependency. `tests/replay.test.ts` also reads the YAML example in [`studio.md`](studio.md).

**Recorded matches.** Core records 720 matches: seeds 1 to 40 of its 18 scenarios. A test of recorded matches in the gate takes them from `sampledMatches`, which has 461: every one of the ten smaller rulesets, and D&D's seeds 1 to 3. D&D's other 259 take minutes, and `npm run parity` replays them with the rest. Core's own gate proves that core plays right; these prove that Space plays as core does.

The v1 tests are grouped by milestone (`m0`–`m3`). New tests mirror the source structure.

## What CI runs

A PR runs the tests that its changes can reach:

| Job | Runs | When |
|---|---|---|
| `types` | `tsc --noEmit` | On every PR that isn't docs-only. |
| `unit` | The unit tests that import a changed file, directly or through other files (`vitest --changed`). | The same. |
| `browser` | Every browser test: each drives the whole site, so any change to the site can reach any of them. | When the PR touches the `site` group in [`.agents/kit.json`](../.agents/kit.json). |
| `consumer` | `npm run pack:space`, then the second host's tests. | The same as `browser`. |
| `gate` | Nothing: it is red unless the jobs above passed or weren't needed. | The same as `types`. |

A docs-only PR runs none of them. The docs a test reads don't count as docs, and `kit.json` lists them under `docs.except`. A push to `main` runs every test, and so does `npm run validate`.

A change to core's pin, the packages, the examples or the Vite, TypeScript or CI settings runs every unit test: `forceRerunTriggers` in `vite.config.ts` lists them. A test that reads any other file by path must import it too, or a change to that file wouldn't run it. `tests/selection.test.ts` checks this for paths written as `new URL('../…')`.

`npx vitest list --project unit --filesOnly --changed origin/main` prints the unit test files a branch would run.

`unit` and `browser` are split over machines by `--shard`, a file at a time, so the longest file sets the least time a full run takes.

## The release rehearsal

What the owner runs to decide whether a build can be handed to another site. A candidate is the working Studio site and **one** packed tarball with all three entries, both built from one commit. Nothing is published, tagged or committed by it, and what it measures goes in the PR.

From a clean checkout, with Node 22:

```sh
npm ci
npx playwright install chromium
npm run validate    # types, every unit and browser test, the site, the tarball, and the second host on that tarball
npm run parity      # every match core recorded
```

`validate` packs once, and the second host installs that file for the simulation, the board and the character imports, so all three are proven on the same bytes. CI's run of a PR is sampled and can't stand in for either command.

| Step | What must hold | Where it is checked |
|---|---|---|
| Parity | All 720 records, 40 seeds of each of core's 18 scenarios in 11 rulesets, replay to core's bytes. | `tests/parity/` |
| The package | Installed by path and again from the lockfile alone, typechecked with and without the DOM, imported in Node, built under a base that is not the root, with its licenses, its manifest and the notice of the 5e material. | `tests/consumer/`, "the packed engine" |
| The two fights | Seed 1 of each plays to the record below, the same bytes from core's file, Node, the session worker and a batch worker. The log folds at setup, a decision and the end, and a branch leaves its parent as it was. | "the second host" |
| Refusals | An altered log, a match of another variant, a missing worker file, a package that is not the one pinned, data of another ruleset version and a changed data file are each said where the tester sees it, and nothing is played. | The same |
| A matched edit | The same eight seeds on the fight and on one edit of it: the edit changes one value of the state the fight starts in, a batch stopped midway is finished with only the seeds it lacks and equals the batch run through, and a row reopens as the match with its hash. | The same |
| The board | Loaded on demand, both picks of the bridge's square, a Large token's whole footprint, disposal and twenty remounts, and INV-1 with a match played beside it. | "the board in a second host" |
| A party | Two characters built under core's rules enter by slot, play to the record the checkout's own engine gives, and replay. A forged field, a forged link and a missing slot are refused with core's paths by the session and the batch. | "the second host" |
| The Studio | A saved project reopened with its batch history, a batch cancelled and resumed, a failed seed apart from a loss, errors placed in the menus, a piece placed by typing, a card in **Told** and as one agent across a deal, who is to decide in draughts, two groups of a long log folded, two matches side by side to their first difference, and both `illustrated` looks with a broken asset falling back alone. | `tests/browser/`, but for errors placed in the menus (`tests/menu-entries.test.ts`) and a card as one agent across a deal (`tests/view-criteria.test.ts`), which are unit tests. By hand for the PR's screenshots. |

| Seed 1 of | Events | Decisions | Core's `logHash` |
|---|---:|---:|---|
| Worg vs Scout | 584 | 29 | `4082cf84` |
| Gatehouse | 2,149 | 84 | `2f705e33` |

[Core's recorded matches at the pinned commit](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/data/matches/dnd-5e-2024.jsonl) are the authority for both, under `dnd-5e-2024` version `0.22.0` and format 4.

### The report

`npm run test:consumer` writes `dist/package/rehearsal.json` beside the tarball and `release.json`. Neither is committed. It holds:

- **The candidate:** the package's name and version, the Space and core commits, the format, the tarball's name, integrity, checksum, size and count of files, and each bundled package with its license. A `spaceCommit` that ends in `-dirty` was packed from changes no commit holds, and is no candidate.
- **The pin** the second host was built with: the pair, the ruleset's version, and a SHA-256 of each data file. **The lockfile:** its own SHA-256, the entry it holds for the package, and the versions of TypeScript and Vite it resolved.
- **The environment:** Node, Chromium, the platform, the processors and the memory.
- **What the second host cost to start,** in a Chromium launched for this alone, on a first visit and a second. For each step it gives the time, the bytes fetched and the workers alive after it: the page, starting, the session worker's first use, a first and a second play, and a first and a second batch on a pool of two. With them are the most memory the browser's processes held together, the page's own heap, and the time and memory of the same two fights in Node. `method` in the file says how each was taken.

The numbers are recorded and never judged by a test: the machine decides them. The test does hold what a machine can't change: no worker before the tester starts, one for the session and one more for each of the pool's two, and nothing fetched by a second play or a second batch.

What a host does with a candidate, and how it goes back to the one before, is in [Handing a build to a host](package.md#handing-a-build-to-a-host).

## Rules

- **The failing test comes first,** for features as well as fixes. An issue's acceptance criteria are the tests to write; one that can't become a test isn't specific enough yet.
- **Names state the behavior:** "returns an empty list when the input is empty", not "test_parse_2".
- **Tests are deterministic.** No wall-clock time, unseeded randomness, live network or dependence on test order. A flaky test is a defect, not a reason to re-run CI.
- **Every invariant a machine can check has a test** with its ID in the name, so `grep INV-1` finds everything that enforces it.
- **Reproducibility tests** compare two runs that share no state, and compare the raw output bytes. Re-serialized objects can hide drift such as key order.
- **A browser test takes the mouse from `tests/browser/site.ts` alone:** `click`, `drag`, `hover`, `at` and `cell` for where a board point is, and `tap` for a point of the page that is no board's. A selection opens and closes the inspector, and the board moves on the screen a frame or two later, so a point read too soon is clicked where the board no longer is. `at` gives a point once it has been in one place for two frames running. `tests/pointer.test.ts` fails on a test file that takes the mouse or the touchscreen itself, by any name, or that gives `tap` a board point it read, and `tests/browser/pointer.test.ts` holds the helper to a board that moves.
- **What users see is also checked by hand.** Run the studio, look at the change, and say in the PR's Testing section what you checked.

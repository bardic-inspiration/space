# Release checks

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · record the repeatable procedure in [Testing](../docs/testing.md) and the consumer example in `docs/package.md`.

## What qualifies

The candidate consists of the working Studio site and **one** packed version with both public entries. A release report identifies the Space SHA, package version and integrity, pinned Core SHA, document format, 5e ruleset version, fixture digests, consumer lockfile and commands. The owner can reproduce the build without publishing it. Attach measured results to the implementation PR. Do not commit build output.

The reference pair is Core [d9de106](https://github.com/bardic-inspiration/core/tree/d9de106239b048b525c7217ceea5d114017ab8b7), format 4, with `dnd-5e-2024` version `0.22.0`. [Library #1031](https://github.com/bardic-inspiration/ttrpg-library/issues/1031) confirms the pair with its ordered 5e bundle. Resolve any disagreement before accepting a candidate. The build doesn't wait for it: the package and its fixture use Core's own records at that commit, and the final PR tells the owner whether Library has confirmed. A pin change gets its own parity PR. An incompatible manifest stops the experiment and identifies the mismatched fields.

| Seed 1 fixture | Events | Decisions | Core logHash |
|---|---:|---:|---|
| Worg vs Scout | 584 | 29 | `4082cf84` |
| Gatehouse | 2,149 | 84 | `2f705e33` |

The [recorded matches at that commit](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/data/matches/dnd-5e-2024.jsonl) are authoritative. The two examples exercise the package. All 720 records exercise engine parity.

## Rehearsal from a clean checkout

1. Use Node 22, `npm ci` and Playwright Chromium. Run `npm run validate` and `npm run parity` on the candidate. Require the full Studio checks, 11 rulesets, 18 scenarios and 40 matching seeds per scenario. A sampled CI run cannot establish parity.
2. Run `npm run pack:space` and `npm run test:consumer` against that exact tarball. Install, typecheck, import in Node, then serve the separate production build under its non-root base. Check notices and the manifest. Record cold and warm startup, worker count, worker startup cost, bytes loaded and peak memory with the environment and measurement method.
3. Run the two fixtures in fresh contexts. Compare recorded hashes, version and raw Core record bytes between session and batch. Fold the log at setup, an actual decision and the end. Seek back, inspect the decision and branch. Verify the parent remains unchanged. Reject a corrupted log, changed variant, missing worker and mismatched manifest visibly.
4. Run the same seeds on two variants of the fight. Change one input, verify the expected setup difference, cancel midway, resume just the remaining seeds and reopen a row by hash. Repeat in Studio after reopening a saved project. Check repeated mixed batches, menu diagnostics and the one-cell notice. A failed seed remains distinguishable from a loss.
5. In the same installed consumer, lazy-load the board, exercise the two bridge picks and full footprint, dispose and remount. Load a proven entrant, verify replay and reject a forgery. Exercise INV-1 and capture the affected Studio views at desktop and phone widths in both themes.
6. In the Studio, read a card in **Told** and as one agent across a deal, find who is to decide in draughts, fold two groups of a long log, watch two matches side by side and find their first difference, and open both `illustrated` looks, with a broken asset falling back. See [views](views.md), [the turn](turn.md), [the log](log.md), [two matches](compare.md) and [art](art.md).

## Handoff

| Evidence available | Library can work on |
|---|---|
| Reviewed engine package, verified pair and reusable fixture | [#1032](https://github.com/bardic-inspiration/ttrpg-library/issues/1032) service, followed by [matched experiments](https://github.com/bardic-inspiration/ttrpg-library/issues/1035) |
| Lazy board from that build | [#1037](https://github.com/bardic-inspiration/ttrpg-library/issues/1037) with its service and map schema |
| Entrant support from that build | [#1040](https://github.com/bardic-inspiration/ttrpg-library/issues/1040) with its service and creature adapter |

**Design choice.** Library can develop against the reviewed engine commit while the board and party work proceed. Pin the combined artifact only after the full rehearsal and review. If it fails, retain the last verified pair and its input snapshots, mark incompatible evidence unavailable and rebuild from a corrected commit. A candidate is neither a publication nor a change to Library's stored content.

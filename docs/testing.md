# Testing

How the tests are laid out, and the rules they follow. Commands are in [`AGENTS.md`](../AGENTS.md).

## Layout

Vitest, with its projects declared in [`vite.config.ts`](../vite.config.ts):

- **`unit`:** `tests/*.test.ts`, run in Node.
- **`browser`:** `tests/browser/*.test.ts`, which drive the built site in headless Chromium through Playwright, so they need `npm run build` first (`npm run validate` does it). They leave screenshots in `tests/browser/shots/`, which is not committed. Each file opens a site and a page of its own with `openSite` from `tests/browser/site.ts`, and the files run one at a time, because some of them measure speed.
- **`parity-1`, `parity-2` and so on:** `tests/parity/`, run by `npm run parity` alone, once per core of the machine. Each run takes its share of the seeds.

Shared helpers are in `tests/helpers.ts`. Fixtures are the bundled examples under `examples/studio/` and core's own rulesets and recorded matches, read from the pinned dependency. `tests/replay.test.ts` also reads the YAML example in [`studio.md`](studio.md).

**Recorded matches.** Core records 720 matches: seeds 1 to 40 of its 18 scenarios. A test of recorded matches in the gate takes them from `sampledMatches`, which has 461: every one of the ten smaller rulesets, and D&D's seeds 1 to 3. D&D's other 259 take minutes, and `npm run parity` replays them with the rest. Core's own gate proves that core plays right; these prove that Space plays as core does.

The v1 tests are grouped by milestone (`m0`–`m3`). New tests mirror the source structure.

## Rules

- **The failing test comes first,** for features as well as fixes. An issue's acceptance criteria are the tests to write; one that can't become a test isn't specific enough yet.
- **Names state the behavior:** "returns an empty list when the input is empty", not "test_parse_2".
- **Tests are deterministic.** No wall-clock time, unseeded randomness, live network or dependence on test order. A flaky test is a defect, not a reason to re-run CI.
- **Every invariant a machine can check has a test** with its ID in the name, so `grep INV-1` finds everything that enforces it.
- **Reproducibility tests** compare two runs that share no state, and compare the raw output bytes. Re-serialized objects can hide drift such as key order.
- **What users see is also checked by hand.** Run the studio, look at the change, and say in the PR's Testing section what you checked.

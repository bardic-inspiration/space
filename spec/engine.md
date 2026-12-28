# Spec: the engine

What this rests on, measured at core's [`d9de106`](https://github.com/bardic-inspiration/core/commit/d9de106239b048b525c7217ceea5d114017ab8b7) on four cores with seed 1:

| Measured | D&D 5e | The other ten rulesets |
|---|---|---|
| Parsing the YAML | 1.7 s | small |
| Compiling rules and behaviors | 1.6 s | 25 ms or less |
| One match | 0.2 to 3.9 s | 30 ms to 1.3 s |
| Log entries | 584 to 5,738 | 124 to 9,995 |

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

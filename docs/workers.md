# Workers

How a host plays, inspects and measures through the two clients of [the engine's entry](../src/engine/index.ts): the session client for one match at a time, and the batch pool for many seeds. The Studio is one such host, and [another site installs the same entry as a package](package.md). What names a run is in [Compiled once](inspecting.md#compiled-once).

A host is given promises and plain data. The messages between a client and its worker, and their ids, are the clients' own.

## From input to a decision

The host puts its documents in the order core loads them and passes the kit, ruleset, modules, extensions, behaviors, content, scenario, maps and bindings as a [`RunInput`](../src/engine/input.ts). `makeRun(input)` gives the `Run` every client takes. The seed travels beside it.

A scenario may leave a slot for a character built elsewhere. The host fills it with `entrants`, the one part of a `RunInput` that may be left out: for each slot name, the whole of what core's `exportEntities` gave, as an `ExportDoc` with its export metadata, entities, links and build steps. The host passes the document as it has it, and the engine rebuilds nothing from a sheet. The page, the session worker and every batch worker give core the same entrants with the same maps and content, when a run is first loaded and when one a thread had dropped is loaded again. Core replays the build steps and fills the slots before the seats are bound, so [what core refuses](#results-and-failures) of an entrant is refused in each thread, before anything is played.

`SessionClient.prepare(run)` compiles the rules, loads the scenario and checks the seat bindings in the worker, and plays nothing. It resolves with `{ initial, setupCount }`: the state the scenario's setup writes fold to, and how many they are. Only data that can be copied crosses to the worker. A registry, a seat driver and a live match stay in the thread that made them.

`play(run, seed)` resolves with a finished match, and so does `branch`:

```ts
type MatchEvidence = {
  core: string        // the full core commit it was played on
  variant: string     // the hash of its run
  record: MatchRecord // core's
  log: GameEvent[]    // core's
}
```

`new StateCache(log).at(n)` is the state after exactly `n` entries. A log starts with its seed, so play starts at `1 + setupCount`. `decisionsOf(log)` gives the index of every decision a seat made, and the state just before a decision is the one at its index.

## What a host can trust

Core's log hash leaves the core revision out, and two variants can write the same log. So a match is evidence of a run only with the commit and variant beside it. Each operation below takes `(run, evidence)` and then its own arguments, and checks before it reads anything kept for the log:

| Checked | Against | Where |
|---|---|---|
| `evidence.core` | The commit this build runs | The page |
| `evidence.variant` | `run.hash` | The page |
| `record.seed` | The seed entry the log starts with | The page |
| `record.logHash` | `hashLog(log)`, worked out from the log itself | The page |
| The index | An entry of `decisionsOf(log)` | The page |
| `record.ruleset`, `record.version`, `record.scenario` | The rules and scenario the worker compiled | The worker |

The first that differs is the answer, in words that say what to do. The page's checks come before the worker is sent anything. The worker's come before it replays, forks or explains.

| Operation | Arguments after `(run, evidence)` | Answer |
|---|---|---|
| `replay` | none | `{ ok: true }`, or `{ ok: false, error }` with the first thing that differs or the entry where the rules part from the log |
| `decision` | `seq`, and seat bindings when a fork changed them | `DecisionInfo`: the legal options, their ranges and scores |
| `explain` | `seq, intent` | `IntentAnswer`, or null for an intent the decision doesn't offer |
| `calls` | `seq, intent, at` | The `HostCall`s behind that part of the explanation |
| `branch` | `seq, steps`, and seat bindings | Another `MatchEvidence`. The parent is read and not changed. |

`decision`, `explain`, `calls` and `branch` reject with `Incompatible` for evidence that is not of the run, and for an index that is no decision. `replay` puts a log through core, which is how a log from elsewhere is accepted.

**An input is named as it stands at each `makeRun`.** Every document of it is hashed at every call, so an input edited in place and given to `makeRun` again is another run, with another hash, and no thread plays it as the run before: a scenario given a limit in place stops at the limit, and a sheet forged in place after a valid run is refused as a forged copy is. An input is not frozen, unlike a log. A run holds the input it was given and the names it had then, so a host leaves the input unchanged while the run stands, and calls `makeRun` after every edit. A run whose input was changed after it was made names what nobody hashed: a thread that has the run loaded plays it as it was, and a fresh one plays it as it is.

A log is hashed once, and frozen through when it is: the list, each entry and every value an entry holds. So the log checked is the log read after, and an attempt to change it in place throws a `TypeError` where it is made. A host that wants another log makes a copy, which is checked as a log of its own.

The same choice made again, with the amounts the log recorded, gives the parent's log. Another legal choice keeps the entries before the decision and gives a match with a record and a hash of its own. A host that keeps a fork keeps its parent and its steps, and never files a rerun as the match it reran.

## Stopping

A host can leave a page or change its draft while core is running. Each request belongs to one client and one worker. A worker that is stopped is not used again: its handlers are taken off, what it held is forgotten, and the next request makes another. A reply, an error or a request for an input that comes late from it answers nothing.

- **A play.** `cancelPlay()` stops the play in hand, and a newer `play` does the same. The stopped promise rejects with `Cancelled`. The session worker is sent one request at a time. A play it is in the middle of ends with the worker, because nothing else interrupts a match. A play that waits is taken out of the line and the worker goes on. Other requests are kept and go to the next worker, so a play after a cancel succeeds.
- **A batch.** `BatchPool.run(run, seeds, metrics, onRecord?)` gives each worker one seed at a time. `new BatchPool(1)` runs on one worker. Seeds are distinct strings, and are compared and sent as strings: one asked twice is refused before anything is sent, `1` beside `'1'` included, and an empty list finishes at once. A pool that is running refuses another batch. A batch of other rules than the last one's starts on new workers ([Compiled once](inspecting.md#compiled-once)). `onRecord` counts each seed once. When `onRecord` throws, the batch ends: its workers are stopped and `done` rejects, once, with what was thrown. `cancel()` stops giving out seeds and ends the workers that are playing one. `done` then resolves once with `{ cancelled: true, records }`: the records that had come in, in the order their seeds were asked. The next batch can start as soon as it has.
- **A failure.** A worker that fails rejects what it was doing, once, with the failure's message. It is replaced, and its replacement is sent its inputs again.
- **Disposal.** `dispose()` can be called twice. It ends the workers and settles what was asked as cancelled. A disposed client takes no more work, and another instance shares nothing with it.

The clients take a function that makes a worker, which is how they replace one, and how a test answers by hand. What it makes is an `EngineWorker`: `onmessage`, `onerror`, `postMessage` and `terminate`, which a browser's `Worker` has. The engine declares the type itself, so its declarations typecheck in a host with no DOM library.

## Results and failures

A batch measures in the worker. A `BatchRecord` is core's record with the variant, the metrics and the per-cell counts beside it. Core's part is the same, byte for byte, as a session gives for that seed.

Six things can go wrong, and each looks like itself:

| What | How it arrives |
|---|---|
| Core refuses the input | The promise rejects with `InputErrors`. Its `issues` are core's, each with its `code`, `path` and `message`. A host maps the paths to its own fields. [What core proves of an entrant](#what-core-proves-of-an-entrant) says where an entrant's arrive. |
| The input has a part missing | `makeRun` rejects with `InputErrors` before core is asked. Each issue has the part as its `path`, a `message`, and no `code`. |
| The host's `onRecord` throws | The batch's `done` rejects with what was thrown. |
| A seed's match throws | The batch goes on. That seed's record has `error`, and no outcome. |
| A metric can't be worked out | The record has its outcome, a null for that metric, and the reason under `errors`. |
| The work is stopped | A play rejects with `Cancelled`. A batch resolves with `cancelled: true`. |

A worker that fails rejects with a plain `Error`.

### What core proves of an entrant

Core replays an export's build steps and holds the export to what they left, but not all of it. A field or a relation that the ruleset declares `carry: true` is one that play may change after the build, so core takes the value the export gives it, held only to its type and to the checks of its kind. The field must still be there. In D&D a creature's `hp` carries, and so do `wields` and `dons`: a sheet's hit points, and what it wields and wears, are not proven by the build. A host that must not take them from a stranger checks them itself. Core's [`format.md`](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/docs/format.md#exports) lists what else an import leaves to the engine.

| Of an entrant | Core's answer | The issue's path |
|---|---|---|
| A slot with no entrant, or an entrant for no slot | Refused | `scenario.slots.<name>` |
| Rules the export was not made under | Refused | `scenario.slots.<name>.export.ruleset` or `.export.extensions` |
| A step that does not replay | Refused | `scenario.slots.<name>.build.steps.<n>` |
| A step left out | Refused | `scenario.slots.<name>.entities.<n>.built`, the entity that step built |
| A field that does not carry, other than as its step left it | Refused | `scenario.slots.<name>.entities.<n>.fields.<field>` |
| A link of a relation that does not carry, added, dropped or changed | Refused | `scenario.slots.<name>.links.<n>` |
| A carried field with another value of its type, or a link of a carried relation added or dropped | Taken | |
| A carried field left out, or with a value of another type | Refused | `scenario.slots.<name>.entities.<n>.fields.<field>` |
| A carried field with a value a check of its kind refuses, as hit points above their maximum | Refused | `scenario.entities.<id>` |

The last path is outside `scenario.slots`, and its `<id>` is the one the entity has in the new match. That is the id it was exported with, or `<kind>#<n>` when that id was taken. So of two characters both exported as `hero`, in the slots `hero` and `ally`, the ally's refusal arrives at `scenario.entities.hero` and the hero's at `scenario.entities.creature#1`.

A raw log holds what no one agent sees. It is for the tester in front of the page. A host keeps it out of telemetry and out of what it gives a seat's driver.

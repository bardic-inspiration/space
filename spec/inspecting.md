# Spec: inspecting a match

## Decisions on demand

Plan: #33, task #42.

**What.** A tester opens any decision and sees at once what was offered, what was chosen and how it scored. Why an option was refused is fetched for the intent they ask about. A D&D turn offers up to 523 options, and explaining all of them at once made 43 MB and took 1.6 s.

**Shape.**

- `DecisionInfo` has no `explanation`. It has `intents: { intent: string; legal: number }[]`, those with a legal option, in the order offered.
- A new request to the session worker, `explain`, takes a decision and an intent and answers with that one `IntentExplanation`. The worker keeps the last decision's explanation, so a second intent costs nothing.
- An answer holds the first 200 candidates, legal ones first, with counts of the rest. The panel already listed no more than 200.
- An answer leaves out the host calls and gives their number for each domain and gate. Drawing a domain, a candidate or a gate on the board asks the worker for its calls. Why: they are nearly all of the 43 MB. One intent of that turn, `castAt`, has 515,891 of them, so an answer for it alone would be 42 MB.
- **Options are grouped by intent,** folded when there are more than 30, with the chosen one's group open. A filter matches the intent and the params.
- **A score opens** to its terms and goals, from `explainChoice`: each term's input, curve, weight and contribution.
- **An option with ranges** shows each range and the values chosen, and a fork that picks it asks for the values within the range.
- The debug overlay lists the intents asked about, and any intent can be typed in, offered or not. A gate's result is drawn as one of `pass`, `fail` and `error`. Core's plan 464 removes `hidden`, which nothing gives.

**Not changing.** What a click on an option does. The overlay's drawing.

**Makes false.** Nothing in `docs/`.

## What agents are told

Plan: #33, task #43.

**What.** Core logs what each agent is told and forgets. These entries are a third of a D&D log (2,023 of 5,738 in `sunken-crypt`), and Space can't put them in words: each row shows an error. A tester can read them, and can leave them out.

**Shape.**

- Sentences for the three new entries: `observe` ("Brakka is told dice: test check, total 11"), `withdraw` ("Brakka no longer holds dice"), and `memory` by its `op` ("Oda forgets contact zombie"). A presentation file may word them, by report type, under `sentences.observe`, `sentences.withdraw` and `sentences.memory`.
- An `observe` row names the fields that differ from what the agent held, and all of them when it held nothing. Read them from the state before and after, not from the entry: core's plan 464 may log only the changed ones.
- **Told** in the log's header shows or hides these rows. They start hidden. A cursor on a hidden row marks the nearest row before it.
- A state's entity inspector gains **Told**, for an agent: the reports it holds and what it recalls, by type and key, with those the last entry changed marked.
- **Fields worth reading.** A D&D creature has 463 fields and 381 derived values. The inspector lists the fields that aren't at their default and those the last entry changed, with a filter over all of them and a switch for the rest. Derived values are folded, and worked out when opened.

**Not changing.** The log on disk, batches and record hashes. Seeking and stepping still count every entry.

**Makes false.** Nothing in `docs/`.

## Seeing as one agent

Plan: #33, task #46.

**What.** A tester picks an agent and the studio shows what that agent may know at the cursor, to check that the rules hide what they should. In Battleship, red sees its own ships and what its shots found, and none of blue's. "Everything" stays the default, since a tester usually needs the whole truth.

**Shape.**

- **View as** in Run lists "Everything" and each live agent, by its label and seat. It also offers "The one deciding", which follows the decision at the cursor.
- The state is core's own view of an agent (`agentViewOf` with the catalogue entries it has not been told of left out, as `match.agentView` does), taken at the cursor through `src/core.ts`. It costs about 2 ms for a D&D fight.
- The board, the tray and the inspector draw that state. The log hides **Told** rows of other agents and keeps the rest, marked as beyond what the agent knows when the entry is about something it can't see.
- An instrument that reads what the agent can't see is drawn as unknown: cards as one face-down card, and a number or a name as `?`.
- Core's view leaves out what a ruleset's `visible` hides, and nothing else. A private field that no `visible` hides, such as the down cards in seven-card stud, is shown and marked "private, not hidden": the tester learns that an engine's view would leak it.
- An agent that dies or doesn't exist yet at the cursor falls back to Everything, and the control says so.
- A selected entity the agent can't see stays selected and reads "Not known to red".
- With a fork open, both boards take the same view.

It is a view control under `INV-1`: the match record, variant hash and replay position don't change.

**Not changing.** Forking, scores and the debug overlay, which are the tester's.

**Makes false.** Nothing in `docs/`.

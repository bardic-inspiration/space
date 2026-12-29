# Spec: inspecting a match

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

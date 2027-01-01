# Inspecting a match

What Run tells about a decision, what agents are told, an entity and a cell.

## A decision

The inspector names the seat, the agent (the entity that decides), what drives the seat, and each option with its score. Scores are what core's `explainChoice` gives for the behavior bound to the seat. A seat that plays at random has none.

Options are grouped under their intents, in the order offered. With more than 30 options the groups start folded, but for the chosen one's. The filter matches an option's intent and params: every word typed has to be in it.

A score opens to its terms, each with its input, what the curve makes of it, its weight and what it adds, and to the goals that scale the intent. Under `sum` the score is what the terms add; under `product`, the curves multiplied, each to its share of the weight; a plain expression is one term. Each active goal then multiplies it.

An option may have ranges, such as how much to raise. It is listed once, with each range and a value for each: the amount in the log for the option the match chose, else what the behavior would choose, else the least.

## Why an option was or wasn't offered

The debug overlay lists the intents that have a legal option, and any other intent of the ruleset can be asked about by name. An intent is explained when it is asked about: its candidates, legal ones first, each with its gates marked `pass`, `fail` or `error`, and how many are legal and how many not. The first 200 are listed. The overlay is only on a map with a grid.

A domain, a candidate or a gate draws the calls it made to core's grid host. A host knows only the grid, so the overlay lays over its answer what blocks movement and what a closed corner cuts off, as core does. A cut cell has a cross.

A domain can make thousands of calls, so marks of one shape are drawn as one object: how many the board holds doesn't grow with the calls.

## What the session worker sends

A decision is its options, their scores and what each comes of. An explanation is made when the first intent of a decision is asked about, and kept until another decision is explained. An answer is for one intent, and gives a number in place of each set of host calls, which are nearly all of an explanation: for a D&D turn with 523 options, 43 MB. The calls of one domain, candidate or gate are sent when it is drawn.

## Forks

A fork picks an option in the list. One with ranges asks for a value within each, on the range's step, starting at the value the list shows.

A step that chooses an option holds its `intent`, its `params` and, for an option with ranges, `values`:

```yaml
steps:
  - choose: { intent: raise, params: {}, values: { to: 120 } }
```

A fork that chooses what its parent chose, amount included, gives its parent's log.

A fork opens beside its parent, in the place [a second match](studio.md#two-matches-side-by-side) would take: running or opening one closes a second match, with a notice.

## What agents are told

Core logs what each agent is told and forgets, and these are about a third of a D&D log. A row reads:

| Entry | Row |
|---|---|
| `observe` | *Brakka is told dice: test check, total 11* |
| `withdraw` | *Brakka no longer holds dice* |
| `memory` | *Oda forgets contact zombie*; by its `op`, also *misremembers*, *falsely remembers* and *remembers rightly again* |

An `observe` row names the fields that differ from what the agent held under that report type and key, and all of them when it held nothing. One that changes none ends *as before*. The difference is read from the states before and after the entry. A key that repeats the report's name is left out.

A presentation file may word a row by report type, under `sentences.observe`, `sentences.withdraw` and `sentences.memory`. A template reads `{agent}`, `{report}`, `{key}`, `{fields.<name>}` and, for `memory`, `{op}`. A report type the ruleset doesn't declare is an issue. A row the look words reads as its sentence says, whatever changed.

**Cards in a report.** Nothing in a ruleset says that a report's field holds cards, so a look says it: a sentence for the report that takes the field's face, `{fields.cards.face}`, makes it one. The row then reads the cards by rank and suit, *north is told their hole cards: 5♦ J♠*, and the agent's **Told** list in the inspector draws the same field as cards. The looks of hold 'em, seven-card stud, spades and gin rummy word every report that holds cards. With no look, or in a report the look doesn't word, a card stays its number, 0 to 51: *p-east is told hole: cards 13, 39*.

**Told** in the log's header shows these rows. They start hidden. A cursor on a hidden row marks the last row before it that is shown. Stepping and seeking count every entry, and the log on disk and batches hold every entry.

## Folding the log

Every row that has rows under it, Setup included, has a chevron that folds it and, beside the chevron, a control that selects it. Clicking the row itself still seeks. **Fold** and **Unfold** in the log's header act on the selected rows, or on every row with rows under it when none is selected, whether or not it is in view. **Clear** drops the selection. A selected row stays selected after it is folded.

Folding never moves the cursor. When the row at the cursor is folded away, the nearest row above it that still shows is marked and scrolled to. The log scrolls to the marked row when that row changes and when the panel opens, and otherwise stays where the tester scrolled it.

The folds and the selection belong to one watched log, so a match and a fork or a second match beside it each keep their own. Stepping, another look and closing the panel keep them. They last while that log is open: playing a match again makes a new log, even with the same seed, so a Build edit, another seed or another variant starts with nothing folded, and a fork or second match that closes takes its folds with it. They are written to no file. Nothing here changes a record, a variant hash or a replay position (INV-1).

## The inspector's sections

Decision, Fork here, the debug overlay, the selected entity, the cell and Match each fold by their heading. A folded section stays folded while stepping and when the selection changes, and keeps what was typed and opened in it. Folding Fork here puts down a referee's paint.

The Decision heading stays in view while the inspector scrolls, and names the seat, the agent and how many options there were. The count waits with the options where a view folds them away. Under it, the decision's details, Fork here and the debug overlay scroll inside one box of a fixed height, `min(420px, 45vh)`, so what is below keeps its place while the options load and from one decision to the next. With all three folded the box is as tall as its two headings.

Each of these controls is a button in the Tab order, worked with Space or Enter. A chevron and a heading say whether they are open (`aria-expanded`), and a select control whether it is selected (`aria-checked`).

## An entity

At a point of a match the inspector lists the fields that are worth reading: those away from their default, those with none, and those the last entry changed, which are marked. A D&D creature has some 460 fields, of which this lists a few dozen. The filter looks over the names of every field, and **All fields** lists every one. A field that the presentation file shows as cards shows its cards. Build's inspector lists an entity as the scenario starts it in the same way, with nothing marked and each value as written.

Derived values are folded, and worked out only while open.

For an agent, **Told** lists the reports it holds and what it recalls, by type and key, as `match.experience` gives them at the cursor. Each opens to its fields, with a field the look words as cards drawn as cards. Those the last entry added or changed are marked. One that was withdrawn is no longer listed.

## A cell

A cell reads `(3, 4)` on a flat map and `(3, 4, 2)` on a map with levels, the third number being its level. It reads so in the log, the inspector, the overlay and as the pointer passes.

Which cell a click on a map with levels picks is in [`board.md`](board.md#looking-into-a-map). A referee's change to the ground is written with all three numbers. A heatmap counts by column.

The Map tab shows a map with levels and doesn't edit it. The Files tab edits its text. Moving creatures on it is in [`building.md`](building.md#moving).

## Seeing as one agent

**View as**, beside the board in Run, shows what one agent may know at the cursor, to check that the rules hide what they should. It lists **Everything**, which it starts on, **The one deciding**, and each live agent by its label and seat, with its id where two have both the same. It changes no record, variant hash or replay position (INV-1).

**The one deciding** is the agent of the decision at the cursor or next after it, the one the focused [board's caption](studio.md#who-is-to-decide) names, and past the last decision the agent that made that one. An agent that doesn't exist yet at the cursor, or has died, falls back to Everything, and the control says so. An agent has died when it is gone, or when its field `dead` is true, as a D&D creature's is. A kind with no `dead` says it with `defeated`, as a Pathfinder creature's does: there a hero who is down is dying, and not yet defeated. D&D has both, and its `defeated` alone isn't death.

**The state** is what core's `match.agentView` gives: what a ruleset's `visible` hides is left out, with the catalogue entries the agent has not been told of. The board, the tray and the inspector draw it, and with a fork or [a second match](studio.md#two-matches-side-by-side) open both boards do, as the one agent the focused board gives. A board that agent isn't live on at its own cursor shows everything, and [its caption](studio.md#who-is-to-decide) says so. How an instrument draws what is left out is in [`board.md`](board.md#what-cant-be-worked-out).

**Private, not hidden.** Core leaves out what a `visible` hides and nothing else. A field that is not public, with no `visible` of its own or of its kind, is shown, and marked: an engine's view would leak it. The inspector marks each such field, and the board marks the chips and cards that read one. Globals are not marked.

**The inspector** lists a field the agent can't see as `?`, and works out derived values as the agent would, `?` where one reads something hidden. A selected entity the agent can't see stays selected and reads *Not known to*. What another agent is told is not shown. Another's decision shows no options, and neither the inspector nor the log says how many there were, until **Show them, to fork** is pressed.

**The log** hides the **Told** rows of other agents and keeps the rest. A row about something the agent can't see is marked **unseen**, and what it can't see reads as `?`:

- the value of a field or global left out of its view;
- a number, list or cell that another's decision names and that shows in nothing the agent then sees, such as a card passed face down;
- a roll, when what it led to is hidden: the card it dealt, or the number it set. A roll that a signal the agent knows of announces is shown, as an attack roll is.

The log lists what comes after the cursor too. There a card the agent doesn't know at the cursor reads as `?`, by its face or its number, and so does the roll that deals it. It knows a card it has seen face up, held or been told of since the card last went back in a deck. Any other is unknown, wherever it is at the cursor, between a deck and a hand included. A list with one unknown card reads wholly as `?`. An entry the agent doesn't know of plays no effect on the board.

**A deck made full.** A deck is a list of cards that the agent can't see and that a deal draws from. It may be a global or an entity's field, hidden by `visible: false` or by an expression that is false for that agent. The kit's `deck` pattern is one way to write one, and a ruleset may write another. A card the agent knows becomes unknown when it goes back in a deck, whether the cards go back in one write or one at a time. A hidden list that nothing is dealt from, such as a pile that takes each trick, is no deck, and a card in it stays known.

Core's log doesn't say which lists are decks, so Space reads it from the whole log. A list is dealt from when a roll is followed, before the next roll, decision or signal, by a write that takes a card out of it or leaves the same cards in another order. A draw may also emit a signal before it writes: with signals and no roll or decision between, a write that takes exactly one card out and puts none in is a deal too. The roll of such a draw reads by where the card went, as any deal's does, and not by the signal. Four things follow:

- A list a `visible` can hide that loses a card just after a roll for another reason is taken for a deck: a hand cleared straight after a deal, with no decision or signal between. A known card that enters it then reads as `?`. That hides more than the rules do, and never less.
- A list a `visible` can hide that loses one card after a roll and a signal, with no decision between, is taken for a deck in the same way: a one-card hand cleared at a showdown that followed a deal. That too hides more than the rules do.
- A draw the log can't tell from a hand being cleared is not taken for a deal: one that emits a signal after its roll and then takes two or more cards out in one write, or one whose roll and write have a decision between them. If no other draw marks the list, it is no deck, and a card that goes back in it stays known, which shows more than the rules do. No shipped ruleset draws so; one that does can write the draw one card to a write, or roll after its signal.
- A list that no roll ever touches is no deck, however it is used: one dealt from the top in a fixed order, say. Nothing there is random, so a card put back is where the agent saw it go, and it stays known.

**The deals still to come.** From the first entry after the cursor at which a deck takes cards back, a row names no card: every card is unknown there, by its face and by its number, and so is the roll that deals it. The agent can't know a deal that hasn't been shuffled. Rows before that entry read as the cursor leaves them.

**What it is told** reads the same way, in the log's **Told** row and in the inspector's **Told** list. A row past the cursor that tells the agent a card it doesn't know yet reads `?` for that card. In the list, a card in a report the agent still holds or recalls, which has since gone back in a deck, reads `?`.

**Which numbers are cards.** In a list of numbers, any may be one. But in a report with a `cards` field another list is not, unless the look shows it as cards or [words it as cards](#what-agents-are-told): gin rummy's `left` is deadwood. A number alone is taken for a card only when its field or param is named `card`, or the look shows that field as cards: an instrument with a `face` draws it as `[self.<field>]` or `[game.<field>]`, or a sentence takes its `.face`. A report's field is one when a sentence for that report takes its face. So stud's bet of 40 stays a bet. A card kept in a field that none of these names reads as its number.

**Not hidden.** A signal's numbers are shown, core having no `visible` for them. A card that comes later tells what follows from it in public globals, such as the suit led. A report's other numbers are shown, such as the deadwood and `left` of a gin rummy hand, or the strength of a stud hand, though they are worked out from cards that may read `?`. The roll of a face-up deal is shown, and says a little about the cards already gone.

Forking, the debug overlay and scores are the tester's, and take no view. Build and Analyze show everything.

## Compiled once

Compiling takes two steps. The first compiles the rules: the kit, ruleset, modules, extensions, behavior sets and content. The second loads the scenario on its map and binds its seats. Each thread keeps what it compiled in a cache of its own:

| Thread | Rules kept | Variants kept |
|---|---|---|
| The page | The last two rulesets | The last four loaded against them |
| The session worker | The last two rulesets | The last four loaded against them |
| Each batch worker | One ruleset | The last four loaded against it |

So editing a scenario, a map, a binding or an entrant, or switching between scenarios that share their rules, compiles no rules in any of them.

A batch worker that is given a job of other rules releases the rules it held, with every variant loaded against them, and asks for the input of a variant it released.

The pool goes further: a batch of other rules than the last one's ends the workers and starts new ones, which compile the rules again. A worker that has played D&D is slower at a small game for as long as it holds D&D's rules, and for one batch after it releases them. On new workers a batch takes what it takes on a fresh page.

`makeRun(input)` in [`src/engine/input.ts`](../src/engine/input.ts) makes the run that the page and both workers share: the input and its two names. The host gives plain data, and gives no name of its own. Every document of an input is hashed at every `makeRun`, as it stands at the call, so a document edited in place and given again makes a run with another name, as an edited copy does. Nothing is frozen: a run names its input as it was when the run was made, so a host leaves the input unchanged while the run stands and makes a new run after an edit ([Workers](workers.md#what-a-host-can-trust)).

| Name | What it names |
|---|---|
| `run.rules` | The kit, the ruleset and, each in order, the modules, extensions, behavior sets and content documents. |
| `run.hash`, the variant hash | The same, and the core commit, the scenario with its limits, the maps by id, the seat bindings, and each entrant by the slot it is given for. |
| `record.logHash` | Core's hash of the entries one match wrote. |
| A batch's metrics hash | The definitions its records were measured with. |

The Studio's project freezes each file it parses, through every map and list, and only a document frozen by it has its hash kept: an edit there is a new document, so an edit hashes only what it changed. A host's documents have no hash kept. The order of a list always enters its hash. Whether the order of a map's keys does depends on what core does with the document:

| Part | Its keys | Why |
|---|---|---|
| The kit, the ruleset, and each module, extension, behavior set and content document | In the order written | Core reads many of their maps in order: a ruleset's globals, the params of a function, an intent or a helper, the fields an effect sets, the entries of content. The same data in another order can play another match, or be refused. |
| The scenario and each map document | Sorted | No map of theirs, turned round, changes a match of any scenario core recorded. |
| The maps by id, and the seat bindings | Sorted | The same. |
| Each entrant's export, and the entrants by slot | Sorted | Core fills slots in the order of their names, whatever order they are given in. |

So a copy of an input has the names of the original, and two rule documents that differ only in the order of a map have different names, compile apart and share no registry. Reordering the keys of a scenario, of a map document, of an export, among the maps, among the bindings or among the entrants changes neither name.

An entrant enters the variant hash and not `run.rules`, because only loading the scenario reads it. Every slot name the host gives is paired with the hash of its whole export: the lists of an export keep their order, its build steps and its entities among them. A name the scenario has no slot for is hashed with the rest, so an input core refuses never has the name of one it took. An input with no entrants and one with an empty set have the same name, which is the one the input had before it could be given any.

Which maps core reads in order is found by trying each: `tests/map-order.test.ts` turns every map of every document round, one at a time, for each of the 18 scenarios core recorded, and fails when core plays seed 1 otherwise, or refuses the input, under a name that stayed the same. It plays each match to its first decisions, and `npm run parity` to its end.

`makeRun`, `rulesHash` and `variantHash` reject with `InputErrors` for an input with a part missing: a kit, ruleset or scenario that is not there, a list that is no list, or maps, bindings or entrants that are no map. What is in each part is core's to refuse, and a content document that is not sound still makes a run and reaches core.

Editing a scenario, a map or a binding gives a new variant hash and the same rules. So does giving a slot another export, giving an export to another slot, or changing anything in an export: a field, a link or an entry of a build step's log. What a thread kept under the old hash is not read for the new one: the loaded variant, the snapshots of a match, and the decision last explained. Editing anything the rules are compiled from gives both anew. A seed, a look, a view, a metric and a clock enter neither (INV-1).

A batch kept under a hash its variant no longer has stays readable and is marked stale, and a match offered to a run it was not played under is refused with the reason. Core replays a log without the exports its match was loaded with, since what filled a slot is among the log's own starting writes. So the variant beside a match, and not its replay, is what says which entrants it was played with. The hash each was written with is left as it was.

A worker is sent an input once per variant hash. A worker that has dropped it asks again and is sent it. [Workers](workers.md) has what a host asks of them.

While the page parses and compiles rules it doesn't hold, the top bar says "Loading the rules…".

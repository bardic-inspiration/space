# Cards and deals in a view

[Plan #98](https://github.com/bardic-inspiration/space/issues/98) · correct [Seeing as one agent](../docs/inspecting.md#seeing-as-one-agent), [What agents are told](../docs/inspecting.md#what-agents-are-told) and [Cards in sentences](../docs/board.md#cards-in-sentences).

## A card in a report

[Space #64](https://github.com/bardic-inspiration/space/issues/64) · `src/present/presentation.ts`, `src/present/sentences.ts`, `src/ui/RunPanel.tsx`.

A look says that a report's field holds cards by taking its `.face` in a sentence for that report: `sentences.observe.<report>`, `withdraw` or `memory`, with `{fields.<name>.face}`. No new key. The **Told** row then reads the cards by rank and suit, and the agent's **Told** list in the inspector draws the same field as cards, as it draws an entity's. The looks of hold 'em (both), seven-card stud, spades and gin rummy word every report that holds cards. With no look a report's number stays a number, and the docs say so.

In **View as**, a report's card the agent doesn't know still reads `?`, in the row and in the list. A report's other numbers stay as [they are](../docs/inspecting.md#seeing-as-one-agent).

**Design choice.** Why: nothing in a ruleset declares that a report's field holds cards, and a look already declares it for fields and params by drawing or wording them. A name rule would take stud's bets for cards. The call was the planner's.

## A placeholder with nothing to write

[Space #77](https://github.com/bardic-inspiration/space/issues/77) · `src/present/template.ts`.

`{path | 'text'}` writes the text when the path gives nothing or an empty string, as the `.face` of a number that is no card does. Gin rummy's `barred` reads *barred from discard: Q♦* when the bar is set and *barred from discard: no card* when it is lifted. `{path ? 'text'}` keeps its meaning.

## A deck made full

[Space #79](https://github.com/bardic-inspiration/space/issues/79) · `src/log/unseen.ts`.

A **deck** is a holder of cards that the agent can't see and that a deal draws from: a card leaves it in the entries a roll leads to. It may be a global or an entity's field, and hidden by `visible: false` or by an expression that is false for that agent. A card the agent knows becomes unknown when it enters a deck, whether the cards come back in one write or one at a time. A hidden holder that nothing is dealt from, such as a pile that takes a trick, is not a deck, and a card in it stays known.

**Design choice.** Why: the kit's `deck` pattern is one way to write a deck, and a ruleset of the tester's own may write another. What makes a card unknown is that it went back where deals are drawn from. If Core's log can't show one of these cases, the docs name it, and the view hides too much there, never too little. The call was the planner's.

## The deals still to come

[Space #80](https://github.com/bardic-inspiration/space/issues/80) · `src/log/unseen.ts`, `src/ui/studio.ts`.

In a view, the rows after the cursor name no card from the first entry at which a deck next takes cards back: every card is unknown there, by its face and by its number, and so is the roll that deals it. Rows before that entry read as they do now.

**Design choice.** Why: the agent can't know a deal that hasn't been shuffled, and a view that names it shows more than the rules allow. The other answer in the issue was to document the leak. The call was the planner's, and the issue left it to the owner.

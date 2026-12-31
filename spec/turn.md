# Who is to decide

[Plan #98](https://github.com/bardic-inspiration/space/issues/98) · [Space #69](https://github.com/bardic-inspiration/space/issues/69) · `src/log/cursor.ts`, `src/ui/BoardView.tsx` · extend [Board view](../docs/studio.md#board-view) and [Seeing as one agent](../docs/inspecting.md#seeing-as-one-agent).

Each board in Run names who is to decide, in its caption: **To decide:** and the agent's label and seat, in the seat's color where the look or the default gives one. It is the agent of the decision at that board's cursor or the next after it, read from the log. So it shows in every game, draughts included, and with no look. Past the last decision the caption reads how the match ended, and names no agent. With a fork or a second match open, each board reads its own log at its own cursor.

`decidingAt(log, decisions, cursor): { seq: number, agent: string } | null` in `src/log/cursor.ts` gives it, and **The one deciding** in View as reads the same function. View as keeps its own rule past the last decision.

A look's own turn instruments stay as they are, beside it. In a view, the caption names the agent only when the viewer sees that agent.

**Design choice.** Why: a caption needs nothing from the ruleset or the look, and a mark on the board would need to know which pieces are an agent's, which draughts doesn't say. Replacing the looks' instruments would lose what they place at a seat. The calls were the planner's: the issue left all four to be decided.

The mark changes no record, variant hash or replay position (INV-1).

# Two matches side by side

[Plan #98](https://github.com/bardic-inspiration/space/issues/98) · [Plan #24, phases 2 and 3](https://github.com/bardic-inspiration/space/issues/24) · `src/ui/studio.ts`, `src/ui/App.tsx`, `src/ui/RunPanel.tsx`, `src/ui/AnalyzePanel.tsx` · extend [Board view](../docs/studio.md#board-view) and [Forks](../docs/inspecting.md#forks).

## Choosing the two

A tester watches a second match beside the first without making a fork. In Run, **Beside** takes a seed, and a variant of the same ruleset, the open one by default. In Analyze, a record's row has **Beside** next to opening it, which puts that seed of that run's variant beside the match being watched. So two seeds of one fight can be compared, and one seed of a fight before and after an edit, when both are variants of the project.

The store holds it as `beside: Watched | null`, apart from `branch`. A fork and a second match are not open together: opening one closes the other, and says so. `focus` is `'match' | 'branch' | 'beside'`. Each `Watched` carries its own variant, look and log, so each board draws its own map. A match of another ruleset is refused with the reason. A batch row is opened only as [batch history](history.md) allows: its variant and regenerated log hash are checked first, and a stale row is refused.

Each caption names its variant, seed and log hash. Each board equals a standalone replay of its match at the same cursor.

## Stepping

**Together**, the default, keeps the two at the same decision: the board beside shows its `n`th decision when the focused one is at its `n`th. A match with fewer decisions waits at its end, and its caption says it has ended. Turning **Together** off gives each board its own cursor; the transport and the keys step the focused one, and a click on a board focuses it. The timeline draws the focused log and marks where the other stands.

**First difference** puts both cursors at the first event, after the seed, at which the two logs differ, compared as Core wrote them. If one log is the start of the other, that is the end of the shorter. If they are the same, it says so and moves nothing.

Fit, zoom, tilt and level act on both boards, as with a fork. The fork viewer and Analyze's comparison of batches keep working as they do.

**Design choice.** Why: decisions are what two unrelated matches share, and the fork viewer already lines up on them. Events line up only until the logs part, which is what **First difference** finds. Two boards are the most a phone shows, so a fork and a second match take the same place. Nothing here changes a record, variant hash or the focused match's replay position (INV-1). The calls were the planner's.

## Checked against real play

The PR shows the two-match view at desktop width and at 390 px, in both themes: a dense D&D position, a map whose terrain layer changes, and a card table. It says whether pieces and coordinates read at fit and under zoom, and files what doesn't as an issue.

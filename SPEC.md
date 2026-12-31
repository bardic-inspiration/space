# Spec

What Spatial Test Studio will do and doesn't yet. Each section describes one piece of design in the present tense, as if built, and names the plan that builds it. The PR that builds a section moves it into [`docs/`](docs/README.md) and deletes it here.

## Space for Library 5e

[Plan #98](https://github.com/bardic-inspiration/space/issues/98) builds a Studio release and a package a second site can use. A tester runs Worg vs Scout, inspects a choice, forks it, compares the same seeds after an edit and verifies a replay. A map author can pick above and below a bridge. A party can enter with a character built under Core's rules.

| What the tester or host needs | Design |
|---|---|
| Open the examples, locate bad inputs and place a piece | [Bundled inputs and diagnostics](spec/inputs.md) and [placement](spec/placement.md) |
| Keep, compare, resume and delete individual runs | [Studio batch history](spec/history.md) |
| Change rulesets and cancel work without contaminating the next run | [Batch workers](spec/batch-workers.md) and [worker clients](spec/clients.md) |
| Identify what played and inspect the evidence | [Run identity](spec/identity.md) and [sessions and replay](spec/replay.md) |
| Install the engine without the Studio | [Distribution and the first consumer](spec/package.md) |
| Edit a multilevel map or import a proven build | [Board](spec/board.md) and [character entrants](spec/entrants.md) |
| Decide whether the combined build can be handed over | [Release checks](spec/release.md) |

[Library's playtest plan](https://github.com/bardic-inspiration/ttrpg-library/issues/1030) owns content translation, the 5e data bundle, drafts, profiles, UI, map painting and the interpretation of results. Core validates and plays the rules. Space owns the reusable workers, metrics, replay and rendering. Studio and Library use the same implementation.

## The Studio

The same plan builds what the Studio's open issues ask for, and finishes plans [#24](https://github.com/bardic-inspiration/space/issues/24) and [#25](https://github.com/bardic-inspiration/space/issues/25).

| What the tester or author needs | Design |
|---|---|
| Read cards in what agents are told, and trust what a view hides | [Cards and deals in a view](spec/views.md) |
| See who is to decide, in every game | [Who is to decide](spec/turn.md) |
| Fold a long log and keep the inspector steady while stepping | [Folding the log and the inspector](spec/log.md) |
| Watch two matches that are not a fork and its parent | [Two matches side by side](spec/compare.md) |
| Give a scenario images and models of the author's own | [Art in a look](spec/art.md) |

**INV-1 applies throughout.** Changing a look or view control preserves the match record, variant hash and replay position. Each implementation PR moves its section into `docs/`. For parallel work, a finished file can point at its new home until the release check removes the index and pointers together.

## Open questions

What is still undecided. Nothing is built on these until they are answered.

- **When does Space move to format 5?** [Core's plan 464](https://github.com/bardic-inspiration/core/issues/464) raises the format to 5 before v3.0.0 is released, and is not built. Space pins the last format 4 commit until then. The move is its own PR: a new pin, `format: 5` in the example documents, and whatever its breaking changes reach.
- **Can Space edit a map with levels by painting it?** Its map tab only shows one ([Building scenarios](docs/building.md#moving)). The Files tab edits the map's text.

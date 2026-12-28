# Spec

What Spatial Test Studio will do and doesn't yet. Each section describes one piece of design in the present tense, as if built, and names the plan that builds it. The PR that builds a section moves it into [`docs/`](docs/README.md) and deletes it here.

The design is in one file per area, so that sessions working side by side delete from different files. A file goes when its last section does.

| Read | For |
|---|---|
| [`spec/engine.md`](spec/engine.md) | Running on the core that becomes v3.0.0: where it comes from, what a project holds, how a match is played, and opening a large ruleset quickly |
| [`spec/board.md`](spec/board.md) | Drawing maps with levels, Battleship's seas, card tables, and the looks that ship |
| [`spec/inspecting.md`](spec/inspecting.md) | Decisions with hundreds of options, what agents are told, and seeing a match as one agent |
| [`spec/building.md`](spec/building.md) | Placing creatures from content, on maps with levels |

## Open questions

What is still undecided. Nothing is built on these until they are answered.

- **When does Space move to format 5?** [Core's plan 464](https://github.com/bardic-inspiration/core/issues/464) raises the format to 5 before v3.0.0 is released, and is not built. Space pins the last format 4 commit until then. The move is its own PR: a new pin, `format: 5` in the example documents, and whatever its breaking changes reach. The sections here use nothing that plan removes, to keep that PR small.
- **Can Space edit a map with levels by painting it?** Its map tab only shows one ([Placing creatures](spec/building.md#placing-creatures-from-content)). The Files tab edits the map's text.

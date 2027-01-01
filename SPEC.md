# Spec

What Spatial Test Studio will do and doesn't yet. Each section describes one piece of design in the present tense, as if built, and names the plan that builds it. The PR that builds a section moves it into [`docs/`](docs/README.md) and deletes it here.

## Open questions

What is still undecided. Nothing is built on these until they are answered.

- **When does Space move to format 5?** [Core's plan 464](https://github.com/bardic-inspiration/core/issues/464) raises the format to 5 before v3.0.0 is released, and is not built. Space pins the last format 4 commit until then. The move is its own PR: a new pin, `format: 5` in the example documents, and whatever its breaking changes reach.
- **Can Space edit a map with levels by painting it?** Its map tab only shows one ([Building scenarios](docs/building.md#moving)). The Files tab edits the map's text.

# Art in a look

[Plan #98](https://github.com/bardic-inspiration/space/issues/98) · [Plan #25, phase 3](https://github.com/bardic-inspiration/space/issues/25) · `src/present/art.ts`, `src/forms/`, `src/board/` · extend [The studio](../docs/studio.md#art), [The board](../docs/board.md#art), [The project](../docs/project.md#art) and [The bundled examples](../docs/examples.md).

Images are built: [`art` in a presentation file](../docs/studio.md#art). What follows is designed and not built.

## Models

An entry under `art` may give `model` in place of `image`, and `turn`:

```yaml
art:
  instruments:
    creature:
      entities: { haldo: { model: art/haldo.glb, turn: 90 } }
  scenery:
    - { model: art/tower.glb, at: [3, 4, 0], size: 2, turn: 90 }
```

`.glb`, `.gltf` and `.obj`, static: no animation plays. A `.gltf`'s buffers and textures and an `.obj`'s `.mtl` and textures are read from beside it, inside the look's folder. A model stands on its cell's surface, centered on its footprint, scaled so that its base fits `size` cells, and turned by `turn` degrees. Its footprint and what a click picks are the token's, whatever the model's shape.

What goes wrong with a model is an issue as it is for an image, and that piece or scenery item falls back to the plain form. A look switch, a scenario change and disposing a board release every geometry and material a model brought, as they do an image's texture.

The Citadel's `illustrated` look gains a figurine and a piece of scenery. The docs give the export settings each format needs and the companion files it reads.

## Not changing

The [board entry](board.md) of the package takes no art.

**Design choice.** Why: plan #25 puts art in presentation files, opted into per scenario, with the plain board as the fallback. `art` is one key so that a look without it is unchanged and a mistake in it can be set aside whole. Paths stay in the look's folder so that a project can't read outside itself. Test files for each format are written by a script in the repo or by hand, because a session can't run a modeling tool; the owner trying a file exported from their own tool is listed in the final PR and holds nothing up. The formats and the key names were the planner's calls.

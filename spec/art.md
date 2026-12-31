# Art in a look

[Plan #98](https://github.com/bardic-inspiration/space/issues/98) · [Plan #25, phase 3](https://github.com/bardic-inspiration/space/issues/25) · `src/present/`, `src/forms/`, `src/board/board.ts`, `src/project/` · extend [The studio](../docs/studio.md), [The board](../docs/board.md), [The project](../docs/project.md) and [The bundled examples](../docs/examples.md).

## Where art is written

An author makes images and models in other tools and names them in a presentation file, under `art`. Space loads and draws them. Core still decides terrain, occupancy and legal moves, and the forms still decide footprints and what a click picks.

```yaml
art:
  scenarios: [citadel]            # the scenarios this art is for
  background:                     # a flat map only
    image: art/citadel/floor.webp
    cells: [0, 0, 24, 16]         # x, y, width, height in cells; the whole map by default
  instruments:
    creature:                     # the name of an instrument of this look
      image: art/hero.png         # image or model, one of them
      size: 1                     # side of what is drawn, in cells per cell of footprint; 1 by default
      anchor: [0.5, 0.5]          # the point of an image that sits at the footprint's center
      by: self.role               # optional: an expression that picks from values
      values: { guard: { image: art/guard.png } }
      entities: { haldo: { model: art/haldo.glb, turn: 90 } }
    hand:                         # a cards instrument
      faces: "art/cards/{face}.png"   # {face} is rank and suit, such as QD; {card} is the number
      back: art/cards/back.png
  scenery:
    - { image: art/rug.png, at: [4, 6], size: 3 }
    - { model: art/tower.glb, at: [3, 4, 0], size: 2, turn: 90 }
```

- **Opting in.** Art is drawn only in the scenarios `scenarios` lists, so two scenarios of one ruleset choose separately. Every other scenario gets the same look without its art. The board with no art stays the default and the fallback.
- **Which art a piece gets:** its entry in `entities`, else the entry of `values` that `by` gives, else the instrument's own, else the plain form.
- **Paths** are relative to the look file's folder, `studio/presentation/<ruleset>/`, and stay inside it: no `..`, no leading `/`, no URL. The extension gives the format. Files are read when a look that names them is shown, not when the project opens, from a folder and from the bundled examples alike.
- **What goes wrong** is an issue that names the look file, the key and the asset: a missing, unreadable, corrupt or unsupported file, a path outside the folder, a `background` on a map with levels, an instrument the look doesn't have. That one piece, pile, background or scenery item falls back to the plain form, and the rest keep their art. A mistake under `art` never costs the rest of the look.
- **A card face down** draws `back`, or the plain back. The face of a card the viewer can't see is never loaded.
- **Not changing:** selection, marks, effects, heatmaps and the debug overlay draw over art. Cells and pieces are picked as without it. The site's content security policy stays as it is. The [board entry](board.md) of the package takes no art. A look switch, a scenario change and disposing a board release every texture, geometry and material that art brought.

Art changes no record, variant hash or replay position (INV-1).

## Images

`.png`, `.jpg`, `.jpeg` and `.webp`. An image is drawn flat on the ground for a background and scenery, on a token's face for a piece, and on a card for `faces` and `back`. `size` and `anchor` are in board cells, and a piece on a map with levels sits at its cell's height.

The bundled examples gain a look named `illustrated` for the Citadel and one for gin rummy, each beside its `default`, which stays as it is. Their images are drawn for this repo and carry its license; no third party's art is added. [Notices](../docs/examples.md#notices) says so.

## Models

`.glb`, `.gltf` and `.obj`, static: no animation plays. A `.gltf`'s buffers and textures and an `.obj`'s `.mtl` and textures are read from beside it, inside the look's folder. A model stands on its cell's surface, centered on its footprint, scaled so that its base fits `size` cells, and turned by `turn` degrees. Its footprint and what a click picks are the token's, whatever the model's shape.

The Citadel's `illustrated` look gains a figurine and a piece of scenery. The docs give the export settings each format needs and the companion files it reads.

**Design choice.** Why: plan #25 puts art in presentation files, opted into per scenario, with the plain board as the fallback. `art` is one key so that a look without it is unchanged and a mistake in it can be set aside whole. Paths stay in the look's folder so that a project can't read outside itself. Test files for each format are written by a script in the repo or by hand, because a session can't run a modeling tool; the owner trying a file exported from their own tool is listed in the final PR and holds nothing up. The formats, the key names and the limits on `background` were the planner's calls.

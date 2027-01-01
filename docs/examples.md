# The bundled examples

Space ships core's eleven rulesets with their 18 scenarios, and a `studio/` folder of its own under [`examples/`](../examples).

It opens on **The Citadel**, a variant of `pathfinder-2e-slice`: the roadside ambush's fighter, cleric and three goblin warriors on another map. Pathfinder opens in under a second, where D&D takes several.

| Ruleset | Variants | Looks | Metrics |
|---|---|---|---|
| `pathfinder-2e-slice` | `citadel` | `default`, `illustrated` | yes |
| `dnd-5e-2024` | `pack-hunters`, `open-field` | `default` | yes |
| `battleship` | | `default` | |
| `holdem` | | `default`, `ledger` | yes |
| `checkers` | | `default` | |
| `junkyard` | | | yes |
| `chess` | | `default` | |
| `international-draughts` | | `default` | |
| `spades` | | `default` | |
| `gin-rummy` | | `default`, `illustrated` | |
| `seven-card-stud` | | `default` | |

A ruleset with no look gets the default instruments. Draughts' look marks no one to decide, since its state doesn't say who (#69). No two entries of one legend are closer than a distance of 8 in OKLab, times 100. An intent's sentence can name who acts as `{agent}`.

## The fights: D&D and Pathfinder

Both `default` looks give each creature an icon for its role and its side's color, dim one that is out of the fight, and give it an HP bar, which shows on hover, focus or selection. The log is cut into rounds and turns.

- **D&D** draws a dropped weapon or item, with a square under it that shows when a creature stands on it, and what glows, is spread or lies over cells. It looks its layers apart: difficult ground, stairs, ladders, water, bars, low walls, obscurement, dim light and darkness, and ice. Effects mark a weapon's hit and miss, a spell on its target, the aim of an area spell and those caught in it, and a saving throw.
- **Pathfinder** marks a loss of Hit Points and a check.

The log has a sentence for every intent chosen in seeds 1 to 3 of the two rulesets' scenarios, and for every signal emitted ten times or more, but for those that only wire rules together. `tests/looks.test.ts` lists those, with why.

**Metrics.** `rounds`, `standing`, `damage`, and `deaths`, which is where creatures fell, as a heatmap. `standing`, `damage` and hits are also split by side: `First` is the side of the first creature the scenario lists, which in core's scenarios is the party (red in the duel), and `Other` is the rest. In Pathfinder no signal says who dealt damage, so a side's damage and hits are what the other side lost, and the times it did. D&D also counts `bloodied` and `bigHits`.

## The illustrated looks

Two looks named `illustrated` show a look's [art](studio.md#art). Each is its ruleset's `default` look with pictures and models added, and `default` is still what opens.

- **The Citadel** has a flagstone floor as its background, a rug as scenery, and a painted counter for the fighter, the cleric and the goblin warriors, picked by name. Three models stand on it, one in each format: the third goblin is a figurine (`goblin.glb`), and a stone column (`column.gltf`, with `column.bin` and `stone.png`) and a crate (`crate.obj`, with `crate.mtl` and `wood.jpg`) are scenery. The roadside ambush is not listed, so it gets the same look with no art.
- **Gin rummy** has a picture for each of the 52 faces and one for the back.

Between them they use PNG, JPEG and WebP. [`dev/art/make.mjs`](../dev/art/make.mjs) draws every one of the images, and `tests/art.test.ts` holds the folders to its list. [`dev/art/models.mjs`](../dev/art/models.mjs) writes the models a byte at a time, with no modeling tool, and `tests/model.test.ts` holds each file to what it writes.

## What a form can't do

- An intent's `target` is a string, so a sentence shows the entity's id and not its chip.
- A sentence can't put words to a number: a Pathfinder check gives its degree as 0 to 3.
- An effect can't draw a spell's area: no D&D signal carries its cells. Nor is the area of a lasting spell drawn, past what it does to the ground.

## Notices

D&D's material is under CC-BY-4.0 and the Pathfinder slice's under the ORC License, which asks for its notice wherever the material goes. The build copies core's `NOTICE.md` into the site, and the match menu links to it.

The images and models of the `illustrated` looks are no third party's. They are made for this repository by scripts in it, and are under its own [license](../LICENSE), as the rest of `examples/studio/` is.

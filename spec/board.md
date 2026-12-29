# A board for the Library map editor

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · [Space #87](https://github.com/bardic-inspiration/space/issues/87) · extend [Board](../docs/board.md) and `docs/package.md`.

## A map before a match

An author can work with an empty map or placed pieces without compiling a game or mounting Studio. The host dynamically imports `@bardic-inspiration/space/board`. The entry exports the following surface and its referenced types. `SpaceMap` is Core's plain resolved map. Coordinates are zero-based, from the top left, with positive z upwards. A vertical map keeps z even on the ground.

```ts
type Cell = { x: number, y: number, z?: number }
type Token = { id: string, at: Cell, size?: number, label?: string }
type Scene = { map: SpaceMap, tokens: readonly Token[] }
type Selection = { entity?: string, cell?: Cell }
type Look = { background?: string, ink?: string, accent?: string }
type BoardHandle = {
  show(scene: Scene): void
  setLevel(level: number | null): void
  setLook(look: Look): void
  setSelection(selection: Selection | null): void
  fit(): void
  zoom(factor: number): void
  setTilt(tilted: boolean): void
  dispose(): void
}
declare function mountBoard(element: HTMLElement, options: {
  onPick(cell: Cell | null, entity: string | null): void
  onPointer?(event: BoardPointer): boolean
}): BoardHandle
declare function refusedCell(at: Cell, map: SpaceMap, size?: number): string | null
```

`show` replaces the immutable scene, including deletions. `onPointer` receives the board's [down, move and up events](../src/board/board.ts) in map coordinates. Returning true claims the gesture for editing. An unclaimed click reports the picked cell and piece, with null for absence. Library owns the tools, palette, undo and saved geometry. Space reuses Studio's renderer, camera, selection, [level cuts](../src/board/level.ts) and [footprint check](../src/build/footing.ts). No React component, global board registry, live match or function-valued presentation has to cross the boundary.

## What a pick means

- All levels (`null`) picks the top visible surface. An integer cut picks that level and hides what is above it. An off-grid pick gives no cell. Reject invalid cuts. Tilting, fitting and zooming retain map coordinates.
- A token occupies a square of positive integer side `size`, default one, from its lowest corner. Check every covered cell on the **uncut** map at the placement level. Reject an out-of-bounds corner or even one solid cell with a reason. Core decides legal movement, support, headroom and overlap. A clear footprint alone does not prove that a Large creature fits a 3D encounter.
- Test a bridge with an open underpass at z=0 and 1, solid deck at 2 and air at 3 and 4. At the same x,y pick 0 through a cut and 3 from above, upright and tilted. Select a two-by-two token from every covered cell. Reject a blocked corner and an overhanging edge.

**Design choice.** Supply a small map-and-token view so Library can edit before a scenario exists. Swapping a look, changing a cut or camera and selecting never mutate the input, match bytes, variant hash or cursor (INV-1). A failed WebGL mount throws an exported `BoardUnavailable` error after cleanup so [Library #1037](https://github.com/bardic-inspiration/ttrpg-library/issues/1037) can offer its keyboard grid. Disposal can run twice. Release the canvas, listeners, observers, animation frames, textures and GPU resources. No detached canvas sends events. Test two hosts and remounting one while the other remains live.

Studio's vertical map still opens for text editing as described in [Building scenarios](../docs/building.md#moving).

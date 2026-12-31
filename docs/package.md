# The engine as a package

How a site that is not the Studio installs the engine and the board, what it imports, and what it has to serve. The clients themselves are in [Workers](workers.md), and what names a run is in [Compiled once](inspecting.md#compiled-once).

## One implementation, two hosts

[`src/engine/index.ts`](../src/engine/index.ts) is the engine's entry. The Studio takes the engine's operations from it, and the package is that same file built. Every other module of the engine, and the messages to its workers, are private: `tests/entry.test.ts` fails when a file of the Studio reaches behind the entry for something the entry offers.

| Import | What it gives |
|---|---|
| `@bardic-inspiration/space/engine` | `makeRun`, `rulesHash`, `variantHash`, `compileRules`, `loadInput`, `compileInput`, `SessionClient`, `BatchPool`, `InputErrors`, `Cancelled`, `Incompatible`, `StateCache`, `decisionsOf`, `choiceOf`, `compileMetrics`, `measure`, `runJob`, `failed`, `hashLog`, `CORE_COMMIT`, and the types they take and give, `EngineWorker` among them |
| `@bardic-inspiration/space/manifest` | `manifest: { version, spaceCommit, coreCommit, coreFormat }`: the package's version, the full Space and core commits, and the format of the documents core reads. The module imports nothing. |
| `@bardic-inspiration/space/board` | `mountBoard`, `refusedCell`, `BoardUnavailable`, and the types `BoardHandle`, `BoardOptions`, `BoardPointer`, `Scene`, `Token`, `Cell`, `Selection`, `Look` and `SpaceMap`: [the board in a page of your own](#the-board-in-a-page-of-your-own). Three.js is bundled in it. |

The engine reaches no React, Three.js, editor, YAML, example or ruleset data, and reads no file. A host hands it documents as plain values. Core and the two packages core needs are bundled, once, in a chunk the entries and both workers share, so the package has no dependencies and a host needs no alias, no global and no build step for it.

Importing the engine, the manifest or a worker loads no Three.js: it is in the board's files alone. `release.json` lists under `reach` the files each entry and worker loads when it is imported, with the modules and packages in them, and the second host's test reads it. The board loads the chunk that holds core as well, the same file the engine loads, because the Studio's forms it draws with read a look's expressions through core.

## Packing

`npm run pack:space` builds `dist/package/space/` and packs it to `dist/package/bardic-inspiration-space-<version>.tgz`. Nothing is published, and the package is marked private so that it can't be. `dist/package/release.json` says what was built: the version, both commits, the tarball's integrity, the Studio modules that went in, the packages bundled and what each entry reaches. None of it is committed.

The version is the Studio's, from `package.json`. `spaceCommit` is the commit checked out, with `-dirty` after it when the checkout holds changes no commit has. The same commit packs to the same integrity.

The tarball holds JavaScript modules, the two module workers as files of their own, their declarations, Space's license and the license of each bundled package under `licenses/`, Three.js among them. The declarations are those a consumer's compiler reads from an entry: the board's name its own types, core's map and the footprint check, and nothing of Three.js. Core's notices are not in it: they go with the rulesets, which a host brings itself.

## Installing

```sh
npm install ./bardic-inspiration-space-0.1.0.tgz
```

The lockfile then holds the tarball's path and its integrity, and `npm ci` refuses any other file. A host keeps the tarball where its lockfile says.

```ts
import { manifest } from '@bardic-inspiration/space/manifest';

// The pair this site pinned. A package that differs is refused where the tester sees it, and nothing is played.
const pinned = { coreCommit: 'd9de106239b048b525c7217ceea5d114017ab8b7', coreFormat: 4 };

async function start() {
  const differs = (['coreCommit', 'coreFormat'] as const).filter((field) => manifest[field] !== pinned[field]);
  if (differs.length > 0) throw new Error(`the engine is not the one pinned: ${differs.join(', ')}`);

  const { makeRun, SessionClient, decisionsOf } = await import('@bardic-inspiration/space/engine');
  const run = await makeRun(input);            // the host's documents, in the order core loads them
  const session = new SessionClient();         // no worker yet: one is made at the first request
  const evidence = await session.play(run, 1);
  console.log(evidence.record.logHash, decisionsOf(evidence.log).length);
}
```

The manifest is four values and imports nothing, so a page that imports it at the top carries none of the engine and none of core for it. The engine arrives with the `import()`, when the tester starts.

The host also checks its own data before it starts: the ruleset version it pinned against the one each ruleset document holds, and a digest of each document in order. The manifest says nothing of the data, which is the host's.

Node 22 imports the engine with no DOM. `compileInput(run.input)` and `runJob(compiled, run.hash, seed, null)` play a seed there. The declarations name nothing of the DOM, so a host typechecks them with `"lib": ["ES2023"]` alone. The two clients make a `Worker` unless they are given a function that makes an `EngineWorker`, so as they stand they are for a browser.

## The board in a page of your own

A host draws a map and the pieces on it with the Studio's own board: its renderer, camera, selection, [level cuts](board.md#looking-into-a-map) and [footprint check](building.md#where-an-entity-may-be-put). It needs no ruleset, no scenario, no match and no look file, so an author can work on a map before any scenario exists. Nothing of React crosses, there is no registry of boards, and each mount is its own.

```ts
const { mountBoard, refusedCell, BoardUnavailable } = await import('@bardic-inspiration/space/board');

let board;
try {
  board = mountBoard(element, {
    onPick: (cell, entity) => select(cell, entity),     // a click no tool took
    onPointer: (event) => brush.takes(event),           // true as it goes down: the gesture is the tool's
  });
} catch (error) {
  if (error instanceof BoardUnavailable) return showKeyboardGrid();
  throw error;
}
board.show({ map, tokens: [{ id: 'ogre', at: { x: 0, y: 0, z: 3 }, size: 2, label: 'Ogre' }] });
board.setLevel(0);
```

```ts
type Cell = { x: number, y: number, z?: number }
type Token = { id: string, at: Cell, size?: number, label?: string }
type Scene = { map: SpaceMap, tokens: readonly Token[] }
type Selection = { entity?: string, cell?: Cell }
type Look = { background?: string, ink?: string, accent?: string }
type BoardPointer = { type: 'down' | 'move' | 'up', point: { x: number, y: number, h?: number }, cell: Cell | null, entity: string | null, shift: boolean, alt: boolean }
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
```

**The scene.** `SpaceMap` is core's plain resolved map. Coordinates count from zero at the top left, and `z` counts levels upwards; on a map with levels a token with no `z` stands on level 0. `show` puts a scene in place of the one before, so a piece the new one lacks is gone. The scene is read and never written: a frozen one works. A token covers a square `size` cells on a side from `at`, its lowest corner, one cell when absent; a size that is not a whole number above zero, and an id given twice, are refused. A token is drawn as a counter with the first letters of its `label`, or of its id. The map's layers are drawn as the Studio draws them with no look: a number along a ramp, any other value in a color of the palette, and nothing for a layer's default.

**The element** gives the board its size, and the board follows it as it changes. The canvas fills it. The board's colors are the CSS variables the Studio's theme sets, read from the element, each with a light default: `--board`, `--plane`, `--grid`, `--ink`, `--muted`, `--face`, `--accent`, `--good`, `--bad` and `--dim`. `setLook` puts colors of the host's own over them, each written `#rrggbb`: `background` is behind the map and is its ground, `ink` its lines and solid edges, `accent` the selection. Anything else is refused, and no function is part of a look.

**The view.** `fit` shows the whole map, `zoom` multiplies how much of it is in view, so a factor under one comes closer, and `setTilt` looks at it from the side. A wheel zooms about the pointer and a drag pans, as in the Studio. `setLevel` cuts a map with levels at one of them and `null` shows all of it. A level that is not a whole number, or that the map lacks, is refused with a `RangeError` and the level stays; a scene whose map lacks the level in hand is shown whole. `setSelection` outlines a cell and rings a piece, as wide as the cells it covers.

**A pick.** A click that no tool took calls `onPick` with the cell and the piece under the pointer, each `null` when there is none: off the grid, or before any scene, both are. With all levels shown the cell is the one that rests on top of the column the line of sight meets; cut at a level, it is the cell of that level, and what is above is neither drawn nor picked. So under a bridge whose deck is solid on level 2, the same square is picked on level 3 from above and on level 0 through a cut, upright and tilted. A piece is picked from any of its cells. Tilted, a line of sight that passes under a deck meets that column too.

**A gesture.** `onPointer` is told of every pointer going down, in the map's coordinates. Returning `true` takes the gesture: its moves and its release then go to `onPointer`, and the board neither pans nor picks. Otherwise the page hears no more of it, a drag pans and a click picks. Painting, undo, the palette and what is saved are the host's.

**Where a piece may stand.** `refusedCell(at, map, size)` answers for the map as the host holds it, whole, whatever level the board is cut at: a corner off the map, a square that leaves it, and a square with even one solid cell on the level of `at` are refused, each with a sentence that says why; otherwise it gives `null`. That is all it answers. Whether a creature is supported, has headroom, overlaps another or may move there is core's to say when the scenario is compiled and played: a Large creature in the air over a ravine has a clear footprint.

**INV-1.** The board holds no match. Showing a scene, fitting, zooming, tilting, cutting at a level, selecting and changing the look change no record, variant hash or replay position, and leave the scene as it was given.

**When it can't draw.** `mountBoard` throws `BoardUnavailable` when the page gives it no WebGL. It is an `Error` with the reason as its `cause`, and nothing of the board is left on the element.

**Disposal.** `dispose` gives back the canvas, its listeners, the resize observer, the frame it had asked for, every texture and geometry, and the WebGL context itself, at once: a page has few contexts, and a board mounted and disposed of twenty times leaves the one beside it drawing. A second `dispose` does nothing, and so does anything else asked of a board that was disposed of. A canvas that was disposed of, or that the host took out of the page, calls nothing. Two boards on one page share nothing.

## What a host serves

- **A bundler that follows `new URL('./file.js', import.meta.url)`.** That is how the clients name their workers, and Vite needs no setting for it. Each worker is built as a file of the host's own, beside its other assets, so a site under a base path such as `/library/playtest/` serves them from under that base. The engine asks for nothing outside it.
- **Module workers from the page's own origin.** A content security policy needs `script-src 'self'` and `worker-src 'self'`. Nothing is evaluated from a string, so it needs no `unsafe-eval`, and no `blob:`.
- **Loading on demand.** Importing the entry starts no worker and fetches nothing. A host that imports it with `import()` loads none of it, core included, until then. A worker is fetched when its client is first asked for something.
- **One core for each realm.** The page has one copy and each worker has one, since a worker shares no module with its page.
- **A worker that can't be loaded** rejects what was asked of it with "the session worker failed" or "the batch worker failed", and the next request makes another.
- **The notices of the rulesets it ships.** A site that ships 5e material shows the [SRD 5.2.1 notice](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/NOTICE.md).

## The second host

`npm run test:consumer` proves the tarball, the engine and the board, in a host that is not the Studio. It needs `npm run pack:space` first, and `npm run validate` runs both.

[`tests/consumer/fixture/`](../tests/consumer/fixture) is a small Vite site with no framework. The test copies it to a folder outside the checkout and installs the tarball there by path, then from the lockfile alone. Its page is the example above: the manifest imported at the top, and the engine on starting. The test typechecks the site with no alias, with the package's declarations checked too, typechecks a Node script of it with no DOM library, and builds it for `/library/playtest/`. Its data is core's own 5e documents as plain values: the inputs of `worg-vs-scout` and `gatehouse`, with a digest of each, and the ruleset version, in the site's pin.

It then plays seed 1 of both in Node, and drives the built page in Chromium under a policy of `script-src 'self'; worker-src 'self'`:

- Before the tester starts, the page has fetched one small script, which holds the manifest and nothing of core, and no engine, data or worker. Nothing is asked for outside the base.
- Core's record of each match is the same bytes from core's own file, Node, the session worker and a batch worker: 584 entries, 29 decisions and `4082cf84` for Worg vs Scout, and 2,149, 84 and `2f705e33` for the Gatehouse.
- The log folds at setup, at a decision and at its end. The same choice made again gives the parent's log, another gives a match of its own, and the parent is unchanged and still replays.
- An altered log and a match of another variant are refused by name. A bad binding arrives as core's issue. A cancelled batch and a cancelled play settle once and the clients play again. Changed content plays under rules of its own, and the first run still under its.
- A missing worker file, a package that is not the pinned one, data of another ruleset version and a data file that was changed are each said on the page, and nothing is played.
- A seed asked as `1` and as `'1'` is refused as asked twice, and a batch whose `onRecord` throws rejects and leaves the pool free.

The fixture's second page, built apart for `/library/maps/`, is a map editor's: it loads the board when the editor is opened, and mounts it on a ravine with a bridge and on a flat field, both written as plain values. The test finds where a cell is drawn only from what the board tells the page, and then:

- Before the editor is opened the page has fetched no Three.js, and after it nothing from outside its base, no worker and no data.
- The bridge's square is picked on level 3 from above and on level 0 through a cut, upright, tilted and zoomed. A cut the map lacks is refused.
- A Large token is picked from each of its four cells. A solid corner, an overhanging edge and a corner off the map are refused, with the board cut and the map whole.
- A click off the grid gives no cell, an empty scene is drawn, and a tool that takes a press is told the whole gesture while the board neither pans nor picks.
- INV-1: with seed 1 of Worg vs Scout played beside the board by the same package, the record's bytes, the variant hash, the cursor and the frozen scene are the same after each view control and look.
- WebGL that fails throws `BoardUnavailable` and leaves the element as it was. Two boards answer apart; one is disposed of twice and remounted twenty times beside the other, which keeps its context and its picture; and a canvas that was disposed of or detached calls nothing.

`SPACE_CONSUMER_KEEP=1 npm run test:consumer` leaves the built host in place and prints where.

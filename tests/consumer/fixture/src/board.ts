// A second host of the board: a page that edits maps before any scenario
// exists. All it knows of Space is the installed package, and it loads the
// board, and Three.js with it, only when the editor is opened.

import type { BoardHandle, BoardPointer, Cell, Scene, Selection, SpaceMap } from '@bardic-inspiration/space/board';
import './board.css';

type Api = typeof import('@bardic-inspiration/space/board');

/** One mounted board, and what it has told the page. */
export interface Host {
  handle: BoardHandle;
  canvas: HTMLCanvasElement;
  picks: { cell: Cell | null; entity: string | null }[];
  pointers: BoardPointer[];
  /** Whether the page's tool takes the next gesture, as a brush would. */
  claim: boolean;
}

/** What the page leaves on its window once opened. */
export interface Maps {
  api: Api;
  scenes: Record<string, Scene>;
  hosts: Record<string, Host>;
  /** Mounts a board in the element with an id, in place of nothing: the page disposes of the one before itself. */
  mount(id: string): Host;
  /** How many colors a board's canvas shows once it has drawn, with a selection or none: one that drew nothing shows one. */
  inked(id: string, selection?: Selection | null): Promise<number>;
  /** Plays seed 1 of a scenario of the playtest's data beside the boards, with the engine of the same package. */
  match(scenario: string): Promise<Match>;
}

type Engine = typeof import('@bardic-inspiration/space/engine');
export interface Match {
  engine: Engine;
  run: import('@bardic-inspiration/space/engine').Run;
  session: import('@bardic-inspiration/space/engine').SessionClient;
  evidence: import('@bardic-inspiration/space/engine').MatchEvidence;
}

const solid = (x: number, y: number, levels: number[]) => levels.map((z) => ({ x, y, z }));
const rows = [0, 1, 2, 3, 4];

// A ravine three squares wide between two banks three levels high. A bridge crosses it on row 2:
// open under it on levels 0 and 1, its deck solid on level 2, and air over it on 3 and 4.
// One rock stands in the ravine at (3, 0), on level 0.
const blocks = [
  ...[0, 1, 5, 6].flatMap((x) => rows.flatMap((y) => solid(x, y, [0, 1, 2]))),
  ...[2, 3, 4].flatMap((x) => solid(x, 2, [2])),
  ...solid(3, 0, [0]),
];
const bridge: SpaceMap = {
  id: 'ravine', grid: 'square', adjacency: 8, corners: 'open', unit: 5, width: 7, height: 5, levels: 5,
  defaults: { terrain: 'open' },
  cells: [{ x: 2, y: 4, z: 0, values: { terrain: 'water' } }, { x: 3, y: 4, z: 0, values: { terrain: 'water' } }],
  blocksMove: blocks, blocksSight: blocks, places: {},
};
const field: SpaceMap = {
  id: 'field', grid: 'square', adjacency: 8, corners: 'open', unit: 5, width: 4, height: 4,
  defaults: {}, cells: [], blocksMove: [], blocksSight: [], places: {},
};

/** Frozen all the way down: a board that wrote to its scene would throw. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) frozen(part);
  }
  return value;
}

const scenes: Record<string, Scene> = frozen({
  empty: { map: bridge, tokens: [] },
  // A Large ogre on the west bank, and a scout on the bridge's deck.
  bridge: { map: bridge, tokens: [{ id: 'ogre', at: { x: 0, y: 0, z: 3 }, size: 2, label: 'Ogre' }, { id: 'scout', at: { x: 4, y: 2, z: 3 } }] },
  field: { map: field, tokens: [{ id: 'pawn', at: { x: 1, y: 1 } }] },
});

const say = (text: string) => { document.getElementById('status')!.textContent = text; };

document.getElementById('open')!.addEventListener('click', async () => {
  try {
    const api = await import('@bardic-inspiration/space/board');
    const hosts: Record<string, Host> = {};
    const maps: Maps = {
      api, scenes, hosts,
      mount(id) {
        const element = document.getElementById(id)!;
        const host: Host = { handle: null as unknown as BoardHandle, canvas: null as unknown as HTMLCanvasElement, picks: [], pointers: [], claim: false };
        host.handle = api.mountBoard(element, {
          onPick: (cell, entity) => void host.picks.push({ cell, entity }),
          onPointer: (event) => {
            host.pointers.push(event);
            return host.claim;
          },
        });
        host.canvas = element.querySelector('canvas')!;
        hosts[id] = host;
        return host;
      },
      async inked(id, selection = null) {
        const { handle, canvas } = hosts[id];
        const copy = document.createElement('canvas');
        [copy.width, copy.height] = [280, 210];
        const context = copy.getContext('2d', { willReadFrequently: true })!;
        // Selecting asks the board for a frame. Asked first, it draws first in the next frame, and the copy is taken after it.
        await new Promise((resolve) => requestAnimationFrame(resolve));
        handle.setSelection(selection);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        context.drawImage(canvas, 0, 0, copy.width, copy.height);
        const colors = new Set<number>();
        const { data } = context.getImageData(0, 0, copy.width, copy.height);
        for (let at = 0; at < data.length; at += 4) colors.add((data[at] << 16) | (data[at + 1] << 8) | data[at + 2]);
        return colors.size;
      },
      async match(scenario) {
        const engine = await import('@bardic-inspiration/space/engine');
        const run = await engine.makeRun(await (await fetch(`${import.meta.env.BASE_URL}data/${scenario}.json`)).json());
        const session = new engine.SessionClient();
        return { engine, run, session, evidence: await session.play(run, 1) };
      },
    };
    (window as unknown as { maps: Maps }).maps = maps;
    say('Opened.');
  } catch (error) {
    say(`Failed: ${(error as Error).message}`);
  }
});

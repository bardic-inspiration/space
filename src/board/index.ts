// The board's entry: the one module a host other than the Studio imports to
// draw a map and the pieces on it (`docs/package.md`). It mounts the Studio's
// own board on a map and tokens given as plain values, with no ruleset, no
// match and no look file. The package is this file built, and a host loads it
// with `import()`: Three.js comes with it, and with nothing else.

import type { Cell, SpaceMap, State } from '../core.ts';
import type { BoundMap, LayerLook, MapItem } from '../forms/map.ts';
import { mapForm } from '../forms/map.ts';
import { RAMP } from '../forms/form.ts';
import { cutAt, reliefOf } from '../forms/relief.ts';
import { NEUTRAL, spread, stand, tokenForm, type BoundToken, type TokenItem } from '../forms/token.ts';
import { Board, type Staged } from './board.ts';

export { refusedCell } from '../build/footing.ts';
export type { Cell, SpaceMap };

/** A piece: `size` cells on a side from `at`, its lowest corner, and one cell when absent. */
export interface Token {
  id: string;
  at: Cell;
  size?: number;
  /** What is written on it and said of it; its id when absent. */
  label?: string;
}

/** What a board shows. It is read and never changed. */
export interface Scene {
  map: SpaceMap;
  tokens: readonly Token[];
}

export interface Selection {
  entity?: string;
  cell?: Cell;
}

/** Colors of the host's own, as `#rrggbb`. One left out is the page's: the CSS variable `--board`, `--ink` or `--accent` on the element. */
export interface Look {
  /** Behind the map, and the map's ground. */
  background?: string;
  ink?: string;
  /** The selection. */
  accent?: string;
}

/** A pointer going down, moving or coming up over the board, in the map's coordinates. */
export interface BoardPointer {
  type: 'down' | 'move' | 'up';
  /** Where on the ground: cell `(x, y)` is the square from `(x, y)` to `(x + 1, y + 1)`. `h` is the height it was met at, on a map with levels. */
  point: { x: number; y: number; h?: number };
  /** The cell under the pointer; null off the grid. */
  cell: Cell | null;
  /** The piece under the pointer. */
  entity: string | null;
  shift: boolean;
  alt: boolean;
}

export interface BoardHandle {
  /** Shows a scene in place of the one before: a piece it lacks is gone. */
  show(scene: Scene): void;
  /** Cuts the map at a level, or shows all of it with `null`. */
  setLevel(level: number | null): void;
  setLook(look: Look): void;
  setSelection(selection: Selection | null): void;
  /** Fits the whole map in view. */
  fit(): void;
  /** Multiplies how much of the map is in view: under one comes closer. */
  zoom(factor: number): void;
  setTilt(tilted: boolean): void;
  /** Gives back the canvas and all the board holds. Nothing is called after it, and a second call does nothing. */
  dispose(): void;
}

export interface BoardOptions {
  /** A click no tool took: the cell and the piece under it, each null when there is none. */
  onPick(cell: Cell | null, entity: string | null): void;
  /** Every pointer going down, and its moves and release once taken. Returning true as it goes down takes the gesture: it then neither pans nor picks. */
  onPointer?(event: BoardPointer): boolean;
}

/** Thrown by `mountBoard` when the page can't draw the board, as with no WebGL. Nothing is left on the element. */
export class BoardUnavailable extends Error {
  constructor(cause: unknown) {
    super(`The board can’t be drawn here: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'BoardUnavailable';
  }
}

const HEX = /^#[0-9a-f]{6}$/i;
/** A board reads no state of a match: this stands where the Studio's board has one. */
const NO_STATE = {} as State;

/** A map's layers as the board draws them with no look: a number along a ramp, and any other value in a color of the palette. */
function layersOf(map: SpaceMap): LayerLook[] {
  return Object.entries(map.defaults).map(([name, value]) => ({
    name, type: typeof value === 'number' ? 'number' : 'values', mutable: false, default: value, values: new Map(), ramp: RAMP,
  }));
}

function checkScene(scene: Scene): void {
  const { map, tokens } = scene;
  if (!Number.isInteger(map?.width) || !Number.isInteger(map?.height) || map.width < 1 || map.height < 1) throw new TypeError('A scene needs a map with a width and a height.');
  const lacks = (['defaults', 'cells', 'blocksMove'] as const).find((part) => (part === 'defaults' ? typeof map.defaults !== 'object' || map.defaults === null : !Array.isArray(map[part])));
  if (lacks) throw new TypeError(`A scene needs a map as core resolves one: this one has no ${lacks}.`);
  if (!Array.isArray(tokens)) throw new TypeError('A scene needs a list of tokens, which may be empty.');
  const ids = new Set<string>();
  for (const token of tokens) {
    if (typeof token?.id !== 'string') throw new TypeError(`A token needs an id that is text: ${String(token?.id)} is not.`);
    if (token.label !== undefined && typeof token.label !== 'string') throw new TypeError(`The label of "${token.id}" is text: ${String(token.label)} is not.`);
    if (ids.has(token.id)) throw new TypeError(`Two tokens have the id "${token.id}".`);
    ids.add(token.id);
    if (token.size !== undefined && (!Number.isInteger(token.size) || token.size < 1)) throw new RangeError(`The size of "${token.id}" is ${token.size}: it is a whole number of cells, one or more.`);
    if (![token.at?.x, token.at?.y, token.at?.z ?? 0].every(Number.isInteger)) throw new TypeError(`"${token.id}" needs a cell to stand at.`);
  }
}

/** The scene's items, on the map as it is cut. */
function layoutOf(scene: Scene, map: SpaceMap, instruments: { container: Staged['container'] & {}; token: Staged['components'][number] }): ReturnType<Staged['layout']> {
  const relief = reliefOf(map);
  const ground: MapItem = { key: 'map', instrument: 'map', point: { x: 0, y: 0 }, label: map.id ?? 'map', dim: false, map, ...(relief ? { relief } : {}) };
  const tokens = spread(scene.tokens.map((token): TokenItem => {
    const size = token.size ?? 1;
    // A map with levels has every piece on one of them: the ground is level 0.
    const corner: Cell = map.levels === undefined ? { x: token.at.x, y: token.at.y } : { x: token.at.x, y: token.at.y, z: token.at.z ?? 0 };
    const point = { x: corner.x + size / 2, y: corner.y + size / 2, ...(corner.z === undefined ? {} : { h: corner.z }) };
    return stand({ key: `token:${token.id}`, instrument: 'token', entity: token.id, label: token.label ?? token.id, dim: false, color: NEUTRAL, scale: 1, point }, size, corner, map);
  }));
  return [{ instrument: instruments.container, items: [ground] }, { instrument: instruments.token, items: tokens }];
}

/**
 * Mounts a board in an element, which gives it its size. It draws nothing
 * until it is shown a scene. Throws `BoardUnavailable` when it can't draw.
 */
export function mountBoard(element: HTMLElement, options: BoardOptions): BoardHandle {
  const before = new Set(element.children);
  let board: Board;
  try {
    board = new Board(element);
  } catch (error) {
    for (const child of [...element.children]) if (!before.has(child)) child.remove();
    throw new BoardUnavailable(error);
  }
  const canvas = [...element.children].find((child): child is HTMLCanvasElement => !before.has(child) && child instanceof HTMLCanvasElement);
  // The canvas fills the element, whatever the host's stylesheet says of canvases. Set as properties, which a policy with no inline styles allows.
  if (canvas) Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%', touchAction: 'none' });
  let scene: Scene | null = null;
  let level: number | null = null;
  let layers = '';
  let staged: Staged | null = null;
  let disposed = false;
  /** A canvas the host took out of the page says nothing, as one that was disposed of. */
  const live = () => !disposed && canvas?.isConnected !== false;

  board.onPick = (pick, cell) => {
    if (live()) options.onPick(cell, pick?.entity ?? null);
  };
  board.onPointer = (event) => {
    if (!live() || !options.onPointer) return false;
    const { type, point, cell, pick, shift, alt } = event;
    return options.onPointer({ type, point, cell, entity: pick?.entity ?? null, shift, alt }) === true;
  };

  const draw = () => {
    if (!scene) return;
    const { map } = scene;
    // The layers a map has are drawn by the map's form, which is mounted for them.
    const now = JSON.stringify(map.defaults);
    if (!staged || now !== layers) {
      layers = now;
      const bound: BoundMap = { name: 'map', doc: { form: 'map' }, layers: layersOf(map), places: {} };
      const container = { name: 'map', form: mapForm, bound } as Staged['container'] & {};
      const token = { name: 'token', form: tokenForm, bound: { name: 'token', of: 'token', doc: { form: 'token' }, label: [], at: null, color: null } satisfies BoundToken } as Staged['components'][number];
      const held = { container, token };
      staged = {
        container, components: [token],
        scenario: { mapAt: () => scene!.map },
        stage: (given) => given,
        layout: (_state, given) => (scene ? layoutOf(scene, given ?? cutAt(scene.map, level), held) : []),
      };
      board.setPresentation(staged);
    }
    const cut = cutAt(map, level);
    board.show(NO_STATE, { map: cut, layout: staged.layout(NO_STATE, cut) });
  };

  return {
    show(next) {
      if (disposed) return;
      checkScene(next);
      scene = next;
      // A level the new map lacks is no cut of it.
      if (level !== null && (next.map.levels === undefined || level >= next.map.levels)) level = null;
      draw();
    },
    setLevel(next) {
      if (disposed) return;
      if (next !== null) {
        const levels = scene?.map.levels;
        if (!Number.isInteger(next)) throw new RangeError(`A level is a whole number or null: ${next} is neither.`);
        if (levels === undefined) throw new RangeError(`There is no level ${next}: the map shown has no levels.`);
        if (next < 0 || next >= levels) throw new RangeError(`There is no level ${next}: the map's levels run from 0 to ${levels - 1}.`);
      }
      level = next;
      draw();
    },
    setLook(look) {
      if (disposed) return;
      for (const [name, color] of Object.entries(look)) {
        if (color !== undefined && (typeof color !== 'string' || !HEX.test(color))) throw new TypeError(`A look's ${name} is a color written as #rrggbb: ${String(color)} is not.`);
      }
      const { background, ink, accent } = look;
      board.setLook({ ...(background ? { background, plane: background } : {}), ...(ink ? { ink } : {}), ...(accent ? { accent } : {}) });
    },
    setSelection(selection) {
      if (!disposed) board.setSelection(selection && { ...selection });
    },
    fit() {
      if (!disposed) board.fit();
    },
    zoom(factor) {
      if (disposed) return;
      if (!(factor > 0) || !Number.isFinite(factor)) throw new RangeError(`A zoom multiplies the view by a number above zero: ${factor} is not one.`);
      board.zoom(factor);
    },
    setTilt(tilted) {
      if (!disposed) board.setTilt(tilted === true);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene = null;
      staged = null;
      board.dispose();
    },
  };
}

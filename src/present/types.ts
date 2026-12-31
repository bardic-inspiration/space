// The presentation file (spec 7): how a ruleset looks and reads. Every part
// is optional (S10), and none of it ever reaches a run (S20).

import type { Cell, Registry, Scenario, SpaceMap, State, Value } from '../core.ts';
import type { Issue } from '../engine/protocol.ts';

export type Expr = string | number | boolean;
export type AtDoc = Expr | { place: string; offset?: [number, number] } | { cell: Expr };
export type ColorDoc = string | { by: string };

export interface LayerLookDoc {
  values?: Record<string, { color?: string; pattern?: 'hatch' | 'dots'; raise?: number }>;
  ramp?: string[];
  domain?: [number, number];
}

/** A place's look, and for one a table adds, where it is: a point, or a rectangle with `size`. */
export interface PlaceDoc {
  label?: string;
  color?: string;
  at?: [number, number];
  size?: [number, number];
}

/** One entry under `instruments`: something the ruleset declares, bound to a form the studio draws. */
export interface InstrumentDoc {
  form: string;
  of?: string;
  at?: AtDoc;
  color?: ColorDoc;
  dim?: Expr;
  layers?: Record<string, LayerLookDoc>;
  places?: Record<string, PlaceDoc>;
  checker?: string;
  label?: string;
  /** The cells a token covers on a side, 1 when absent. Its `at` is then the lowest corner. For a table, `[width, height]`. */
  size?: Expr | [number, number];
  icon?: string;
  icons?: Record<string, string>;
  count?: Expr;
  unit?: number;
  cards?: Expr;
  face?: { rank?: Expr; suit?: Expr; text?: Expr };
  back?: boolean;
  /** The `list<cell>` an area covers. */
  cells?: Expr;
  /** An expression for the key of the board an instrument's things are on, among `boards`. */
  board?: Expr;
  /** The report type a mark draws. */
  report?: string;
  glyph?: string | { by: string; values: Record<string, string> };
}

export type SentenceDoc = string | { text: string; then?: string[] };
export type SentenceGroup = 'intent' | 'signal' | 'set' | 'global' | 'create' | 'destroy' | 'link' | 'unlink' | 'ground' | 'observe' | 'withdraw' | 'memory';

export interface SectionDoc {
  on: { global: string } | { signal: string };
  title: string;
}

export interface TrackedDoc {
  label: string;
  value: Expr;
  max?: Expr;
  display?: 'text' | 'bar';
  always?: boolean;
}

export interface EffectDoc {
  kind?: 'point' | 'entity' | 'line' | 'projectile' | 'area';
  from?: string;
  to?: string;
  cells?: string;
  color?: string;
  flash?: boolean;
}

export interface PresentationDoc {
  tracked?: Record<string, { default?: TrackedDoc[]; scenarios?: Record<string, TrackedDoc[]>; entities?: Record<string, TrackedDoc[]> }>;
  effects?: { signal: Record<string, EffectDoc> };
  format: number;
  presentation: { ruleset: string; title?: string };
  instruments?: Record<string, InstrumentDoc>;
  /** The map is drawn once for each entry, under its title. */
  boards?: Record<string, string>;
  colors?: Record<string, Record<string, string>>;
  outcome?: string;
  sections?: SectionDoc[];
  sentences?: Partial<Record<SentenceGroup, Record<string, SentenceDoc>>>;
  /** Images for the board, in the scenarios it lists. Checked by `bindArt`, an item at a time. */
  art?: unknown;
}

/** What an instrument is checked against: one compiled variant. */
export interface CheckContext {
  registry: Registry;
  scenario: Scenario;
  /** The keys of `boards`, when the file lists them. */
  boards?: string[];
  /** Reports a refusal at a path under the instrument, e.g. `.at`. */
  issue(path: string, message: string): void;
  /** An expression that could not be worked out on a state. */
  failed?(path: string, message: string, state: State): void;
}

/**
 * The square an entity covers on the board: `size` cells on a side, from its
 * lowest corner. A look that gives its kind no size leaves it one cell. Where
 * the look gives a size and it can't be worked out on a state, the size is not
 * known: `size` is 1 and `unresolved` says that one cell only stands in.
 */
export interface Footprint {
  size: number;
  unresolved?: true;
}

/** Reads a value from a state: an instrument's `count`, `cards`, `at` or `dim`. `id` is the entity it is `of`. */
export interface Reader {
  (state: State, id?: string, vars?: Record<string, unknown>): Value;
  /** On what one agent may know, whether the value is null because the agent can't see what it reads. */
  hidden?(state: State, id?: string, vars?: Record<string, unknown>): boolean;
}

/** A point on the board, in the map's coordinates: cell `(x, y)` is the square from `(x, y)` to `(x + 1, y + 1)`. */
export interface BoardPoint {
  x: number;
  y: number;
  /** On a map with levels, the height of a thing's base, in cells up from the bottom of level 0. */
  h?: number;
}

/** Where a component lies, before the container says where that is. */
export type Where = { cell: Cell } | { place: string; offset: [number, number] };

/** Inline markup for a log row: text, or an element with a class the stylesheet knows. Forms build these. */
export type InlineNode = string | { class: string; style?: Record<string, string>; title?: string; children?: InlineNode[] };

/** What a form is handed to lay itself out on one state. */
export interface Frame {
  registry: Registry;
  scenario: Scenario;
  state: State;
  /** The map at this state; absent when the ruleset has no space. */
  map?: SpaceMap;
  /** The container's answer to where a cell or a place is; null when the map lacks it. */
  locate(where: Where): BoardPoint | null;
  /** The color of an entity's value of a field, under `colors` or the palette. */
  colorBy(field: string, value: Value): string;
}

/** Something a form put on the board that can be pointed at. */
export interface Pick {
  instrument: string;
  /** The entity the instrument is `of`, when it has one. */
  entity?: string;
  label: string;
  /** How high what was picked stands, on a map with levels. */
  height?: number;
}

export interface ItemBase {
  /** Stable across states, so the board can animate a thing from where it was. */
  key: string;
  instrument: string;
  entity?: string;
  /** Where it lies on the board; null when it has no place there and is listed in the tray. */
  point: BoardPoint | null;
  label: string;
  dim: boolean;
  /** The one board it is on, by its key in `boards`; absent when it is on every one. */
  board?: string;
  /** The centres of the cells a thing covers, when it is drawn as one shape over them. */
  cells?: BoardPoint[];
}

export type { Issue };

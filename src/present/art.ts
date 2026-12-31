// The art of a look (`docs/studio.md`): images an author made elsewhere and
// names under `art`. It is checked here by hand and not by the schema, so
// that a mistake costs one item and never the look. A scenario the look
// doesn't list gets none of it.

import type { Registry, Scenario, State } from '../core.ts';
import { reader } from './reader.ts';
import type { CheckContext, Reader } from './types.ts';

/** A file a look names: its path from the look's folder, and the key that names it, for an issue. */
export interface ArtImage {
  asset: string;
  key: string;
}

/** An image as it lies on the board: `size` cells wide, with the point `anchor` of it at the middle of what it stands for. */
export interface PlacedArt extends ArtImage {
  size: number;
  anchor: [number, number];
}

export interface SceneryArt extends PlacedArt {
  /** The lowest corner of the square it covers, and its level where it gives one. */
  at: [number, number] | [number, number, number];
}

export interface CardsArt {
  /** A path with `{face}` and `{card}` in it, one file a face. */
  faces?: ArtImage;
  back?: ArtImage;
}

export interface Art {
  /** Stretched over `cells`, `[x, y, width, height]`; over the whole map without them. */
  background?: ArtImage & { cells?: [number, number, number, number] };
  scenery: SceneryArt[];
  /** The image of one piece of a token instrument: its entity's, else its value's, else the instrument's. */
  piece(instrument: string, state: State, id: string): PlacedArt | undefined;
  cards(instrument: string): CardsArt | undefined;
  /** Reads a file of the look's folder; undefined when it isn't there. */
  open(asset: string): Promise<Blob | undefined>;
  /** Says that a file could not be drawn, once for each key and file. What named it falls back to the plain form. */
  fail(image: ArtImage, why: string): void;
}

export const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'webp'];

/** Why a path can't be read from the look's folder as an image, to follow the path in a sentence; null when it can. */
export function refusal(asset: unknown): string | null {
  if (typeof asset !== 'string' || asset === '') return 'is not a path to a file';
  if (/^[a-z][a-z0-9+.-]*:/i.test(asset) || asset.startsWith('//')) return 'is a URL, and art is read from the look\'s folder';
  if (asset.startsWith('/') || asset.includes('\\') || asset.split('/').some((part) => part === '..' || part === '.' || part === '')) return 'is outside the look\'s folder';
  const type = /\.([^./]+)$/.exec(asset)?.[1].toLowerCase();
  if (!type || !IMAGE_TYPES.includes(type)) return `is not an image the board draws: those are ${IMAGE_TYPES.map((one) => `.${one}`).join(', ')}`;
  return null;
}

/** A card's file: `{face}` is its rank and suit, such as `QD`, and `{card}` what the list holds for it. */
export const faceAsset = (template: string, face: string, card: unknown): string => template.replaceAll('{face}', face).replaceAll('{card}', String(card ?? ''));

interface Given {
  registry: Registry;
  scenario: Scenario;
  /** The look's instruments, by name, with their form and the kind each is of. */
  instruments: Map<string, { form: string; of?: string }>;
  issue: CheckContext['issue'];
  failed?: CheckContext['failed'];
  open?: Art['open'];
  /** Told of a file that could not be drawn. */
  late(path: string, message: string): void;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const numbers = (value: unknown, count: number[]): value is number[] => Array.isArray(value) && count.includes(value.length) && value.every((one) => typeof one === 'number' && Number.isFinite(one));

/** Binds `art` for one scenario. Undefined when the look has none, or none for this scenario. */
export function bindArt(doc: unknown, given: Given): Art | undefined {
  const { issue } = given;
  if (doc === undefined) return undefined;
  if (!isRecord(doc)) {
    issue('art', '`art` holds `scenarios`, and `background`, `instruments` and `scenery`');
    return undefined;
  }
  for (const key of Object.keys(doc)) if (!['scenarios', 'background', 'instruments', 'scenery'].includes(key)) issue(`art.${key}`, `unknown key "${key}"`);
  const listed = doc.scenarios;
  if (!Array.isArray(listed) || listed.some((one) => typeof one !== 'string')) {
    issue('art.scenarios', '`scenarios` lists the scenarios this art is for: without it the art is drawn in none');
    return undefined;
  }
  if (!listed.includes(given.scenario.doc.scenario.id)) return undefined;

  /** An image and how it lies, or an issue. `keys` are what else the entry may hold. */
  const placed = (entry: unknown, path: string, keys: string[], inherit: { size: number; anchor: [number, number] } = { size: 1, anchor: [0.5, 0.5] }): PlacedArt | undefined => {
    if (!isRecord(entry)) {
      issue(path, 'art is an entry with an `image`');
      return undefined;
    }
    for (const key of Object.keys(entry)) if (!['image', 'size', 'anchor', ...keys].includes(key)) issue(`${path}.${key}`, `unknown key "${key}"`);
    if (entry.image === undefined) return undefined;
    const why = refusal(entry.image);
    if (why) {
      issue(`${path}.image`, `${String(entry.image)} ${why}`);
      return undefined;
    }
    let { size, anchor } = inherit;
    if (entry.size !== undefined) {
      if (typeof entry.size === 'number' && entry.size > 0) size = entry.size;
      else issue(`${path}.size`, '`size` is a number of cells above 0');
    }
    if (entry.anchor !== undefined) {
      if (numbers(entry.anchor, [2])) anchor = [entry.anchor[0], entry.anchor[1]];
      else issue(`${path}.anchor`, '`anchor` is a point of the image, `[x, y]` from 0 to 1');
    }
    return { asset: entry.image as string, key: `${path}.image`, size, anchor };
  };

  let background: Art['background'];
  if (doc.background !== undefined) {
    const found = placed(doc.background, 'art.background', ['cells']);
    const cells = (doc.background as { cells?: unknown } | null)?.cells;
    const map = given.scenario.map;
    if (found && map?.levels !== undefined) issue('art.background', `a background is for a flat map, and this one has levels: ${found.asset} is not drawn`);
    else if (found && !map) issue('art.background', `the scenario has no map to lay ${found.asset} on`);
    else if (found && cells !== undefined && !(numbers(cells, [4]) && cells[2] > 0 && cells[3] > 0)) issue('art.background.cells', `\`cells\` is \`[x, y, width, height]\`: ${found.asset} is not drawn`);
    else if (found) background = { asset: found.asset, key: found.key, ...(cells === undefined ? {} : { cells: cells as [number, number, number, number] }) };
    else if (isRecord(doc.background) && doc.background.image === undefined) issue('art.background', 'a background needs an `image`');
  }

  const scenery: SceneryArt[] = [];
  if (doc.scenery !== undefined && !Array.isArray(doc.scenery)) issue('art.scenery', '`scenery` is a list');
  for (const [index, entry] of (Array.isArray(doc.scenery) ? doc.scenery : []).entries()) {
    const path = `art.scenery.${index}`;
    const found = placed(entry, path, ['at']);
    if (!found) {
      if (isRecord(entry) && entry.image === undefined) issue(path, 'scenery needs an `image`');
      continue;
    }
    const at = (entry as { at?: unknown }).at;
    if (!numbers(at, [2, 3])) issue(`${path}.at`, `scenery needs \`at\`, the cell of its lowest corner: ${found.asset} is not drawn`);
    else scenery.push({ ...found, at: at as SceneryArt['at'] });
  }

  const pieces = new Map<string, { own?: PlacedArt; by?: Reader; values: Map<string, PlacedArt>; entities: Map<string, PlacedArt> }>();
  const cards = new Map<string, CardsArt>();
  if (doc.instruments !== undefined && !isRecord(doc.instruments)) issue('art.instruments', '`instruments` is art by the name of an instrument');
  for (const [name, entry] of Object.entries(isRecord(doc.instruments) ? doc.instruments : {})) {
    const path = `art.instruments.${name}`;
    const instrument = given.instruments.get(name);
    const named = isRecord(entry) ? [entry.image, entry.faces, entry.back].filter((one) => typeof one === 'string') : [];
    const lost = named.length > 0 ? `: ${named.join(', ')} ${named.length > 1 ? 'are' : 'is'} not drawn` : '';
    if (!instrument) {
      issue(path, `the look has no instrument "${name}"${lost}`);
      continue;
    }
    if (!isRecord(entry)) {
      issue(path, 'art for an instrument is an entry');
      continue;
    }
    if (instrument.form === 'cards') {
      const held: CardsArt = {};
      for (const key of Object.keys(entry)) if (!['faces', 'back'].includes(key)) issue(`${path}.${key}`, `unknown key "${key}": cards take \`faces\` and \`back\``);
      for (const key of ['faces', 'back'] as const) {
        if (entry[key] === undefined) continue;
        // A face's own name is checked when it is drawn; the path it goes in is checked here.
        const why = refusal(key === 'faces' && typeof entry.faces === 'string' ? faceAsset(entry.faces, 'QD', 0) : entry[key]);
        if (why) issue(`${path}.${key}`, `${String(entry[key])} ${why}`);
        else held[key] = { asset: entry[key] as string, key: `${path}.${key}` };
      }
      cards.set(name, held);
      continue;
    }
    if (instrument.form !== 'token') {
      issue(path, `art is for a token or for cards, and "${name}" is ${/^[aeiou]/.test(instrument.form) ? 'an' : 'a'} ${instrument.form}${lost}`);
      continue;
    }
    const own = placed(entry, path, ['by', 'values', 'entities']);
    const inherit = own ?? placed({ size: entry.size, anchor: entry.anchor, image: 'x.png' }, path, []) ?? undefined;
    const each = (key: 'values' | 'entities') => {
      const found = new Map<string, PlacedArt>();
      if (entry[key] !== undefined && !isRecord(entry[key])) issue(`${path}.${key}`, `\`${key}\` is art by ${key === 'values' ? 'a value of `by`' : 'the id of an entity'}`);
      for (const [id, one] of Object.entries(isRecord(entry[key]) ? entry[key] : {})) {
        const art = placed(one, `${path}.${key}.${id}`, [], inherit);
        if (art) found.set(id, art);
        else if (isRecord(one) && one.image === undefined) issue(`${path}.${key}.${id}`, 'art needs an `image`');
      }
      return found;
    };
    let by: Reader | undefined;
    if (entry.by !== undefined) {
      const ctx: CheckContext = { registry: given.registry, scenario: given.scenario, issue: (at, message) => issue(`${path}${at}`, message), failed: given.failed && ((at, message, state) => given.failed!(`${path}${at}`, message, state)) };
      if (['string', 'number', 'boolean'].includes(typeof entry.by)) by = reader(ctx, entry.by as string, '.by', { of: instrument.of })?.read;
      else issue(`${path}.by`, '`by` is an expression that picks from `values`');
    } else if (entry.values !== undefined) issue(`${path}.values`, '`values` are picked by `by`, and there is none');
    pieces.set(name, { own, by, values: each('values'), entities: each('entities') });
  }

  const said = new Set<string>();
  return {
    background, scenery,
    piece(instrument, state, id) {
      const held = pieces.get(instrument);
      if (!held) return undefined;
      const mine = held.entities.get(id);
      if (mine) return mine;
      const value = held.by?.(state, id);
      return (value === null || value === undefined ? undefined : held.values.get(String(value))) ?? held.own;
    },
    cards: (instrument) => cards.get(instrument),
    open: (asset) => given.open?.(asset) ?? Promise.resolve(undefined),
    fail(image, why) {
      const key = `${image.key} ${image.asset}`;
      if (said.has(key)) return;
      said.add(key);
      given.late(image.key, `${image.asset} ${why}`);
    },
  };
}

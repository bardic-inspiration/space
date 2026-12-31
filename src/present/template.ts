// Templates: an instrument's label, a place's name, a section's title, and
// the log's sentences. `{path}` is replaced by a value read from what the
// template is given, `{flag ? 'text'}` writes the text when the value is true,
// and `{path | 'text'}` writes it when the path gives nothing or an empty string. A template is not CEL and computes nothing (S11). A last step `face`
// writes a card, or a list of them, as its rank and suit.

import { isCell, showCell, type Registry, type State, type Value, type ValueType } from '../core.ts';
import { RED_SUITS, SUITS, SUIT_SIGNS, rankText } from '../forms/icons.ts';
import type { InlineNode } from './types.ts';

export type Part = { text: string } | { path: string[]; then?: string; or?: string };

export function parseTemplate(source: string): Part[] {
  const parts: Part[] = [];
  const pattern = /\{([^{}]*)\}/g;
  let last = 0;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    if (match.index > last) parts.push({ text: source.slice(last, match.index) });
    const flag = /^\s*([\w.#-]+)\s*([?|])\s*(['"])(.*)\3\s*$/.exec(match[1]);
    if (flag) parts.push({ path: flag[1].split('.'), [flag[2] === '?' ? 'then' : 'or']: flag[4] });
    else parts.push({ path: match[1].trim().split('.') });
    last = match.index + match[0].length;
  }
  if (last < source.length) parts.push({ text: source.slice(last) });
  return parts;
}

/** A value and what the ruleset says it is, so an entity can be told from a string. */
export interface Typed {
  value: Value | undefined;
  type?: ValueType;
}

/** Reads a path from a scope. A step from an entity goes into its stored fields, read from `state`. */
export function readPath(path: string[], scope: Record<string, Typed>, registry: Registry, state: State): Typed {
  let at: Typed | undefined = scope[path[0]];
  for (let i = 1; i < path.length && at && at.value !== undefined; i++) {
    const step = path[i];
    const { value, type } = at as Typed;
    if (type?.k === 'ref' && typeof value === 'string') {
      const entity = state.entities[value];
      const spec = registry.kinds.get(type.kind)?.fields.get(step);
      at = step === 'id' ? { value } : step === 'kind' ? { value: type.kind } : { value: entity?.fields[step], type: spec?.type };
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const inner: ValueType | undefined = type?.k === 'map' ? type.val : type?.k === 'cell' ? { k: 'int' } : undefined;
      at = { value: (value as Record<string, Value>)[step], type: inner };
    } else if (step === 'face' && (typeof value === 'number' || (Array.isArray(value) && value.every((card) => typeof card === 'number')))) {
      at = { value: [value].flat().map((card) => cardFace(card as number)).join(' ') };
    } else if (Array.isArray(value) && /^\d+$/.test(step)) {
      at = { value: value[Number(step)], type: type?.k === 'list' ? type.of : undefined };
    } else at = undefined;
  }
  return at ?? { value: undefined };
}

/** A card of core's deck, 0 to 51: rank `card / 4 + 2`, suit `card % 4`. */
const cardFace = (card: number): string => (card >= 0 && card < 52 ? `${rankText(Math.floor(card / 4) + 2)}${SUIT_SIGNS[SUITS[card % 4]]}` : '');

/** A card, or a list of them, as cards in a row or a list; null for what holds no card of the deck. */
export function cardsInline(value: Value | undefined): InlineNode | null {
  const cards = [value ?? []].flat();
  if (cards.length === 0 || !cards.every((card) => typeof card === 'number' && cardFace(card) !== '')) return null;
  return { class: 'i-cards', children: cards.map((card) => ({ class: `i-card${RED_SUITS.has(SUITS[(card as number) % 4]) ? ' i-red' : ''}`, children: [cardFace(card as number)] })) };
}

/** A value as plain words. */
export function plain(value: Value | undefined): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map(plain).join(', ');
  if (typeof value === 'object') {
    if (isCell(value)) return showCell(value);
    return Object.keys(value).map((key) => `${key} ${plain((value as Record<string, Value>)[key])}`).join(', ');
  }
  return String(value);
}

/** Whether a path gave nothing to write: no value, an empty list, or an empty string, as the face of a number that is no card. */
export const nothing = (value: Value | undefined): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** A template filled in as plain text: a label, a place's name, a title. */
export function fill(parts: Part[], scope: Record<string, Typed>, registry: Registry, state: State): string {
  return parts.map((part) => {
    if ('text' in part) return part.text;
    const { value } = readPath(part.path, scope, registry, state);
    if (part.then !== undefined) return value === true ? part.then : '';
    return nothing(value) && part.or !== undefined ? part.or : plain(value);
  }).join('');
}

/** The paths a template reads, for checking it against what its entry holds. */
export const pathsOf = (parts: Part[]): string[][] => parts.flatMap((part) => ('path' in part ? [part.path] : []));

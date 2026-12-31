// What the build makes of the bundled examples: each file's text, and the
// value it parses to, so that the page opens them without reading YAML
// (`docs/project.md`). Run by `vite.config.ts`, for the built site and the
// development server alike, and never on the page.

import { parse } from 'yaml';

export interface Bundle {
  /** Each file's text, by its path in the project. */
  texts: Record<string, string>;
  /** What each text parses to. */
  values: Record<string, unknown>;
}

/** Where two values differ in a value, its type or the order of its entries, as a path; null when they are the same. */
export function differs(a: unknown, b: unknown, path = ''): string | null {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b) ? null : path || '(the document)';
  if (Array.isArray(a) !== Array.isArray(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return path || '(the document)';
  const [keys, others] = [Object.keys(a), Object.keys(b)];
  if (keys.length !== others.length) return path || '(the document)';
  for (const [index, key] of keys.entries()) {
    const at = path ? `${path}.${key}` : key;
    if (others[index] !== key) return at;
    const found = differs((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], at);
    if (found) return found;
  }
  return null;
}

/**
 * Parses each file. One that doesn't parse, or whose value JSON can't carry
 * with its types and the order of its entries intact, is refused by its path.
 */
export function bundle(texts: Record<string, string>): Bundle {
  const values: Record<string, unknown> = {};
  for (const [path, text] of Object.entries(texts)) {
    let value: unknown;
    try {
      value = parse(text);
    } catch (error) {
      throw new Error(`${path} does not parse: ${(error as Error).message.split('\n')[0]}`);
    }
    let carried: unknown;
    try {
      carried = JSON.parse(JSON.stringify(value) ?? 'null');
    } catch (error) {
      throw new Error(`${path} cannot be bundled: ${(error as Error).message}`);
    }
    const lost = differs(value, carried);
    if (lost) throw new Error(`${path} cannot be bundled: ${lost} does not survive being written as JSON`);
    values[path] = value;
  }
  return { texts, values };
}

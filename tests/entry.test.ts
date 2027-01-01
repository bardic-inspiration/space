// The Studio is a host of the engine like any other: what the engine's entry
// offers, the Studio takes from the entry (`docs/package.md`). The modules
// behind it stay the engine's own.

import { dirname, join, normalize } from 'node:path';
import { expect, test } from 'vitest';
import * as engine from '../src/engine/index.ts';

const sources = import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
const ENTRY = 'src/engine/index.ts';
const text = (path: string) => sources[`../${path}`];

/** Each import of a file: the names it takes, and the file they come from, as a path from the checkout. */
function importsOf(path: string): { from: string; names: string[] }[] {
  return [...text(path).matchAll(/^(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'(\.[^']+)'/gm)].map(([, names, from]) => ({
    from: normalize(join(dirname(path), from)),
    names: names.split(',').map((name) => name.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]).filter(Boolean),
  }));
}

/** What the entry offers, by the module each name comes from. */
const offered = new Map(importsOf(ENTRY).filter(({ from }) => from !== 'src/core.ts').map(({ from, names }) => [from, names]));

test('the entry offers the operations the package documents', () => {
  expect(Object.keys(engine).sort()).toEqual([
    'BatchPool', 'CORE_COMMIT', 'Cancelled', 'Incompatible', 'InputErrors', 'SessionClient', 'StateCache', 'choiceOf', 'compileInput', 'compileMetrics',
    'compileRules', 'decisionsOf', 'failed', 'hashLog', 'loadInput', 'makeRun', 'measure', 'rulesHash', 'runJob', 'variantHash',
  ]);
});

test('the Studio takes what the entry offers from the entry, and from nowhere behind it', () => {
  // The engine's own modules, and the two the entry offers from outside its folder, reach each other directly.
  const inside = (path: string) => path.startsWith('src/engine/') || offered.has(path);
  const behind = Object.keys(sources).map((key) => key.slice(3)).filter((path) => !inside(path)).flatMap((path) =>
    importsOf(path).flatMap(({ from, names }) => names.filter((name) => offered.get(from)?.includes(name)).map((name) => `${path} takes ${name} from ${from}`)));
  expect(offered.size).toBeGreaterThan(5);
  expect(behind).toEqual([]);
});

test('nothing the entry reaches is React, Three.js, an editor, YAML, an example or a file', () => {
  const seen = new Set<string>();
  const outside: string[] = [];
  const walk = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    for (const [, spec] of text(path).matchAll(/^(?:import|export)\b[^'\n]*?(?:\{[^}]*\}[^'\n]*?)?from\s+'([^']+)'|^import\s+'([^']+)'/gm)) {
      if (spec === undefined) continue;
      if (!spec.startsWith('.')) {
        if (!spec.startsWith('core/')) outside.push(`${path} imports ${spec}`);
      } else walk(normalize(join(dirname(path), spec)));
    }
  };
  for (const start of [ENTRY, 'src/engine/manifest.ts', 'src/engine/session.worker.ts', 'src/engine/batch.worker.ts']) walk(start);
  expect(outside).toEqual([]);
  expect([...seen].filter((path) => !/^src\/(engine\/|analyze\/metrics\.ts$|log\/cursor\.ts$|core\.ts$)/.test(path))).toEqual([]);
  expect(seen.size).toBeGreaterThan(10);
});

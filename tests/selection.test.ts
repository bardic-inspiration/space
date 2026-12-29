// CI runs the unit tests that a PR's changes reach through imports (`docs/testing.md`).
// A file that a test only reads is outside that graph, so the test has to import it as well.

import { matchesGlob } from 'node:path';
import { expect, test } from 'vitest';
import config from '../vite.config.ts';

// Imported, so that a change to any of them runs this test.
const tests = import.meta.glob<string>('./*.ts', { query: '?raw', import: 'default', eager: true });
const always = config.test!.forceRerunTriggers!;

test('a file a unit test reads by path is one it imports, or one whose change runs every test', () => {
  const unseen = Object.entries(tests).flatMap(([name, text]) => {
    const imported = new Set([...text.matchAll(/^import (?:.* from )?'\.\.\/([^'?]+)/gm)].map((found) => found[1]));
    return [...text.matchAll(/new URL\(['"`]\.\.\/([^'"`]+)/g)].map((found) => found[1])
      .filter((path) => !path.startsWith('node_modules/') && !imported.has(path) && !always.some((glob) => matchesGlob(`/${path}${path.endsWith('/') ? 'any' : ''}`, glob)))
      .map((path) => `${name} reads ${path}`);
  });
  expect(Object.keys(tests).length).toBeGreaterThan(30);
  expect(unseen).toEqual([]);
});

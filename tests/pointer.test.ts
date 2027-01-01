// A board moves on the screen a frame or two after a selection opens or closes the inspector, so a point
// read too soon is clicked where the board no longer is. `tests/browser/site.ts` reads a point once it has
// settled, and is the one place a browser test takes the mouse from (`docs/testing.md`).

import { expect, test } from 'vitest';

// Imported, so that a change to any of them runs this test.
const files = import.meta.glob<string>('./browser/*.ts', { query: '?raw', import: 'default', eager: true });

test('a browser test moves the mouse through the site\'s helpers alone, which read a point once it has settled', () => {
  const own = Object.entries(files).flatMap(([name, text]) => (name.endsWith('/site.ts') ? [] : text.split('\n')
    .flatMap((line, index) => (/\.(mouse|touchscreen)\b/.test(line) ? [`${name}:${index + 1} ${line.trim()}`] : []))));
  expect(Object.keys(files).length).toBeGreaterThan(20);
  expect(files['./browser/site.ts']).toMatch(/\.mouse\.click\(/);
  expect(own).toEqual([]);
});

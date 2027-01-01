// A board moves on the screen a frame or two after a selection opens or closes the inspector, so a point
// read too soon is clicked where the board no longer is. `tests/browser/site.ts` reads a point once it has
// settled, and is the one place a browser test takes the mouse from (`docs/testing.md`). A locator's own
// `click({ position })` is left to Playwright, which measures the element as it clicks.

import { expect, test } from 'vitest';

// Imported, so that a change to any of them runs this test.
const files = import.meta.glob<string>('./browser/*.ts', { query: '?raw', import: 'default', eager: true });

/** The lines of a test file that take the mouse or the touchscreen themselves, by any name. */
const taken = (name: string, text: string): string[] => text.split('\n')
  .flatMap((line, index) => (/\b(mouse|touchscreen)\b/.test(line) ? [`${name}:${index + 1} ${line.trim()}`] : []));

/** Whether a test file both clicks a point of its own with `tap` and reads where a board point is: `tap` is for what is no board's. */
const tapsBoard = (text: string): boolean => /\btap\(/.test(text) && /\btoClient\b/.test(text);

test('a browser test moves the mouse through the site\'s helpers alone, which read a point once it has settled', () => {
  const own = Object.entries(files).flatMap(([name, text]) => (name.endsWith('/site.ts') ? [] : taken(name, text)));
  expect(Object.keys(files).length).toBeGreaterThan(20);
  expect(files['./browser/site.ts']).toMatch(/\.mouse\.click\(/);
  expect(own).toEqual([]);
});

test('the check finds a mouse taken by another name, and a tap at a board point the test read itself', () => {
  expect(taken('a.ts', 'await page.mouse.click(1, 2);\nconst { mouse } = page;\nconst { touchscreen: finger } = page;\nawait site.click(point);')).toEqual([
    'a.ts:1 await page.mouse.click(1, 2);', 'a.ts:2 const { mouse } = page;', 'a.ts:3 const { touchscreen: finger } = page;',
  ]);
  expect(tapsBoard('const at = boards.get(\'main\')!.toClient(point);\nawait site.tap(at.x, at.y);')).toBe(true);
  expect(tapsBoard('await site.tap(box.x, box.y);')).toBe(false);
  const both = Object.entries(files).flatMap(([name, text]) => (name.endsWith('/site.ts') || !tapsBoard(text) ? [] : [name]));
  expect(both).toEqual([]);
});

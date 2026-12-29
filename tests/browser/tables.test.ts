// The card tables and piece games, in the built site.

import { expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { hashOf, openSite, shots } from './site.ts';

declare const studio: Studio;

const { page, errors, select, settle, inked } = await openSite();

/** Each game at a decision that shows it: stud on a late street, gin with melds down. */
const GAMES = [
  ['chess', 'standard', 30], ['international-draughts', 'standard', 60], ['spades', 'partnership', 14],
  ['gin-rummy', 'to-100', 'layOff'], ['seven-card-stud', 'six-handed', 16],
] as const;

test.each(GAMES)('%s is followed on the board, with nothing in the tray', async (ruleset, scenario, at) => {
  expect(await select(ruleset, `@${scenario}`)).toBe(hashOf(ruleset, scenario, 1));
  await page.evaluate((where) => {
    const { log, decisions } = studio.state.match!;
    const seq = typeof where === 'number' ? decisions[where] : decisions.find((one) => (log[one] as { intent: string }).intent === where)!;
    studio.setCursor(seq);
  }, at);
  await settle();
  expect(await inked()).toBeGreaterThan(20);
  expect(await page.locator('[data-board="main"] .tray').count()).toBe(0);
  await page.screenshot({ path: `${shots}table-${ruleset}.png` });
  expect(errors).toEqual([]);
});

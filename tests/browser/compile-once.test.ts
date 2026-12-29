// Opening a large ruleset in the built site: the page says its rules are
// loading, and a frame shows it before the work holds the page up.

import { expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { hashOf, openSite, shots } from './site.ts';

declare const studio: Studio;

const { page, errors } = await openSite();

test('"Loading the rules…" is on the screen before the rules are parsed, and gone after', async () => {
  const told = await page.evaluate(async () => {
    const line = () => [...document.querySelectorAll('[role="status"]')].find((element) => element.textContent === 'Loading the rules…');
    let framed: boolean | null = null;
    const observer = new MutationObserver(() => {
      if (framed !== null || !line()) return;
      framed = false;
      // A frame that runs while nothing is compiled yet: the line is painted before the work.
      requestAnimationFrame(() => { framed = !!line() && studio.state.compiled === null; });
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    await studio.select('dnd-5e-2024', '@worg-vs-scout');
    observer.disconnect();
    return { framed, after: !!line(), logHash: studio.state.match?.record.logHash };
  });
  expect(told).toEqual({ framed: true, after: false, logHash: hashOf('dnd-5e-2024', 'worg-vs-scout', 1) });

  // Another scenario of the same rules says nothing.
  const said = await page.evaluate(async () => {
    let said = false;
    const stop = studio.subscribe(() => { said ||= studio.state.loading; });
    await studio.select('dnd-5e-2024', '@mage-duel');
    stop();
    return said;
  });
  expect(said).toBe(false);
  expect(errors).toEqual([]);
});

test.each([1500, 390])('the line fits the top bar at %i px wide', async (width) => {
  await page.setViewportSize({ width, height: 800 });
  await page.evaluate(() => studio.set({ loading: true }));
  const line = page.getByRole('status').filter({ hasText: 'Loading the rules…' });
  const box = (await line.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  await page.screenshot({ path: `${shots}loading-${width}.png` });
});

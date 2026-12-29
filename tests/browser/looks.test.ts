// The shipped looks in the built site (`docs/examples.md`).

import { describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;

const site = await openSite();

describe.each([['dnd-5e-2024', '@devils-court'], ['pathfinder-2e-slice', '@roadside']])('the look of %s', (ruleset, variant) => {
  test('opens with no issue, and a token\'s HP follows a loss and a rewind', async () => {
    await site.select(ruleset, variant);
    const { issues, loss } = await site.page.evaluate(() => {
      const { log, cache } = studio.state.match!;
      // The first write that takes Hit Points from a creature that had them.
      const loss = log.find((entry) => entry.t === 'set' && entry.field === 'hp' && Number(entry.value) < Number(cache.at(entry.seq).entities[entry.id]?.fields.hp)) as { seq: number; id: string; value: number };
      return { issues: studio.state.presentation!.issues, loss: { seq: loss.seq, id: loss.id, value: loss.value, was: cache.at(loss.seq).entities[loss.id].fields.hp as number } };
    });
    expect(issues).toEqual([]);
    const reading = async (cursor: number) => {
      await site.page.evaluate((at) => studio.setCursor(at), cursor);
      await site.settle();
      return site.page.locator(`[data-token="${loss.id}"]`).first().getAttribute('aria-label');
    };
    expect(await reading(loss.seq)).toContain(`HP ${loss.was} /`);
    expect(await reading(loss.seq + 1)).toContain(`HP ${loss.value} /`);
    expect(await reading(loss.seq)).toContain(`HP ${loss.was} /`);
    await site.page.locator(`[data-token="${loss.id}"]`).first().focus();
    await expect.poll(() => site.page.locator(`[data-token="${loss.id}"] .meter`).count()).toBe(1);
    expect(site.errors).toEqual([]);
  });
});

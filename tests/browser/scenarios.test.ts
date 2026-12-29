// Every scenario core ships, in the built site: opened, played, looked at,
// one decision explained, and forked there.

import { describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { byScenario, recordedMatches } from '../helpers.ts';
import { hashOf, openSite, shots } from './site.ts';

declare const studio: Studio;

const { page, url, errors, select, inked } = await openSite();

describe('every shipped scenario', () => {
  const scenarios = byScenario(recordedMatches()).map(([, [{ ruleset, scenario }]]) => [ruleset, scenario] as const);
  test('there are eighteen', () => expect(scenarios).toHaveLength(18));

  test.each(scenarios)('%s/%s opens and plays as core recorded, with each look, and a decision is explained and forked', async (ruleset, scenario) => {
    expect(await select(ruleset, `@${scenario}`)).toBe(hashOf(ruleset, scenario, 1));
    const looks = await page.evaluate(() => ['none', ...[...document.querySelectorAll<HTMLOptionElement>('select[aria-label="Look"] option')].map((option) => option.value).filter((look) => look !== 'none')]);
    for (const look of looks) {
      await page.evaluate((id) => {
        studio.setLook(id);
        studio.setCursor(Math.floor(studio.state.match!.log.length / 2));
      }, look);
      // Seven-card stud has no space, so there is no board to draw it on.
      if (await page.evaluate(() => studio.state.compiled!.registry.hasSpace)) expect(await inked(), `${scenario} with look ${look}`).toBeGreaterThan(3);
      else expect(ruleset).toBe('seven-card-stud');
      expect(await page.evaluate(() => studio.state.issues)).toEqual([]);
    }
    expect(await page.locator('.log-row').count()).toBeGreaterThan(5);
    await page.screenshot({ path: `${shots}run-${ruleset}-${scenario}.png` });

    // The first decision past the middle with a choice to make.
    const asked = await page.evaluate(() => {
      const match = studio.state.match!;
      const seq = match.decisions.find((at) => at > match.log.length / 2 && (match.log[at] as { of: number }).of > 1)!;
      studio.setCursor(seq);
      return { seq, ...(match.log[seq] as { of: number; agent: string }) };
    });
    await page.waitForFunction((seq) => studio.state.decision?.seq === seq && (studio.state.decision.info || studio.state.decision.error), asked.seq);
    const told = await page.evaluate(() => ({ error: studio.state.decision!.error, options: studio.state.decision!.info?.options.length, agent: studio.state.decision!.info?.agent, chosen: studio.state.decision!.info?.chosen }));
    expect(told).toEqual({ error: undefined, options: asked.of, agent: asked.agent, chosen: expect.any(Number) });
    expect(told.chosen).toBeGreaterThanOrEqual(0);

    // Forking there with nothing changed gives the same match again.
    const forked = await page.evaluate(async (seq) => (await studio.runFork({}, seq))?.record.logHash, asked.seq);
    expect(forked).toBe(hashOf(ruleset, scenario, 1));
    expect(errors).toEqual([]);
  });
});

test('the match menu links to core\'s notices, which the site holds', async () => {
  await page.locator('details.match-menu > summary').click();
  const [opened] = await Promise.all([page.context().waitForEvent('page').catch(() => null), page.getByRole('link', { name: 'Notices for the bundled rulesets' }).click()]);
  await opened?.close();
  const link = await page.getByRole('link', { name: 'Notices for the bundled rulesets' }).getAttribute('href');
  const response = await page.request.get(new URL(link!, url).href);
  expect(response.status()).toBe(200);
  const text = await response.text();
  expect(text).toContain('ORC');
  expect(text).toMatch(/SRD|System Reference Document/);
});

// The inspector's decision (`docs/inspecting.md`): grouped and filtered
// options, a score opened, an intent asked about, a fork's amount, and all of
// it by keyboard and on a phone.

import { describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite, shots } from './site.ts';

declare const studio: Studio;

const site = await openSite();
const { page, errors } = site;

const options = page.locator('[data-testid="options"]');
const run = page.getByRole('button', { name: 'Run the fork' });

/** Stands at a decision and waits for what the worker says of it. */
async function standAt(seq: number): Promise<void> {
  await page.evaluate((at) => studio.setCursor(at), seq);
  await page.waitForFunction((at) => studio.state.decision?.seq === at && studio.state.decision.info, seq);
}

/** A D&D explanation takes core a second or more: this waits for the answer, and times nothing. */
const explaining = { timeout: 60000 };

const held = () => page.evaluate(() => [studio.state.hash, studio.state.match!.record.logHash, studio.state.cursor]);

describe('a turn with hundreds of options', () => {
  test('groups them by intent in the order offered, with the chosen one\'s group alone open', async () => {
    await site.select('dnd-5e-2024', '@sunken-crypt');
    await standAt(475);
    const intents = await page.evaluate(() => studio.state.decision!.info!.intents.map((intent) => intent.intent));
    expect(await options.locator('.group-head').allInnerTexts()).toEqual(intents.map((intent) => expect.stringContaining(` ${intent} `)));
    const chosen = await page.evaluate(() => studio.state.decision!.info!.options[studio.state.decision!.info!.chosen].intent);
    expect(await options.locator('.group-head[aria-expanded="true"]').count()).toBe(1);
    expect(await options.locator('.group-head[aria-expanded="true"]').innerText()).toContain(chosen);
    expect(await options.locator('.option.chosen').count()).toBe(1);
  });

  test('INV-1: folding, filtering, opening a score and asking the overlay change neither the match, the variant hash nor the replay position', async () => {
    const before = await held();
    await options.locator('.group-head', { hasText: /\battack\b/ }).click();
    expect(await options.locator('.group-head', { hasText: /\battack\b/ }).getAttribute('aria-expanded')).toBe('true');
    const filter = page.getByRole('searchbox', { name: 'Filter options' });
    await filter.fill('punch');
    expect(await options.locator('.group-head').allInnerTexts()).toEqual([expect.stringContaining('punch')]);
    const target = await page.evaluate(() => String(studio.state.decision!.info!.options.find((option) => option.intent === 'punch')!.params.target));
    await filter.fill(`target ${target}`);
    const texts = await options.locator('.option').allInnerTexts();
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.every((text) => text.includes(`target ${target}`))).toBe(true);
    await filter.fill('no such thing');
    await expect.poll(() => options.innerText()).toContain('No option matches');
    await filter.fill('punch');
    await options.locator('.option-row .score').first().click();
    await expect.poll(() => page.locator('.score-parts').innerText()).toContain('goal ');
    await page.locator('.intent-head', { hasText: /\bpunch\b/ }).click();
    await page.locator('.candidate > button').first().click();
    await page.waitForFunction(() => studio.state.overlay !== null);
    expect(await held()).toEqual(before);
  });

  test('can be asked about any intent, and says when it isn\'t offered or isn\'t one', async () => {
    const box = page.getByRole('combobox', { name: 'Ask about an intent' });
    const absent = await page.evaluate(() => {
      const offered = new Set(studio.state.decision!.info!.intents.map((intent) => intent.intent));
      return [...studio.state.match!.compiled.registry.intents.keys()].filter((intent) => !offered.has(intent));
    });
    await box.fill('castWall');
    await box.press('Enter');
    await expect.poll(() => page.locator('[data-intent="castWall"]').innerText(), explaining).toMatch(/legal of|not offered|doesn’t offer/);
    await box.fill(absent[0]);
    await box.press('Enter');
    await expect.poll(() => page.locator(`[data-intent="${absent[0]}"]`).innerText(), explaining).toContain('doesn’t offer');
    await box.fill('levitate-the-moon');
    await box.press('Enter');
    await expect.poll(() => page.locator('.overlay-list').innerText()).toContain('has no intent “levitate-the-moon”');
  });

  test('shows the gate that failed for a candidate that isn\'t legal', async () => {
    await page.locator('.intent-head', { hasText: /\battack\b/ }).click();
    await page.locator('[data-intent="attack"] .candidate:not(.legal) > button').first().click();
    await expect.poll(() => page.locator('[data-intent="attack"] .gate.fail').count(), explaining).toBeGreaterThan(0);
    await page.screenshot({ path: `${shots}inspect-gates.png` });
  });
});

describe('a raise in hold \'em', () => {
  test('asks for the amount, refuses one outside the range, and plays', async () => {
    const hash = await site.select('holdem', '@four-handed');
    const seq = await page.evaluate(() => studio.state.match!.log.find((entry) => entry.t === 'intent' && entry.intent === 'raise')!.seq);
    await standAt(seq);
    const raise = options.locator('.option', { hasText: 'raise' });
    const range = await page.evaluate(() => studio.state.decision!.info!.options.find((option) => option.intent === 'raise')!.ranges!.to);
    expect(await raise.innerText()).toContain(`${range.min} to ${range.max}`);
    await raise.click();
    const amount = page.getByRole('spinbutton', { name: 'Amount for to' });
    for (const bad of [String(range.min - 1), String(range.max + 1), '']) {
      await amount.fill(bad);
      expect(await run.isDisabled()).toBe(true);
      expect(await page.locator('.fork .refusal').innerText()).toContain('to ');
    }
    await amount.press('Enter');
    expect(await page.evaluate(() => studio.state.branch)).toBeNull();
    const to = range.min + 1;
    await amount.fill(String(to));
    await page.screenshot({ path: `${shots}inspect-raise.png` });
    await amount.press('Enter');
    await page.waitForFunction(() => studio.state.branch !== null && !studio.state.running);
    expect(await page.evaluate((at) => studio.state.branch!.log[at], seq)).toMatchObject({ t: 'intent', intent: 'raise', params: { to } });
    expect(await page.evaluate(() => studio.state.match!.record.logHash)).toBe(hash);
  });
});

describe('the panel', () => {
  test('works by keyboard', async () => {
    await site.select('holdem', '@four-handed');
    const seq = await page.evaluate(() => studio.state.match!.log.find((entry) => entry.t === 'intent' && entry.intent === 'raise')!.seq);
    await standAt(seq);
    await options.locator('.group-head').first().press('Enter');
    expect(await options.locator('.group-head').first().getAttribute('aria-expanded')).toBe('false');
    await options.locator('.group-head').first().press('Space');
    expect(await options.locator('.group-head').first().getAttribute('aria-expanded')).toBe('true');
    await options.locator('.option-row .score').first().press('Enter');
    expect(await page.locator('.score-parts').count()).toBe(1);
    await options.locator('.option', { hasText: 'raise' }).press('Enter');
    expect(await page.evaluate(() => studio.state.draft.choose?.intent)).toBe('raise');
    expect(await page.evaluate(() => studio.state.cursor)).toBe(seq);
  });

  test('fits a phone', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await site.select('dnd-5e-2024', '@sunken-crypt');
    await standAt(475);
    await page.evaluate(() => studio.set({ panel: 'inspect' }));
    await options.locator('.option-row .score').first().click();
    const overflow = await page.evaluate(() => {
      const panel = document.querySelector('.inspector')!;
      const right = panel.getBoundingClientRect().right;
      const out = [...panel.querySelectorAll('.option-row, .option-filter, .group-head, .score-parts, .ask')].filter((element) => element.getBoundingClientRect().right > right + 1);
      return { panel: panel.scrollWidth - panel.clientWidth, page: document.documentElement.scrollWidth - innerWidth, out: out.map((element) => element.className) };
    });
    expect(overflow).toEqual({ panel: 0, page: 0, out: [] });
    await options.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}inspect-phone.png` });
    await page.setViewportSize({ width: 1500, height: 900 });
    await options.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}inspect-wide.png` });
    expect(errors).toEqual([]);
  });
});

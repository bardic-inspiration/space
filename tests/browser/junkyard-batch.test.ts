// The junkyard's batch speed, in a file of its own so that its page is fresh: a
// page that has run a batch of D&D plays later batches slower.

import { expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;

const { page, select } = await openSite();

test('100 junkyard matches across the pool', async () => {
  await select('junkyard', '@yard');
  const timed = await page.evaluate(async () => {
    studio.set({ mode: 'analyze' });
    const started = performance.now();
    const batch = await studio.runBatch({ from: 1, to: 100 });
    return { seconds: (performance.now() - started) / 1000, records: batch!.records.length, workers: studio.batchPool.workerCount, cores: navigator.hardwareConcurrency };
  });
  console.log(`100 junkyard matches: ${timed.seconds.toFixed(1)} s on ${timed.workers} workers (${timed.cores} cores)`);
  expect(timed.records).toBe(100);
  // The spec's bound is 10 seconds on 8 workers; scaled to the workers this machine gives.
  expect(timed.seconds).toBeLessThan((10 * 8) / timed.workers);
});

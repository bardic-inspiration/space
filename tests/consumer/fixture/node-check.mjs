// The engine in Node 22, with no DOM: import it, compile the data and play seed 1 of each scenario.
// Prints what it played as JSON. Reading the files is the host's own doing; the engine reads none.

import { readFileSync } from 'node:fs';
import { CORE_COMMIT, compileInput, makeRun, runJob } from '@bardic-inspiration/space/engine';
import { manifest } from '@bardic-inspiration/space/manifest';

const began = performance.now();
const pin = JSON.parse(readFileSync(new URL('./src/pin.json', import.meta.url), 'utf8'));
const records = [];
for (const { file } of pin.assets) {
  const run = await makeRun(JSON.parse(readFileSync(new URL(`./public/data/${file}`, import.meta.url), 'utf8')));
  records.push(runJob(compileInput(run.input), run.hash, '1', null));
}
// What it cost, for the rehearsal's report: the time from the imports to the last record, and the most memory the process held.
const cost = { ms: Math.round(performance.now() - began), peakRssKb: process.resourceUsage().maxRSS };
console.log(JSON.stringify({ manifest, core: CORE_COMMIT, dom: typeof document, records, cost }));

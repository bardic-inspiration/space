// A second host of the engine: a page served under a base of its own, which
// loads nothing of the simulation until it is asked to. It has no Studio code
// and no alias: all it knows of Space is the installed package.

import type { BatchPool, MatchEvidence, Run, RunInput, SessionClient } from '@bardic-inspiration/space/engine';
import pin from './pin.json';

type Engine = typeof import('@bardic-inspiration/space/engine');
type Manifest = typeof import('@bardic-inspiration/space/manifest')['manifest'];

/** What the page leaves on its window once started. */
export interface Playtest {
  engine: Engine;
  manifest: Manifest;
  /** The 5e data of each scenario, as fetched. */
  inputs: Record<string, RunInput>;
  runs: Record<string, Run>;
  session: SessionClient;
  pool: BatchPool;
  played: Record<string, MatchEvidence>;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (text: string) => { $('status').textContent = text; };

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** What of the package is not what this site pinned, by field. */
function mismatches(manifest: Manifest, expected: { coreCommit: string; coreFormat: number }): string[] {
  return (['coreCommit', 'coreFormat'] as const).filter((field) => manifest[field] !== expected[field])
    .map((field) => `${field} is ${manifest[field]}, and this site is pinned to ${expected[field]}`);
}

async function start(): Promise<Playtest | null> {
  say('Loading the engine…');
  const { manifest } = await import('@bardic-inspiration/space/manifest');
  // A test asks for a pin this build can't meet, in the address.
  const asked = new URLSearchParams(location.search);
  const expected = { coreCommit: asked.get('core') ?? pin.coreCommit, coreFormat: Number(asked.get('format') ?? pin.coreFormat) };
  const differs = mismatches(manifest, expected);
  if (differs.length > 0) {
    say(`Refused: the installed engine is not the one this site pinned. ${differs.join('; ')}. Nothing was played.`);
    return null;
  }
  const engine = await import('@bardic-inspiration/space/engine');
  const inputs: Record<string, RunInput> = {};
  const runs: Record<string, Run> = {};
  // The data in the order pinned, each file checked against its digest before it is used.
  for (const asset of pin.assets) {
    const bytes = await (await fetch(`${import.meta.env.BASE_URL}data/${asset.file}`)).arrayBuffer();
    const digest = hex(await crypto.subtle.digest('SHA-256', bytes));
    if (digest !== asset.sha256) {
      say(`Refused: ${asset.file} is not the file this site pinned (${digest}). Nothing was played.`);
      return null;
    }
    inputs[asset.scenario] = JSON.parse(new TextDecoder().decode(bytes)) as RunInput;
    runs[asset.scenario] = await engine.makeRun(inputs[asset.scenario]);
  }
  return { engine, manifest, inputs, runs, session: new engine.SessionClient(), pool: new engine.BatchPool(2), played: {} };
}

$('start').addEventListener('click', async () => {
  $<HTMLButtonElement>('start').disabled = true;
  try {
    const playtest = await start();
    if (!playtest) return;
    (window as unknown as { playtest: Playtest }).playtest = playtest;
    const select = $<HTMLSelectElement>('scenario');
    for (const scenario of Object.keys(playtest.runs)) select.append(new Option(scenario, scenario));
    select.disabled = false;
    $<HTMLButtonElement>('play').disabled = false;
    say(`Ready: Space ${playtest.manifest.version}, core ${playtest.manifest.coreCommit.slice(0, 7)}, format ${playtest.manifest.coreFormat}.`);
    $('play').addEventListener('click', async () => {
      const scenario = select.value;
      say(`Playing ${scenario}…`);
      try {
        const evidence = playtest.played[scenario] = await playtest.session.play(playtest.runs[scenario], 1);
        const { record, log } = evidence;
        const line = document.createElement('li');
        line.dataset.scenario = scenario;
        line.textContent = `${scenario} seed ${record.seed}: ${log.length} events, ${playtest.engine.decisionsOf(log).length} decisions, ${record.logHash}`;
        $('results').append(line);
        say(`Played ${scenario}.`);
      } catch (error) {
        say(`Failed: ${(error as Error).message}`);
      }
    });
  } catch (error) {
    say(`Failed: ${(error as Error).message}`);
  }
});

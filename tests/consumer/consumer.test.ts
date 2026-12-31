// The packed engine in a host that is not the Studio (`docs/package.md`).
// `npm run pack:space` makes the tarball, and `npm run test:consumer` runs
// this: it copies the fixture out of the checkout, installs the tarball there
// by path, typechecks and builds it for `/library/playtest/`, plays in Node,
// and then drives the built page in Chromium. The fixture's data is core's
// own 5e documents as plain values, and what it must play to is core's record.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FORMAT_VERSION } from '../../src/core.ts';
import { Project } from '../../src/project/project.ts';
import { CORE_COMMIT } from '../../vite.config.ts';
import { CORE_ROOT, coreProject } from '../helpers.ts';

type Engine = typeof import('../../src/engine/index.ts');
/** What the fixture's page leaves on its window (`fixture/src/main.ts`). */
interface Playtest {
  engine: Engine;
  manifest: import('../../src/engine/manifest.ts').Manifest;
  inputs: Record<string, import('../../src/engine/index.ts').RunInput>;
  runs: Record<string, import('../../src/engine/index.ts').Run>;
  session: import('../../src/engine/index.ts').SessionClient;
  pool: import('../../src/engine/index.ts').BatchPool;
  played: Record<string, import('../../src/engine/index.ts').MatchEvidence>;
}
declare const playtest: Playtest;

const root = fileURLToPath(new URL('../../', import.meta.url));
const BASE = '/library/playtest/';
const RULESET = 'dnd-5e-2024';
// Seed 1 of the two fixtures, as `spec/release.md` pins them: events, decisions and core's log hash.
const PINNED = [
  { scenario: 'worg-vs-scout', events: 584, decisions: 29, logHash: '4082cf84' },
  { scenario: 'gatehouse', events: 2149, decisions: 84, logHash: '2f705e33' },
];
/** A line of core's that is in every copy of its runtime, and in nothing else. */
const CORE_MARK = 'the snapshot is not a format';
/** What only the Studio's page has: React, Three.js, the editor, its schemas' checker and its variants. */
const STUDIO_MARKS = ['react.transitional.element', 'react-dom', 'WebGLRenderer', '@codemirror', 'EditorView', 'studio/variants', 'bundled-examples'];
// Nothing is evaluated from a string, so the page needs no `unsafe-eval`.
const CSP = "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'";

interface Release {
  name: string; version: string; spaceCommit: string; coreCommit: string; tarball: string; integrity: string;
  entries: string[]; reserved: string[]; sources: string[]; bundled: { name: string; license: string }[];
}

/** Core's own record of a match, as the line it wrote. */
const coreLine = (scenario: string, seed: string): string =>
  readFileSync(`${CORE_ROOT}data/matches/${RULESET}.jsonl`, 'utf8').split('\n').find((line) => line.startsWith(`{"ruleset":"${RULESET}","version":"0.22.0","scenario":"${scenario}","seed":"${seed}"`))!;

/** Every file under a folder, as paths from it. */
const under = (dir: string, at = ''): string[] => readdirSync(join(dir, at), { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? under(dir, join(at, entry.name)) : [join(at, entry.name)]));

let release: Release;
let consumer: string;
let server: Server;
let origin: string;
let browser: Browser;
let nodeRun: { manifest: Playtest['manifest']; core: string; dom: string; records: Record<string, unknown>[] };

const run = (command: string, args: string[]) => execFileSync(command, args, { cwd: consumer, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

interface Opened {
  page: Page;
  /** Every address the page asked for, in order. */
  requests: string[];
  errors: string[];
  status(): Promise<string>;
  /** Waits for the status line to say something that matches. */
  says(pattern: RegExp): Promise<string>;
}

async function open(query = ''): Promise<Opened> {
  const page = await browser.newPage();
  const requests: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}${BASE}${query}`);
  const status = async () => (await page.textContent('#status')) ?? '';
  return {
    page, requests, errors, status,
    says: async (pattern) => {
      await page.waitForFunction((source) => new RegExp(source).test(document.getElementById('status')!.textContent ?? ''), pattern.source);
      return status();
    },
  };
}

/** A page that was started, and has played seed 1 of both fixtures through its controls. */
async function played(): Promise<Opened> {
  const opened = await open();
  await opened.page.click('#start');
  await opened.says(/^Ready/);
  for (const { scenario } of PINNED) {
    await opened.page.selectOption('#scenario', scenario);
    await opened.page.click('#play');
    await opened.says(new RegExp(`^Played ${scenario}`));
  }
  return opened;
}

beforeAll(async () => {
  if (!existsSync(`${root}dist/package/release.json`)) throw new Error('the package is not packed: run `npm run pack:space` first');
  release = JSON.parse(readFileSync(`${root}dist/package/release.json`, 'utf8')) as Release;

  // The host, outside the checkout: no file of the Studio is beside it or above it.
  consumer = mkdtempSync(join(tmpdir(), 'space-consumer-'));
  cpSync(`${root}tests/consumer/fixture`, consumer, { recursive: true });
  mkdirSync(`${consumer}/public/data`, { recursive: true });
  cpSync(`${CORE_ROOT}NOTICE.md`, `${consumer}/public/NOTICE.md`);
  const project = await Project.open(coreProject());
  const assets = PINNED.map(({ scenario }) => {
    const text = JSON.stringify(project.resolve(RULESET, `@${scenario}`)!.input);
    writeFileSync(`${consumer}/public/data/${scenario}.json`, text);
    return { scenario, file: `${scenario}.json`, sha256: createHash('sha256').update(text).digest('hex') };
  });
  writeFileSync(`${consumer}/src/pin.json`, JSON.stringify({ coreCommit: CORE_COMMIT, coreFormat: FORMAT_VERSION, ruleset: { id: RULESET, version: '0.22.0' }, assets }, null, 2));
  const versionOf = (name: string) => (JSON.parse(readFileSync(`${root}node_modules/${name}/package.json`, 'utf8')) as { version: string }).version;
  writeFileSync(`${consumer}/package.json`, JSON.stringify({
    name: 'playtest-fixture', private: true, type: 'module',
    dependencies: { [release.name]: `file:${root}dist/package/${release.tarball}` },
    devDependencies: { typescript: versionOf('typescript'), vite: versionOf('vite') },
  }, null, 2));

  // Installed once to write the lockfile, and then again from the lockfile alone, which checks the tarball's integrity.
  run('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline']);
  rmSync(`${consumer}/node_modules`, { recursive: true });
  run('npm', ['ci', '--no-audit', '--no-fund', '--prefer-offline']);
  run('npx', ['tsc', '--noEmit']);
  // What a Node host takes, with no DOM library and the package's declarations checked too.
  run('npx', ['tsc', '--noEmit', '-p', 'tsconfig.node.json']);
  run('npx', ['vite', 'build', '--logLevel', 'warn']);
  nodeRun = JSON.parse(run(process.execPath, ['node-check.mjs']));

  const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8' };
  server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://host').pathname;
    const file = path.startsWith(BASE) ? join(consumer, 'dist', path === BASE ? 'index.html' : path.slice(BASE.length)) : '';
    if (!file || !existsSync(file) || !statSync(file).isFile()) return void response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': CSP });
    response.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  // `SPACE_CONSUMER_KEEP=1` leaves the host where it was built, and says where, to look at it by hand.
  if (consumer && process.env.SPACE_CONSUMER_KEEP) process.stderr.write(`the consumer is kept at ${consumer}\n`);
  else if (consumer) rmSync(consumer, { recursive: true, force: true });
});

describe('the packed engine', () => {
  test('is installed by path, under the integrity its lockfile holds', () => {
    const lock = JSON.parse(readFileSync(`${consumer}/package-lock.json`, 'utf8')) as { packages: Record<string, { version: string; integrity: string }> };
    const installed = lock.packages[`node_modules/${release.name}`];
    expect(installed.integrity).toBe(release.integrity);
    expect(installed.version).toBe(release.version);
    const held = JSON.parse(readFileSync(`${consumer}/node_modules/${release.name}/package.json`, 'utf8')) as { private: boolean; exports: Record<string, unknown>; dependencies?: unknown };
    expect(held.private).toBe(true);
    expect(held.dependencies).toBeUndefined();
  });

  test('offers the engine and the manifest, and keeps the name of the board for its own entry', () => {
    const held = JSON.parse(readFileSync(`${consumer}/node_modules/${release.name}/package.json`, 'utf8')) as { exports: Record<string, unknown> };
    expect(Object.keys(held.exports)).toEqual(['./engine', './manifest', './package.json']);
    expect(release.reserved).toEqual(['board']);
    expect(under(`${consumer}/node_modules/${release.name}`).filter((file) => /board/i.test(file) && !file.includes('types'))).toEqual([]);
  });

  test('holds the engine alone: no React, Three.js, editor, example or file access, and core once', () => {
    // What of the Studio went in, by module: the engine, the metrics, the state cache and the door to core.
    expect(release.sources.filter((source) => !/^src\/(engine\/|analyze\/metrics\.ts$|log\/cursor\.ts$|core\.ts$)/.test(source))).toEqual([]);
    expect(release.bundled.map(({ name }) => name)).toEqual(['@bardic-inspiration/core', '@marcbachmann/cel-js', 'immer']);
    const dist = `${consumer}/node_modules/${release.name}/dist`;
    const scripts = under(dist).filter((file) => file.endsWith('.js'));
    const text = Object.fromEntries(scripts.map((file) => [file, readFileSync(join(dist, file), 'utf8')]));
    // Every import is of a file of the package itself: nothing is left for the host to resolve or to alias.
    const imports = Object.values(text).flatMap((code) => [...code.matchAll(/^(?:import|export)\b[^'"\n]*?from\s*["']([^"']+)["']|^import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm)].map((found) => found[1] ?? found[2] ?? found[3]));
    expect(imports.length).toBeGreaterThan(5);
    expect(imports.filter((spec) => !spec.startsWith('./') && !spec.startsWith('../'))).toEqual([]);
    for (const mark of [...STUDIO_MARKS, 'node:fs', 'node:path', 'new Function(']) expect(scripts.filter((file) => text[file].includes(mark)), mark).toEqual([]);
    expect(scripts.filter((file) => text[file].includes(CORE_MARK))).toHaveLength(1);
  });

  test('carries its own license and that of each package bundled into it', () => {
    const held = `${consumer}/node_modules/${release.name}`;
    expect(readFileSync(`${held}/LICENSE`, 'utf8')).toContain('MIT License');
    expect(readdirSync(`${held}/licenses`).sort()).toEqual(['@bardic-inspiration__core.txt', '@marcbachmann__cel-js.txt', 'immer.txt']);
  });

  test('has a manifest that imports nothing, and says the core commit and format the engine runs', () => {
    const code = readFileSync(`${consumer}/node_modules/${release.name}/dist/manifest.js`, 'utf8');
    expect(code).not.toMatch(/\bimport\b|\bfrom\s*["']/);
    expect(code.length).toBeLessThan(2000);
    expect(nodeRun.manifest.coreCommit).toBe(nodeRun.core);
    expect(nodeRun.manifest.coreFormat).toBe(FORMAT_VERSION);
  });

  test('was typechecked, in `beforeAll`, for a host with no DOM library', () => {
    const config = JSON.parse(readFileSync(`${consumer}/tsconfig.node.json`, 'utf8')) as { compilerOptions: { lib: string[]; types: string[]; skipLibCheck: boolean } };
    expect(config.compilerOptions).toMatchObject({ lib: ['ES2023'], types: [], skipLibCheck: false });
    // The script it checks takes the clients, whose declarations once named `Worker`.
    expect(readFileSync(`${consumer}/node/play.ts`, 'utf8')).toMatch(/SessionClient[\s\S]*BatchPool/);
  });

  test('is imported in Node with no DOM, and plays seed 1 of both fixtures to the bytes of core\'s records', () => {
    expect(nodeRun.dom).toBe('undefined');
    expect(nodeRun.manifest).toEqual({ version: release.version, spaceCommit: release.spaceCommit, coreCommit: CORE_COMMIT, coreFormat: FORMAT_VERSION });
    expect(nodeRun.manifest.coreCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(nodeRun.manifest.spaceCommit).toMatch(/^[0-9a-f]{40}(-dirty)?$/);
    for (const [index, { scenario, events, decisions, logHash }] of PINNED.entries()) {
      const { variant, metrics, cells, ...record } = nodeRun.records[index];
      expect(JSON.stringify(record)).toBe(coreLine(scenario, '1'));
      expect(record).toMatchObject({ scenario, events, decisions, logHash });
      expect(variant).toMatch(/^[0-9a-f]{16}$/);
      expect(metrics).toEqual({});
      expect(Object.keys(cells as object)).toContain('occupancy');
    }
  });
});

describe('the second host, built for /library/playtest/', () => {
  test('fetches no engine, data or worker until the tester starts the playtest', async () => {
    const { page, requests, errors } = await open();
    await page.waitForLoadState('networkidle');
    expect(requests.every((url) => url.startsWith(`${origin}${BASE}`))).toBe(true);
    const scripts = requests.filter((url) => url.endsWith('.js'));
    expect(scripts).toHaveLength(1);
    // That script is the page's own, with the manifest in it and nothing of core.
    const first = readFileSync(join(consumer, 'dist', scripts[0].slice(`${origin}${BASE}`.length)), 'utf8');
    expect(first.length).toBeLessThan(20000);
    expect(first).toContain(release.spaceCommit);
    expect(first).not.toContain(CORE_MARK);
    expect(requests.filter((url) => /worker|\/data\//.test(url))).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  test('loads the engine and the data on starting, and each worker from under the base when its client is first used', async () => {
    const { page, requests, errors, says } = await open();
    await page.click('#start');
    expect(await says(/^Ready/)).toBe(`Ready: Space ${release.version}, core ${CORE_COMMIT.slice(0, 7)}, format ${FORMAT_VERSION}.`);
    expect(requests.filter((url) => url.includes('/data/')).map((url) => url.slice(origin.length))).toEqual(PINNED.map(({ scenario }) => `${BASE}data/${scenario}.json`));
    // The clients stand, and no worker has been made for them.
    expect(requests.filter((url) => url.includes('worker'))).toEqual([]);

    await page.click('#play');
    await says(/^Played/);
    const session = requests.filter((url) => url.includes('worker'));
    expect(session).toHaveLength(1);
    expect(session[0].slice(origin.length)).toMatch(/^\/library\/playtest\/assets\/session\.worker-[\w-]+\.js$/);

    await page.evaluate(() => playtest.pool.run(playtest.runs['worg-vs-scout'], ['1'], null).done);
    const batch = requests.filter((url) => url.includes('batch.worker'));
    expect(batch.length).toBeGreaterThan(0);
    for (const url of batch) expect(url.slice(origin.length)).toMatch(/^\/library\/playtest\/assets\/batch\.worker-[\w-]+\.js$/);

    expect(requests.filter((url) => !url.startsWith(`${origin}${BASE}`))).toEqual([]);
    expect(requests.filter((url) => /board/i.test(url))).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });

  test('ships no file of the Studio, and one core runtime to the page and to each worker', () => {
    const assets = under(`${consumer}/dist`).filter((file) => file.endsWith('.js'));
    const text = Object.fromEntries(assets.map((file) => [file, readFileSync(join(consumer, 'dist', file), 'utf8')]));
    for (const mark of STUDIO_MARKS) expect(assets.filter((file) => text[file].includes(mark)), mark).toEqual([]);
    expect(assets.filter((file) => /board/i.test(file))).toEqual([]);
    const withCore = assets.filter((file) => text[file].includes(CORE_MARK));
    expect(withCore.filter((file) => !file.includes('worker'))).toHaveLength(1);
    expect(withCore.filter((file) => file.includes('session.worker'))).toHaveLength(1);
    expect(withCore.filter((file) => file.includes('batch.worker'))).toHaveLength(1);
  });

  test('serves the notice for the 5e material it ships', async () => {
    const { page } = await open();
    expect(await page.getAttribute('footer a', 'href')).toBe('NOTICE.md');
    const notice = await (await fetch(`${origin}${BASE}NOTICE.md`)).text();
    expect(notice).toContain('System Reference Document 5.2.1');
    await page.close();
  });

  test('refuses a package that is not the one it pinned, in sight, and plays nothing', async () => {
    const { page, requests, says } = await open(`?core=${'0'.repeat(40)}`);
    await page.click('#start');
    const refusal = await says(/^Refused/);
    expect(refusal).toContain(`coreCommit is ${CORE_COMMIT}, and this site is pinned to ${'0'.repeat(40)}`);
    expect(await page.isVisible('#status')).toBe(true);
    expect(await page.isDisabled('#play')).toBe(true);
    expect(requests.filter((url) => /worker|\/data\//.test(url))).toEqual([]);
    await page.close();

    const format = await open('?format=5');
    await format.page.click('#start');
    expect(await format.says(/^Refused/)).toContain(`coreFormat is ${FORMAT_VERSION}, and this site is pinned to 5`);
    await format.page.close();
  });

  test('refuses data of another ruleset version than it pinned, and a data file that was changed, in sight, and plays nothing', async () => {
    const version = await open('?ruleset=0.23.0');
    await version.page.click('#start');
    expect(await version.says(/^Refused/)).toBe(`Refused: worg-vs-scout.json holds ${RULESET} 0.22.0, and this site is pinned to ${RULESET} 0.23.0. Nothing was played.`);
    expect(await version.page.isVisible('#status')).toBe(true);
    expect(await version.page.isDisabled('#play')).toBe(true);
    expect(version.requests.filter((url) => url.includes('worker'))).toEqual([]);
    await version.page.close();

    const changed = await open();
    const held = readFileSync(`${consumer}/dist/data/gatehouse.json`, 'utf8');
    const body = held.replace('"gatehouse"', '"gatehousf"');
    expect(body).not.toBe(held);
    await changed.page.route('**/data/gatehouse.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
    await changed.page.click('#start');
    expect(await changed.says(/^Refused/)).toBe(`Refused: gatehouse.json is not the file this site pinned (${createHash('sha256').update(body).digest('hex')}). Nothing was played.`);
    expect(await changed.page.isVisible('#status')).toBe(true);
    expect(await changed.page.isDisabled('#play')).toBe(true);
    expect(changed.requests.filter((url) => url.includes('worker'))).toEqual([]);
    expect(await changed.page.evaluate(() => 'playtest' in window)).toBe(false);
    await changed.page.close();
  });

  test('asks a seed given as a number and as a string once, and settles a batch whose host throws', async () => {
    const { page } = await played();
    const got = await page.evaluate(async () => {
      const { runs, pool } = playtest;
      const run = runs['worg-vs-scout'];
      const settle = (make: () => { done: Promise<unknown> }) => { try { return make().done.then(() => 'resolved', (error: Error) => `rejected: ${error.message}`); } catch (error) { return `refused: ${(error as Error).message}`; } };
      return {
        twice: await settle(() => pool.run(run, [1, '1'] as string[], null)),
        numbers: (await pool.run(run, [1, 2] as unknown as string[], null).done).records.map((record) => record.seed),
        thrown: await settle(() => pool.run(run, ['1', '2', '3'], null, () => { throw new Error('the host\'s own mistake'); })),
        after: (await pool.run(run, ['1'], null).done).records.length,
      };
    });
    expect(got).toEqual({ twice: 'refused: seed 1 is asked for twice', numbers: ['1', '2'], thrown: 'rejected: the host\'s own mistake', after: 1 });
    await page.close();
  });

  test('plays Worg vs Scout and the Gatehouse to the pinned records, the same in a session, a batch and Node', async () => {
    const { page, errors } = await played();
    for (const [index, { scenario, events, decisions, logHash }] of PINNED.entries()) {
      expect(await page.textContent(`#results [data-scenario="${scenario}"]`)).toBe(`${scenario} seed 1: ${events} events, ${decisions} decisions, ${logHash}`);
      const got = await page.evaluate(async (name) => {
        const { engine, runs, session, pool, played } = playtest;
        const evidence = played[name];
        const [batched] = (await pool.run(runs[name], ['1'], null).done).records;
        if (engine.failed(batched)) throw new Error(batched.error);
        const { variant, metrics, cells, ...record } = batched;
        return {
          session: JSON.stringify(evidence.record), batch: JSON.stringify(record), variant, run: runs[name].hash, evidence: [evidence.core, evidence.variant],
          hashed: engine.hashLog(evidence.log), replay: await session.replay(runs[name], evidence),
        };
      }, scenario);
      // The raw bytes of core's record, four ways: core's own line, Node, the session worker and a batch worker.
      const line = coreLine(scenario, '1');
      expect(got.session).toBe(line);
      expect(got.batch).toBe(line);
      const { variant, metrics, cells, ...node } = nodeRun.records[index];
      expect(JSON.stringify(node)).toBe(line);
      expect([got.variant, variant]).toEqual([got.run, got.run]);
      expect(got.evidence).toEqual([CORE_COMMIT, got.run]);
      expect(got.hashed).toBe(logHash);
      expect(got.replay).toEqual({ ok: true });
    }
    expect(errors).toEqual([]);
    await page.close();
  });

  test('folds the log at setup, a decision and the end, and branches a decision without changing its parent', async () => {
    const { page } = await played();
    const got = await page.evaluate(async () => {
      const { engine, runs, session, played } = playtest;
      const run = runs['worg-vs-scout'];
      const evidence = played['worg-vs-scout'];
      const { log } = evidence;
      const text = JSON.stringify(log);
      const { initial, setupCount } = await session.prepare(run);
      const cache = new engine.StateCache(log);
      const decisions = engine.decisionsOf(log);
      // A decision with a choice in it, past the first.
      let seq = -1;
      let info = await session.decision(run, evidence, decisions[0]);
      for (const at of decisions.slice(1)) {
        info = await session.decision(run, evidence, at);
        seq = at;
        if (info.options.length > 1 && info.chosen >= 0) break;
      }
      const end = cache.at(log.length);
      const before = cache.at(seq);
      const intent = info.options[info.chosen].intent;
      const explained = await session.explain(run, evidence, seq, intent);
      const same = await session.branch(run, evidence, seq, { choose: engine.choiceOf(info, info.chosen) });
      const other = (info.chosen + 1) % info.options.length;
      const forked = await session.branch(run, evidence, seq, { choose: engine.choiceOf(info, other) });
      return {
        setup: [setupCount, Object.keys(initial.entities).length, Object.keys(cache.at(1 + setupCount).entities).length, JSON.stringify(cache.at(1 + setupCount).entities) === JSON.stringify(initial.entities)],
        decisions: decisions.length, options: info.options.length, entry: log[seq].t,
        rewound: Object.keys(before.entities).length > 0 && JSON.stringify(before) !== JSON.stringify(end),
        explained: explained && explained.intent === intent && explained.legal > 0,
        same: [same.record.logHash, JSON.stringify(same.log) === text],
        forked: {
          hash: forked.record.logHash, hashed: engine.hashLog(forked.log),
          before: JSON.stringify(forked.log.slice(0, seq)) === JSON.stringify(log.slice(0, seq)),
          entry: JSON.stringify(forked.log[seq]) !== JSON.stringify(log[seq]),
          replay: await session.replay(run, forked),
        },
        parent: [JSON.stringify(log) === text, engine.hashLog(log), await session.replay(run, evidence)],
      };
    });
    const [setupCount, initial, folded, sameEntities] = got.setup;
    expect(setupCount).toBeGreaterThan(0);
    expect(initial).toBeGreaterThan(0);
    expect([folded, sameEntities]).toEqual([initial, true]);
    expect(got).toMatchObject({ decisions: 29, entry: 'intent', rewound: true, explained: true });
    expect(got.options).toBeGreaterThan(1);
    expect(got.same).toEqual(['4082cf84', true]);
    expect(got.forked.hash).not.toBe('4082cf84');
    expect(got.forked).toEqual({ hash: got.forked.hashed, hashed: got.forked.hashed, before: true, entry: true, replay: { ok: true } });
    expect(got.parent).toEqual([true, '4082cf84', { ok: true }]);
    await page.close();
  });

  test('refuses an altered log and a match of another variant, saying which', async () => {
    const { page } = await played();
    const got = await page.evaluate(async () => {
      const { engine, runs, session, played } = playtest;
      const [worg, gatehouse] = [runs['worg-vs-scout'], runs.gatehouse];
      const evidence = played['worg-vs-scout'];
      const seq = engine.decisionsOf(evidence.log)[3];
      const altered = { ...evidence, log: evidence.log.slice(0, -1) };
      const refused = (asked: Promise<unknown>) => asked.then(() => 'answered', (error: Error) => `${error instanceof engine.Incompatible ? 'Incompatible' : 'Error'}: ${error.message}`);
      return {
        altered: [await session.replay(worg, altered), await refused(session.decision(worg, altered, seq))],
        variant: [await session.replay(gatehouse, evidence), await refused(session.branch(gatehouse, evidence, seq, {}))],
        still: await session.replay(worg, evidence),
      };
    });
    expect(got.altered[0]).toMatchObject({ ok: false, error: expect.stringContaining('the log has been altered') });
    expect(got.altered[1]).toMatch(/^Incompatible: .*the log has been altered/);
    expect(got.variant[0]).toMatchObject({ ok: false, error: expect.stringContaining('was played under variant') });
    expect(got.variant[1]).toMatch(/^Incompatible: .*was played under variant/);
    expect(got.still).toEqual({ ok: true });
    await page.close();
  });

  test('cancels a batch and a play, leaving nothing pending, and plays again on the same clients', async () => {
    const { page, errors } = await played();
    const got = await page.evaluate(async () => {
      const { engine, runs, session, pool } = playtest;
      const run = runs['worg-vs-scout'];
      const seeds = Array.from({ length: 12 }, (_, index) => String(index + 1));
      let settled = 0;
      const handle = pool.run(run, seeds, null, (_record, done) => {
        if (done === 1) handle.cancel();
      });
      const stopped = await handle.done.finally(() => { settled += 1; });
      const [again] = (await pool.run(run, ['1'], null).done).records;
      const first = session.play(run, 2).then(() => 'played', (error: Error) => (error instanceof engine.Cancelled ? 'cancelled' : `failed: ${error.message}`));
      session.cancelPlay();
      const next = await session.play(run, 1);
      return {
        stopped: [stopped.cancelled, stopped.records.length, stopped.records.every((record, index) => index === 0 || Number(record.seed) > Number(stopped.records[index - 1].seed)), settled],
        again: engine.failed(again) ? again.error : again.logHash,
        play: [await first, next.record.logHash],
      };
    });
    const [cancelled, count, inOrder, settled] = got.stopped;
    expect([cancelled, inOrder, settled]).toEqual([true, true, 1]);
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThan(12);
    expect(got.again).toBe('4082cf84');
    expect(got.play).toEqual(['cancelled', '4082cf84']);
    expect(errors).toEqual([]);
    await page.close();
  });

  test('reports a bad binding with core\'s code, path and message before anything is played', async () => {
    const { page } = await played();
    const got = await page.evaluate(async () => {
      const { engine, inputs, session, pool } = playtest;
      const input = inputs['worg-vs-scout'];
      // The worg's seat, bound to a behavior the ruleset doesn't have.
      const seat = 'wild';
      const bad = await engine.makeRun({ ...input, bind: { ...input.bind, [seat]: 'no-such-behavior' } });
      const issues = (asked: Promise<unknown>) => asked.then(() => null, (error: Error) => (error instanceof engine.InputErrors ? error.issues : [{ path: '', message: error.message }]));
      return { seat, prepare: await issues(session.prepare(bad)), batch: await issues(pool.run(bad, ['1'], null).done) };
    });
    expect(got.prepare).toHaveLength(1);
    expect(got.prepare![0]).toMatchObject({ code: expect.any(String), path: expect.stringContaining(got.seat), message: expect.stringContaining('no-such-behavior') });
    expect(got.batch).toEqual(got.prepare);
    await page.close();
  });

  test('plays changed content under rules of its own, and the first run still under its own', async () => {
    const { page } = await played();
    const got = await page.evaluate(async () => {
      const { engine, inputs, runs, session, pool } = playtest;
      const run = runs['worg-vs-scout'];
      const input = structuredClone(inputs['worg-vs-scout']);
      // The worg can no longer be hit.
      const monsters = (input.content as { entries: Record<string, { fields: Record<string, unknown> }> }[]).find((doc) => 'worg-stats' in doc.entries)!;
      monsters.entries['worg-stats'].fields.ac = 30;
      const changed = await engine.makeRun(input);
      const hashOf = async (asked: typeof run) => {
        const [record] = (await pool.run(asked, ['1'], null).done).records;
        return engine.failed(record) ? record.error : record.logHash;
      };
      return {
        names: [changed.rules !== run.rules, changed.hash !== run.hash],
        session: [(await session.play(changed, 1)).record.logHash, (await session.play(run, 1)).record.logHash, (await session.play(changed, 1)).record.logHash],
        batch: [await hashOf(changed), await hashOf(run), await hashOf(changed)],
      };
    });
    expect(got.names).toEqual([true, true]);
    const [changed, first, again] = got.session;
    expect(changed).not.toBe('4082cf84');
    expect([first, again]).toEqual(['4082cf84', changed]);
    expect(got.batch).toEqual(got.session);
    await page.close();
  });

  test('says so when a worker file is missing, leaves nothing pending, and plays once the file is back', async () => {
    const { page, says } = await open();
    await page.route('**/session.worker-*.js', (route) => route.fulfill({ status: 404, body: '' }));
    await page.click('#start');
    await says(/^Ready/);
    await page.click('#play');
    expect(await says(/^Failed/)).toBe('Failed: the session worker failed');
    expect(await page.isVisible('#status')).toBe(true);

    await page.unroute('**/session.worker-*.js');
    await page.click('#play');
    await says(/^Played worg-vs-scout/);
    expect(await page.textContent('#results [data-scenario="worg-vs-scout"]')).toContain('4082cf84');
    await page.close();
  });
});

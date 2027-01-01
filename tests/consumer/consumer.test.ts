// The packed engine in a host that is not the Studio (`docs/package.md`).
// `npm run pack:space` makes the tarball, and `npm run test:consumer` runs
// this: it copies the fixture out of the checkout, installs the tarball there
// by path, typechecks and builds it for `/library/playtest/`, plays in Node,
// and then drives the built page in Chromium. The fixture's data is core's
// own 5e documents as plain values, and what it must play to is core's record.
// The fixture's second page mounts the package's board, and is built apart
// for `/library/maps/`.

import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { arch, cpus, platform, tmpdir, totalmem } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FORMAT_VERSION } from '../../src/core.ts';
import { compileInput, compileRules, makeRun, runJob, type RunInput } from '../../src/engine/index.ts';
import { Project } from '../../src/project/project.ts';
import { CORE_COMMIT } from '../../vite.config.ts';
import { CORE_ROOT, coreProject } from '../helpers.ts';
import { builtCharacter, partyFight } from '../party.ts';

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

type BoardApi = typeof import('../../src/board/index.ts');
type Cell = import('../../src/board/index.ts').Cell;
type Scene = import('../../src/board/index.ts').Scene;
type Selection = import('../../src/board/index.ts').Selection;
/** One board of the fixture's second page (`fixture/src/board.ts`). */
interface Host {
  handle: import('../../src/board/index.ts').BoardHandle;
  canvas: HTMLCanvasElement;
  picks: { cell: Cell | null; entity: string | null }[];
  pointers: import('../../src/board/index.ts').BoardPointer[];
  claim: boolean;
}
interface Maps {
  api: BoardApi;
  scenes: Record<string, Scene>;
  hosts: Record<string, Host>;
  mount(id: string): Host;
  inked(id: string, selection?: Selection | null): Promise<number>;
  match(scenario: string): Promise<{ engine: Engine; run: import('../../src/engine/index.ts').Run; session: import('../../src/engine/index.ts').SessionClient; evidence: import('../../src/engine/index.ts').MatchEvidence }>;
}
declare const maps: Maps;

const root = fileURLToPath(new URL('../../', import.meta.url));
const BASE = '/library/playtest/';
const MAPS = '/library/maps/';
const RULESET = 'dnd-5e-2024';
// Seed 1 of the two fixtures, as `docs/testing.md` pins them: events, decisions and core's log hash.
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
  name: string; version: string; spaceCommit: string; coreCommit: string; coreFormat: number; tarball: string; integrity: string;
  shasum: string; files: number; bytes: number;
  entries: string[]; sources: string[]; bundled: { name: string; license: string }[];
  /** For each entry and worker, the files it loads when imported, and the modules and packages in them. */
  reach: Record<string, { files: string[]; sources: string[]; bundled: string[] }>;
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
let nodeRun: { manifest: Playtest['manifest']; core: string; dom: string; records: Record<string, unknown>[]; cost: { ms: number; peakRssKb: number } };
/** The party's fight as the checkout's own engine plays seed 1 of it in this process: the record a batch gives, as bytes. */
let partyRecord: string;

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
  // A fight with two characters built under core's rules: core's export of each, proof and all, by slot (`tests/party.ts`).
  const worg = project.resolve(RULESET, '@worg-vs-scout')!.input;
  const rules = compileRules(worg);
  const party: RunInput = { ...worg, scenario: partyFight(rules, worg), bind: {}, entrants: { hero: builtCharacter(rules, 'quickFighter'), ally: builtCharacter(rules, 'quickBarbarian') } };
  writeFileSync(`${consumer}/public/data/party.json`, JSON.stringify(party));
  partyRecord = JSON.stringify(runJob(compileInput(party), (await makeRun(party)).hash, '1', null));
  writeFileSync(`${consumer}/src/pin.json`, JSON.stringify({ coreCommit: CORE_COMMIT, coreFormat: FORMAT_VERSION, ruleset: { id: RULESET, version: '0.22.0' }, assets }, null, 2));
  const versionOf = (name: string) => (JSON.parse(readFileSync(`${root}node_modules/${name}/package.json`, 'utf8')) as { version: string }).version;
  writeFileSync(`${consumer}/package.json`, JSON.stringify({
    name: 'playtest-fixture', private: true, type: 'module',
    dependencies: { [release.name]: `file:${root}dist/package/${release.tarball}` },
    devDependencies: { typescript: versionOf('typescript'), vite: versionOf('vite') },
  }, null, 2));

  // Installed once to write the lockfile, and then again from the lockfile alone: the package of the integrity it holds, from npm's cache or from the file.
  run('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline']);
  rmSync(`${consumer}/node_modules`, { recursive: true });
  run('npm', ['ci', '--no-audit', '--no-fund', '--prefer-offline']);
  run('npx', ['tsc', '--noEmit']);
  // What a Node host takes, with no DOM library and the package's declarations checked too.
  run('npx', ['tsc', '--noEmit', '-p', 'tsconfig.node.json']);
  run('npx', ['vite', 'build', '--logLevel', 'warn']);
  run('npx', ['vite', 'build', '--config', 'vite.board.config.ts', '--logLevel', 'warn']);
  nodeRun = JSON.parse(run(process.execPath, ['node-check.mjs']));

  const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8' };
  server = createServer((request, response) => {
    const path = new URL(request.url!, 'http://host').pathname;
    const file = path.startsWith(BASE) ? join(consumer, 'dist', path === BASE ? 'index.html' : path.slice(BASE.length))
      : path.startsWith(MAPS) ? join(consumer, 'dist-board', path === MAPS ? 'board.html' : path.slice(MAPS.length)) : '';
    if (!file || !existsSync(file) || !statSync(file).isFile()) return void response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Security-Policy': CSP });
    response.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Software WebGL, so the board draws on a machine with no GPU.
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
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

  test('offers the engine, the manifest and the board, each as an entry of its own', () => {
    const held = JSON.parse(readFileSync(`${consumer}/node_modules/${release.name}/package.json`, 'utf8')) as { exports: Record<string, unknown> };
    expect(Object.keys(held.exports)).toEqual(['./engine', './manifest', './board', './package.json']);
    expect(release.entries).toEqual(['engine', 'manifest', 'board']);
    // The board's declarations name nothing of Three.js or of the Studio's forms: a consumer's compiler reads the entry, the map and the footprint check.
    const types = under(`${consumer}/node_modules/${release.name}/dist/types/src`);
    expect(types.filter((file) => /^(board|forms|ui)\//.test(file))).toEqual(['board/index.d.ts']);
    expect(types.filter((file) => /\bfrom\s+["']three/.test(readFileSync(`${consumer}/node_modules/${release.name}/dist/types/src/${file}`, 'utf8')))).toEqual([]);
  });

  test('loads the engine alone with no Three.js, React, editor, example or file access, and holds core once', () => {
    const dist = `${consumer}/node_modules/${release.name}/dist`;
    const scripts = under(dist).filter((file) => file.endsWith('.js'));
    const text = Object.fromEntries(scripts.map((file) => [file, readFileSync(join(dist, file), 'utf8')]));
    // What importing the engine, the manifest or a worker loads: its file, and every file that one imports.
    const alone = ['engine', 'manifest', 'session.worker', 'batch.worker'];
    for (const entry of alone) {
      const { files, sources, bundled } = release.reach[entry];
      // What of the Studio went in, by module: the engine, the metrics, the state cache and the door to core.
      expect(sources.filter((source) => !/^src\/(engine\/|analyze\/metrics\.ts$|log\/cursor\.ts$|core\.ts$)/.test(source)), entry).toEqual([]);
      expect(bundled.filter((name) => !['@bardic-inspiration/core', '@marcbachmann/cel-js', 'immer'].includes(name)), entry).toEqual([]);
      for (const mark of STUDIO_MARKS) expect(files.filter((file) => text[file].includes(mark)), `${entry}: ${mark}`).toEqual([]);
      // The list is what the files themselves say: each names, with `import … from`, only files on it.
      for (const file of files) {
        const named = [...text[file].matchAll(/^(?:import|export)\b[^'"\n]*?from\s*["']([^"']+)["']|^import\s*["']([^"']+)["']/gm)].map((found) => join(file, '..', found[1] ?? found[2]));
        expect(named.filter((to) => !files.includes(to)), file).toEqual([]);
      }
    }
    expect(release.reach.manifest.files).toEqual(['manifest.js']);
    // Three.js is in the board, and in what only the board loads.
    const three = scripts.filter((file) => text[file].includes('WebGLRenderer'));
    expect(three.length).toBeGreaterThan(0);
    expect(three.filter((file) => !release.reach.board.files.includes(file))).toEqual([]);
    expect(release.reach.board.bundled).toContain('three');
    expect(release.bundled.map(({ name }) => name)).toEqual(['@bardic-inspiration/core', '@marcbachmann/cel-js', 'immer', 'three']);
    // No file but the board's own holds React, the editor, an example or a variant.
    for (const mark of STUDIO_MARKS.filter((one) => one !== 'WebGLRenderer')) expect(scripts.filter((file) => text[file].includes(mark)), mark).toEqual([]);
    // Every import is of a file of the package itself: nothing is left for the host to resolve or to alias.
    const imports = Object.values(text).flatMap((code) => [...code.matchAll(/^(?:import|export)\b[^'"\n]*?from\s*["']([^"']+)["']|^import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm)].map((found) => found[1] ?? found[2] ?? found[3]));
    expect(imports.length).toBeGreaterThan(5);
    expect(imports.filter((spec) => !spec.startsWith('./') && !spec.startsWith('../'))).toEqual([]);
    for (const mark of ['node:fs', 'node:path', 'new Function(']) expect(scripts.filter((file) => text[file].includes(mark)), mark).toEqual([]);
    expect(scripts.filter((file) => text[file].includes(CORE_MARK))).toHaveLength(1);
  });

  test('carries its own license and that of each package bundled into it', () => {
    const held = `${consumer}/node_modules/${release.name}`;
    expect(readFileSync(`${held}/LICENSE`, 'utf8')).toContain('MIT License');
    expect(readdirSync(`${held}/licenses`).sort()).toEqual(['@bardic-inspiration__core.txt', '@marcbachmann__cel-js.txt', 'immer.txt', 'three.txt']);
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
  test('runs the same seeds on a fight and an edit of it, shows what the edit set up, resumes a cancelled batch with only the seeds left, and reopens a row', async () => {
    const { page, errors } = await played();
    const got = await page.evaluate(async () => {
      const { engine, inputs, runs, session, pool } = playtest;
      const run = runs['worg-vs-scout'];
      const input = structuredClone(inputs['worg-vs-scout']);
      // The one edit: the worg's Armor Class.
      const monsters = (input.content as { entries: Record<string, { fields: Record<string, unknown> }> }[]).find((doc) => 'worg-stats' in doc.entries)!;
      const was = monsters.entries['worg-stats'].fields.ac;
      monsters.entries['worg-stats'].fields.ac = 30;
      const edited = await engine.makeRun(input);
      /** Where two values differ, as paths. */
      const differs = (a: unknown, b: unknown, at = ''): string[] => {
        if (a === b) return [];
        if (a && b && typeof a === 'object' && typeof b === 'object') {
          const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
          return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((key) => differs(left[key], right[key], at ? `${at}.${key}` : key));
        }
        return [`${at}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`];
      };
      const setup = differs((await session.prepare(run)).initial, (await session.prepare(edited)).initial);

      const seeds = Array.from({ length: 8 }, (_, index) => String(index + 1));
      const base = (await pool.run(run, seeds, null).done).records;
      // The edit's batch is stopped after its third record, and only what it lacks is asked for again.
      const handle = pool.run(edited, seeds, null, (_record, done) => {
        if (done === 3) handle.cancel();
      });
      const stopped = await handle.done;
      const had = new Set(stopped.records.map((record) => record.seed));
      const left = seeds.filter((seed) => !had.has(seed));
      const resumed = await pool.run(edited, left, null).done;
      const joined = [...stopped.records, ...resumed.records].sort((a, b) => Number(a.seed) - Number(b.seed));
      const through = (await pool.run(edited, seeds, null).done).records;

      // A row is reopened by what names it: its variant and its seed give the match, whose log has the row's hash.
      const row = base[4];
      if (engine.failed(row)) throw new Error(row.error);
      const reopened = await session.play(run, row.seed);
      return {
        was, setup, names: [edited.hash !== run.hash, base.every((record) => record.variant === run.hash), through.every((record) => record.variant === edited.hash)],
        seeds: [base.map((record) => record.seed), through.map((record) => record.seed)],
        failed: [...base, ...through].filter((record) => engine.failed(record)).length,
        moved: base.filter((record, index) => !engine.failed(record) && !engine.failed(through[index]) && record.logHash !== (through[index] as typeof record).logHash).length,
        stopped: [stopped.cancelled, stopped.records.length, left.length, resumed.cancelled, resumed.records.map((record) => record.seed).join() === left.join()],
        joined: JSON.stringify(joined) === JSON.stringify(through),
        first: engine.failed(base[0]) ? base[0].error : base[0].logHash,
        row: [row.seed, row.logHash === reopened.record.logHash, engine.hashLog(reopened.log) === row.logHash, reopened.variant === row.variant, await session.replay(run, reopened)],
      };
    });
    // The stat block the worg reads its Armor Class from, and nothing else of the state the fight starts in.
    expect(got.setup).toEqual([`entities.worg-stats.fields.ac: ${JSON.stringify(got.was)} -> 30`]);
    expect(got.names).toEqual([true, true, true]);
    const seeds = ['1', '2', '3', '4', '5', '6', '7', '8'];
    expect(got.seeds).toEqual([seeds, seeds]);
    expect(got.failed).toBe(0);
    expect(got.moved).toBeGreaterThan(0);
    const [cancelled, kept, left, resumedCancelled, onlyLeft] = got.stopped as [boolean, number, number, boolean, boolean];
    expect([cancelled, resumedCancelled, onlyLeft]).toEqual([true, false, true]);
    expect(kept).toBeGreaterThanOrEqual(3);
    expect(left).toBeGreaterThan(0);
    expect(kept + left).toBe(8);
    expect(got.joined).toBe(true);
    expect(got.first).toBe('4082cf84');
    expect(got.row).toEqual(['5', true, true, true, { ok: true }]);
    expect(errors).toEqual([]);
    await page.close();
  });

  test('plays a party of characters built under core\'s rules to the checkout\'s own record, replays it, and refuses a forgery with core\'s paths', async () => {
    const { page, errors } = await played();
    const got = await page.evaluate(async () => {
      const { engine, session, pool } = playtest;
      type Input = import('../../src/engine/index.ts').RunInput;
      const input = await (await fetch(new URL('data/party.json', document.baseURI))).json() as Input;
      const run = await engine.makeRun(input);
      const { initial } = await session.prepare(run);
      const evidence = await session.play(run, 1);
      const [batched] = (await pool.run(run, ['1'], null).done).records;
      if (engine.failed(batched)) throw new Error(batched.error);
      const { variant, metrics, cells, ...record } = batched;
      const { hero, ally } = input.entrants!;
      const swapped = await engine.makeRun({ ...input, entrants: { ally, hero } });
      // The Fighter's export with ten more Hit Points than its build proves, and with a spell no step of it learned.
      const forge = (change: (doc: any) => void): Input => {
        const forged = structuredClone(input);
        change(forged.entrants!.hero);
        return forged;
      };
      const issues = (asked: Promise<unknown>) => asked.then(() => ['it played'], (error: Error) => (error instanceof engine.InputErrors ? error.issues.map((issue) => `${issue.code} ${issue.path}`) : [error.message]));
      const refused: Record<string, string[][]> = {};
      for (const [what, bad] of [
        ['field', forge((doc) => { doc.entities[0].fields.hpBase += 10; })],
        ['link', forge((doc) => { doc.links.push({ rel: 'learned', from: 'hero', to: 'fire-bolt' }); })],
        ['missing', { ...input, entrants: { hero } }],
      ] as [string, Input][]) {
        const forged = await engine.makeRun(bad);
        refused[what] = [[String(forged.hash !== run.hash)], await issues(session.prepare(forged)), await issues(session.play(forged, 1)), await issues(pool.run(forged, ['1'], null).done)];
      }
      const [again] = (await pool.run(run, ['1'], null).done).records;
      return {
        slots: Object.values(initial.entities).filter((entity) => ['hero', 'ally'].includes((entity as { fields: { seat?: string } }).fields.seat ?? '')).length,
        wields: (initial.links.wields ?? []).length,
        batch: JSON.stringify(batched), session: JSON.stringify(evidence.record) === JSON.stringify(record),
        names: [variant === run.hash, evidence.variant === run.hash, swapped.hash === run.hash, swapped.rules === run.rules],
        hashed: engine.hashLog(evidence.log) === evidence.record.logHash, decisions: engine.decisionsOf(evidence.log).length,
        replay: await session.replay(run, evidence), refused,
        after: [JSON.stringify(again) === JSON.stringify(batched), await session.replay(run, evidence)],
      };
    });
    expect(got.slots).toBe(2);
    expect(got.wields).toBeGreaterThanOrEqual(5);
    // The same bytes from the installed package's batch worker as from the checkout's engine in this process.
    expect(got.batch).toBe(partyRecord);
    expect(got.session).toBe(true);
    expect(got.names).toEqual([true, true, true, true]);
    expect(got.hashed).toBe(true);
    expect(got.decisions).toBeGreaterThan(0);
    expect(got.replay).toEqual({ ok: true });
    const each = (path: string) => [['true'], [path], [path], [path]];
    expect(got.refused).toEqual({
      field: each('invalid scenario.slots.hero.entities.0.fields.hpBase'),
      link: each('invalid scenario.slots.hero.links.4'),
      missing: each('invalid scenario.slots.ally'),
    });
    expect(got.after).toEqual([true, { ok: true }]);
    expect(errors).toEqual([]);
    await page.close();
  });
});

describe('the board in a second host, built for /library/maps/', () => {
  interface Sample { x: number; y: number; cell: Cell | null; entity: string | null }
  const STEP = 14;
  const shots = `${root}tests/browser/shots/`;

  async function openMaps(): Promise<{ page: Page; requests: string[]; errors: string[] }> {
    const page = await browser.newPage({ viewport: { width: 1300, height: 640 }, deviceScaleFactor: 1 });
    const requests: string[] = [];
    const errors: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}${MAPS}`);
    return { page, requests, errors };
  }

  /** A page with the editor opened: the board's module is loaded, and nothing is mounted. */
  async function opened(): Promise<{ page: Page; requests: string[]; errors: string[] }> {
    const made = await openMaps();
    await made.page.click('#open');
    await made.page.waitForFunction(() => 'maps' in window);
    return made;
  }

  const boxOf = async (page: Page, id: string) => (await page.locator(`#${id} canvas`).boundingBox())!;
  const middle = async (page: Page, id: string) => {
    const box = await boxOf(page, id);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  /**
   * What the board says lies under each point of a grid over its canvas. A tool
   * of the page takes every press, as a brush would, so nothing pans and nothing
   * is picked: the test knows where a cell is drawn only from what the board
   * tells its host.
   */
  async function sweep(page: Page, id: string): Promise<Sample[]> {
    const box = await boxOf(page, id);
    await page.evaluate((name) => {
      maps.hosts[name].claim = true;
      maps.hosts[name].pointers.length = 0;
    }, id);
    const points: { x: number; y: number }[] = [];
    for (let y = box.y + 5; y < box.y + box.height; y += STEP) {
      for (let x = box.x + 5; x < box.x + box.width; x += STEP) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.up();
        points.push({ x, y });
      }
    }
    const downs = await page.evaluate((name) => {
      const host = maps.hosts[name];
      host.claim = false;
      const found = host.pointers.filter((event) => event.type === 'down').map(({ cell, entity }) => ({ cell, entity }));
      host.pointers.length = 0;
      return found;
    }, id);
    expect(downs).toHaveLength(points.length);
    return points.map((point, index) => ({ ...point, ...downs[index] }));
  }

  /** The sampled point nearest the middle of those over a cell. */
  function over(samples: Sample[], cell: Cell): Sample {
    const on = samples.filter((sample) => sample.cell && sample.cell.x === cell.x && sample.cell.y === cell.y && sample.cell.z === cell.z);
    expect(on.length, `no point of the canvas is over ${JSON.stringify(cell)}`).toBeGreaterThan(0);
    const [x, y] = [on.reduce((sum, sample) => sum + sample.x, 0) / on.length, on.reduce((sum, sample) => sum + sample.y, 0) / on.length];
    return on.reduce((best, sample) => (Math.hypot(sample.x - x, sample.y - y) < Math.hypot(best.x - x, best.y - y) ? sample : best));
  }

  /** Clicks a point with no tool in hand, and gives what the board picked: exactly one pick for a click. */
  async function click(page: Page, id: string, at: { x: number; y: number }): Promise<{ cell: Cell | null; entity: string | null }> {
    const before = await page.evaluate((name) => maps.hosts[name].picks.length, id);
    await page.mouse.click(at.x, at.y);
    const picks = await page.evaluate((name) => maps.hosts[name].picks, id);
    expect(picks).toHaveLength(before + 1);
    return picks.at(-1)!;
  }

  test('loads no board and no Three.js until the editor is opened, and then only from under its base', async () => {
    const { page, requests, errors } = await openMaps();
    await page.waitForLoadState('networkidle');
    const first = requests.filter((url) => url.endsWith('.js'));
    expect(first).toHaveLength(1);
    const fileOf = (url: string) => readFileSync(join(consumer, 'dist-board', url.slice(`${origin}${MAPS}`.length)), 'utf8');
    expect(fileOf(first[0])).not.toContain('WebGLRenderer');
    expect(await page.evaluate(() => 'maps' in window)).toBe(false);

    await page.click('#open');
    await page.waitForFunction(() => 'maps' in window);
    const scripts = requests.filter((url) => url.endsWith('.js'));
    expect(scripts.filter((url) => fileOf(url).includes('WebGLRenderer')).length).toBeGreaterThan(0);
    expect(requests.filter((url) => !url.startsWith(`${origin}${MAPS}`))).toEqual([]);
    // No match is behind it: no worker and no data.
    expect(requests.filter((url) => /worker|\/data\//.test(url))).toEqual([]);
    expect(await page.evaluate(() => Object.keys(maps.api).sort())).toEqual(['BoardUnavailable', 'mountBoard', 'refusedCell']);
    expect(errors).toEqual([]);
    await page.close();
  });

  describe('on a ravine with a bridge', () => {
    // The fixture's map: banks three levels high, and a bridge on row 2 that is open on levels 0 and 1, solid on 2 and air above.
    const COLUMN = { x: 3, y: 2 };
    let page: Page;
    let errors: string[];
    /** What lies under the canvas, by tilt and level, with the whole map in view. */
    const swept = new Map<string, Sample[]>();
    const under = async (tilted: boolean, level: number | null): Promise<Sample[]> => {
      await page.evaluate(([tilt, cut]) => {
        const { handle } = maps.hosts.left;
        handle.setTilt(tilt as boolean);
        handle.setLevel(cut as number | null);
        handle.fit();
      }, [tilted, level]);
      const key = `${tilted}|${level}`;
      if (!swept.has(key)) swept.set(key, await sweep(page, 'left'));
      return swept.get(key)!;
    };

    beforeAll(async () => {
      ({ page, errors } = await opened());
      await page.evaluate(() => maps.mount('left').handle.show(maps.scenes.bridge));
    });
    afterAll(() => page?.close());

    test('picks the same bridge column on level 3 from above and on level 0 through a cut, upright and tilted', async () => {
      mkdirSync(shots, { recursive: true });
      for (const tilted of [false, true]) {
        const above = over(await under(tilted, null), { ...COLUMN, z: 3 });
        expect(await click(page, 'left', above), `tilted ${tilted}, all levels`).toEqual({ cell: { ...COLUMN, z: 3 }, entity: null });
        // The scout stands on the deck beside it, and is picked with its cell.
        // Tilted, a line of sight that passes under the deck meets its column too, so the piece is looked for where the board says it is.
        const scout = (await under(tilted, null)).filter((sample) => sample.entity === 'scout');
        expect(await click(page, 'left', over(scout, { x: 4, y: 2, z: 3 })), `tilted ${tilted}`).toEqual({ cell: { x: 4, y: 2, z: 3 }, entity: 'scout' });
        await page.screenshot({ path: `${shots}board-host-${tilted ? 'tilted' : 'upright'}.png` });

        const below = over(await under(tilted, 0), { ...COLUMN, z: 0 });
        expect(await click(page, 'left', below), `tilted ${tilted}, cut at 0`).toEqual({ cell: { ...COLUMN, z: 0 }, entity: null });
        // What is above the cut is left out: under the scout there is the floor of the ravine and no piece.
        expect(await click(page, 'left', over(await under(tilted, 0), { x: 4, y: 2, z: 0 }))).toEqual({ cell: { x: 4, y: 2, z: 0 }, entity: null });
        await page.screenshot({ path: `${shots}board-host-${tilted ? 'tilted' : 'upright'}-cut.png` });
        // A cut leaves no cell of a higher level to pick.
        expect((await under(tilted, 0)).filter((sample) => (sample.cell?.z ?? 0) > 0)).toEqual([]);
      }
    });

    test('keeps the map\'s coordinates when the view is zoomed', async () => {
      await under(false, null);
      await page.evaluate(() => maps.hosts.left.handle.zoom(0.6));
      const zoomed = await sweep(page, 'left');
      expect(await click(page, 'left', over(zoomed, { ...COLUMN, z: 3 }))).toEqual({ cell: { ...COLUMN, z: 3 }, entity: null });
      // Closer, the same column covers more of the canvas.
      const count = (samples: Sample[]) => samples.filter((sample) => sample.cell?.x === COLUMN.x && sample.cell.y === COLUMN.y).length;
      expect(count(zoomed)).toBeGreaterThan(count(await under(false, null)));
    });

    test('refuses a cut the map has no level for, and keeps the one it had', async () => {
      await under(false, 0);
      const refused = await page.evaluate(() => {
        const { handle } = maps.hosts.left;
        return [5, -1, 1.5, Number.NaN].map((level) => {
          try {
            handle.setLevel(level);
            return 'cut';
          } catch (error) {
            return `${(error as Error).name}: ${(error as Error).message}`;
          }
        });
      });
      expect(refused).toEqual([
        'RangeError: There is no level 5: the map\'s levels run from 0 to 4.',
        'RangeError: There is no level -1: the map\'s levels run from 0 to 4.',
        'RangeError: A level is a whole number or null: 1.5 is neither.',
        'RangeError: A level is a whole number or null: NaN is neither.',
      ]);
      const still = swept.get('false|0')!;
      expect(await click(page, 'left', over(still, { ...COLUMN, z: 0 }))).toEqual({ cell: { ...COLUMN, z: 0 }, entity: null });
    });

    test('picks a Large token from each of its four cells, upright and tilted, and rings it when selected', async () => {
      for (const tilted of [false, true]) {
        for (const cell of [{ x: 0, y: 0, z: 3 }, { x: 1, y: 0, z: 3 }, { x: 0, y: 1, z: 3 }, { x: 1, y: 1, z: 3 }]) {
          expect(await click(page, 'left', over(await under(tilted, null), cell)), `tilted ${tilted}`).toEqual({ cell, entity: 'ogre' });
        }
        // The cell beside it is no part of it.
        expect(await click(page, 'left', over(await under(tilted, null), { x: 0, y: 2, z: 3 }))).toEqual({ cell: { x: 0, y: 2, z: 3 }, entity: null });
      }
      await under(false, null);
      const plain = await page.evaluate(() => maps.inked('left', null));
      const ringed = await page.evaluate(() => maps.inked('left', { entity: 'ogre', cell: { x: 3, y: 2, z: 3 } }));
      await page.screenshot({ path: `${shots}board-host-selected.png` });
      expect(ringed).toBeGreaterThan(plain);
      await page.evaluate(() => maps.hosts.left.handle.setSelection(null));
    });

    test('refuses a solid corner and a corner off the map against the whole map, with a reason, and leaves what is legal in 3D to core', async () => {
      // The board is cut at 0, and the check is still of the map as the host holds it.
      await under(false, 0);
      const got = await page.evaluate(() => {
        const { map } = maps.scenes.bridge;
        const ask = (x: number, y: number, z: number, size?: number) => maps.api.refusedCell({ x, y, z }, map, size);
        return {
          stands: ask(0, 0, 3, 2), rock: ask(2, 0, 0, 2), deck: ask(2, 1, 2, 2), one: ask(3, 2, 2), overhang: ask(6, 3, 3, 2), bottom: ask(0, 4, 3, 2),
          off: ask(7, 0, 3), high: ask(0, 0, 5, 2), midair: ask(2, 3, 3, 2), under: ask(2, 2, 0, 2),
        };
      });
      expect(got).toEqual({
        stands: null,
        // One corner of four is the rock in the ravine.
        rock: 'The space, 2 by 2 from (2, 0, 0), is partly solid.',
        // The deck is on level 2, which the cut hides.
        deck: 'The space, 2 by 2 from (2, 1, 2), is partly solid.',
        one: 'The cell (3, 2, 2) is solid.',
        overhang: 'The space, 2 by 2 from (6, 3, 3), leaves the map.',
        bottom: 'The space, 2 by 2 from (0, 4, 3), leaves the map.',
        off: 'The map has no cell (7, 0, 3): its x runs from 0 to 6.',
        high: 'The map has no cell (0, 0, 5): its level runs from 0 to 4.',
        // Clear cells are all this answers. Whether a Large creature may hang in the air over the ravine, or fits under the deck, is core's to say.
        midair: null,
        under: null,
      });
      expect(errors).toEqual([]);
    });
  });

  test('gives no cell for a click off the grid, draws an empty scene, and lets a tool that takes a gesture own it', async () => {
    const { page, errors } = await opened();
    await page.evaluate(() => void maps.mount('right'));
    const centre = await middle(page, 'right');
    const box = await boxOf(page, 'right');
    const corner = { x: box.x + 4, y: box.y + 4 };

    // Before any scene there is nothing to pick, and nothing drawn.
    expect(await click(page, 'right', centre)).toEqual({ cell: null, entity: null });
    expect(await page.evaluate(() => maps.inked('right'))).toBe(1);

    // A map with no piece on it.
    await page.evaluate(() => maps.hosts.right.handle.show(maps.scenes.empty));
    expect(await page.evaluate(() => maps.inked('right'))).toBeGreaterThan(3);
    const first = await click(page, 'right', centre);
    expect(first).toEqual({ cell: { x: 3, y: 2, z: 3 }, entity: null });
    expect(await click(page, 'right', corner)).toEqual({ cell: null, entity: null });

    const drag = async () => {
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down();
      await page.mouse.move(centre.x + 90, centre.y + 30, { steps: 5 });
      await page.mouse.up();
      return page.evaluate(() => {
        const host = maps.hosts.right;
        const told = host.pointers.map(({ type, cell, entity, point, shift, alt }) => ({ type, on: cell !== null, entity, numbers: Number.isFinite(point.x) && Number.isFinite(point.y), shift, alt }));
        host.pointers.length = 0;
        return { told, picks: host.picks.length };
      });
    };
    const picks = await page.evaluate(() => {
      maps.hosts.right.pointers.length = 0;
      return maps.hosts.right.picks.length;
    });

    // The page's tool takes the press: it is told the whole gesture, in the map's coordinates, and the board neither pans nor picks.
    await page.evaluate(() => { maps.hosts.right.claim = true; });
    const taken = await drag();
    expect(taken.told[0]).toEqual({ type: 'down', on: true, entity: null, numbers: true, shift: false, alt: false });
    expect(taken.told.at(-1)!.type).toBe('up');
    expect(taken.told.slice(1, -1).length).toBeGreaterThan(0);
    expect(taken.told.slice(1, -1).every((event) => event.type === 'move' && event.numbers)).toBe(true);
    expect(taken.picks).toBe(picks);
    await page.evaluate(() => { maps.hosts.right.claim = false; });
    expect(await click(page, 'right', centre)).toEqual(first);
    await page.evaluate(() => { maps.hosts.right.pointers.length = 0; });

    // The tool leaves it: the page hears the press and no more, the board pans, and a drag is no click.
    const left = await drag();
    expect(left.told.map((event) => event.type)).toEqual(['down']);
    expect(left.picks).toBe(picks + 1);
    expect(await click(page, 'right', centre)).not.toEqual(first);
    await page.evaluate(() => maps.hosts.right.handle.fit());
    expect(await click(page, 'right', centre)).toEqual(first);
    expect(errors).toEqual([]);
    await page.close();
  });

  test('ends a gesture that the browser cancels or that loses its capture: a tool that took it is told its release and no more, and a pan stops', async () => {
    // A page with touch: a long press, a system swipe and a second finger all cancel one.
    const context = await browser.newContext({ viewport: { width: 1300, height: 640 }, deviceScaleFactor: 1, hasTouch: true });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}${MAPS}`);
    await page.click('#open');
    await page.waitForFunction(() => 'maps' in window);
    await page.evaluate(() => maps.mount('right').handle.show(maps.scenes.field));
    // The middle of the field is where four cells meet: a little down and right of it is cell (2, 2).
    const at = await middle(page, 'right').then(({ x, y }) => ({ x: x + 12, y: y + 12 }));
    const first = await click(page, 'right', at);
    expect(first).toEqual({ cell: { x: 2, y: 2 }, entity: null });
    const devtools = await context.newCDPSession(page);
    const heard = () => page.evaluate(() => {
      const host = maps.hosts.right;
      return { told: host.pointers.map((event) => event.type), picks: host.picks.length };
    });
    /** Takes the mouse across the board, as far as a drag that pans a cell and more, and leaves it there. */
    const hover = async () => {
      await page.mouse.move(at.x + 10, at.y + 5);
      await page.mouse.move(at.x + 110, at.y + 40, { steps: 6 });
    };
    const ways: Record<string, { cancel(): Promise<unknown>; after(): Promise<unknown>; told: string[] }> = {
      // The browser takes the touch back: the canvas hears `pointercancel`, then `lostpointercapture`.
      // The mouse then moves with no button down.
      'a cancelled touch': {
        cancel: async () => {
          await page.mouse.move(at.x - 60, at.y - 30);
          await devtools.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
          await devtools.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        },
        after: async () => undefined,
        told: ['down', 'up'],
      },
      // The capture goes with the button still down, after one move that the canvas had captured: it hears
      // `lostpointercapture` alone, before the next move.
      'a lost capture': {
        cancel: async () => {
          await page.mouse.move(at.x, at.y);
          await page.mouse.down();
          await page.mouse.move(at.x + 1, at.y + 1);
          await page.evaluate(() => {
            const { canvas } = maps.hosts.right;
            for (const id of [1, 2, 3, 4]) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
          });
        },
        after: () => page.mouse.up(),
        told: ['down', 'move', 'up'],
      },
    };
    for (const [way, { cancel, after, told: whole }] of Object.entries(ways)) {
      for (const claim of [true, false]) {
        const name = `${way}, ${claim ? 'taken by a tool' : 'left to the board'}`;
        const before = await page.evaluate((on) => {
          const host = maps.hosts.right;
          host.claim = on;
          host.pointers.length = 0;
          return host.picks.length;
        }, claim);
        await cancel();
        await hover();
        await after();
        // A tool is told the gesture is over, as a release, and nothing of the pointer that moves after it.
        const { told, picks } = await heard();
        expect(told, name).toEqual(claim ? whole : ['down']);
        // Nothing was picked, and the board did not pan under the mouse: the same point is the same cell.
        expect(picks, name).toBe(before);
        await page.evaluate(() => { maps.hosts.right.claim = false; });
        expect(await click(page, 'right', at), name).toEqual(first);
      }
    }
    expect(errors).toEqual([]);
    await context.close();
  });

  test('INV-1: fitting, zooming, tilting, cutting at a level, selecting and changing the look keep the record\'s bytes, the variant hash and the cursor, and the scene as it was given', async () => {
    const { page, errors } = await opened();
    const got = await page.evaluate(async () => {
      const { engine, run, session, evidence } = await maps.match('worg-vs-scout');
      const cache = new engine.StateCache(evidence.log);
      let cursor = engine.decisionsOf(evidence.log)[7];
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // The raw bytes of core's record, the names of what played, and where the replay stands with the state there.
      const read = () => ({
        record: JSON.stringify(evidence.record), log: engine.hashLog(evidence.log), variant: [run.hash, evidence.variant, evidence.record.logHash].join(' '),
        cursor, state: JSON.stringify(cache.at(cursor)), scene: JSON.stringify(maps.scenes.bridge),
      });
      const before = read();
      const { handle } = maps.mount('left');
      handle.show(maps.scenes.bridge);
      await frame();
      const changes: Record<string, () => void> = {
        fit: () => handle.fit(),
        zoom: () => handle.zoom(0.5),
        tilt: () => handle.setTilt(true),
        level: () => handle.setLevel(1),
        selection: () => handle.setSelection({ entity: 'ogre', cell: { x: 3, y: 2, z: 0 } }),
        look: () => handle.setLook({ background: '#101418', ink: '#f4f1e9', accent: '#ffd23f' }),
        again: () => handle.show(maps.scenes.empty),
      };
      const after: Record<string, ReturnType<typeof read>> = {};
      const inked: number[] = [];
      for (const [name, change] of Object.entries(changes)) {
        change();
        await frame();
        after[name] = read();
        inked.push(await maps.inked('left', name === 'selection' ? { entity: 'ogre', cell: { x: 3, y: 2, z: 0 } } : null));
      }
      // The cursor is the host's to move, and the board follows nothing.
      cursor += 1;
      const moved = read().state !== before.state;
      handle.dispose();
      return { before, after, inked, moved, replay: await session.replay(run, evidence), frozen: Object.isFrozen(maps.scenes.bridge.map.blocksMove[0]) && Object.isFrozen(maps.scenes.bridge.tokens[0].at) };
    });
    expect(got.before.record).toBe(coreLine('worg-vs-scout', '1'));
    expect(got.before.variant).toMatch(/^([0-9a-f]{16}) \1 4082cf84$/);
    expect(Object.keys(got.after)).toEqual(['fit', 'zoom', 'tilt', 'level', 'selection', 'look', 'again']);
    for (const [name, read] of Object.entries(got.after)) expect(read, name).toEqual(got.before);
    // Each change was drawn: the board showed the map throughout.
    expect(got.inked.every((colors) => colors > 3)).toBe(true);
    expect(got).toMatchObject({ moved: true, replay: { ok: true }, frozen: true });
    expect(errors).toEqual([]);
    await page.close();
  });

  test('throws BoardUnavailable when WebGL fails, leaving nothing on the element, and mounts once it is back', async () => {
    const { page, errors } = await opened();
    const failed = await page.evaluate(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => null) as typeof real;
      const element = document.getElementById('left')!;
      const note = element.appendChild(document.createElement('p'));
      try {
        maps.mount('left');
        return null;
      } catch (error) {
        return { own: error instanceof maps.api.BoardUnavailable, plain: error instanceof Error, name: (error as Error).name, message: (error as Error).message, cause: (error as Error).cause instanceof Error, left: [...element.children].map((child) => child.tagName), kept: note.isConnected };
      } finally {
        HTMLCanvasElement.prototype.getContext = real;
        note.remove();
      }
    });
    expect(failed).toMatchObject({ own: true, plain: true, name: 'BoardUnavailable', cause: true, left: ['P'], kept: true });
    expect(failed!.message).toMatch(/^The board can’t be drawn here: .*WebGL/);
    await page.evaluate(() => maps.mount('left').handle.show(maps.scenes.field));
    expect(await click(page, 'left', await middle(page, 'left'))).toMatchObject({ entity: null });
    expect(await page.evaluate(() => maps.inked('left'))).toBeGreaterThan(3);
    expect(errors).toEqual([]);
    await page.close();
  });

  test('refuses a scene and a look that are not what it draws, each with the reason, and goes on showing the scene it had', async () => {
    const { page, errors } = await opened();
    const refused = await page.evaluate(() => {
      const { handle } = maps.mount('left');
      handle.show(maps.scenes.bridge);
      const { map } = maps.scenes.bridge;
      const at = { x: 3, y: 3, z: 3 };
      const tried = (act: () => void): string => {
        try {
          act();
          return 'taken';
        } catch (error) {
          return `${(error as Error).name}: ${(error as Error).message}`;
        }
      };
      const scene = (...tokens: unknown[]) => tried(() => handle.show({ map, tokens } as Scene));
      return [
        scene({ id: 'twin', at }, { id: 'twin', at: { x: 4, y: 3, z: 3 } }),
        scene({ id: 'none', at, size: 0 }),
        scene({ id: 'half', at, size: 1.5 }),
        scene({ id: 'adrift', at: { x: 2.5, y: 3, z: 3 } }),
        scene({ id: 7, at }),
        scene({ id: 'named', at, label: 7 }),
        tried(() => handle.show({ map } as Scene)),
        tried(() => handle.show({ map: { ...map, defaults: undefined }, tokens: [] } as unknown as Scene)),
        tried(() => handle.show({ map: { ...map, cells: undefined }, tokens: [] } as unknown as Scene)),
        tried(() => handle.show({ map: { ...map, blocksMove: {} }, tokens: [] } as unknown as Scene)),
        tried(() => handle.show({ map: { ...map, width: 0 }, tokens: [] })),
        tried(() => handle.setLook({ ink: 'black' })),
        tried(() => handle.setLook({ background: '#fff' })),
        tried(() => handle.setLook({ accent: 7 as unknown as string })),
        tried(() => handle.setLook({ ink: '#1A2b3C', accent: undefined })),
      ];
    });
    expect(refused).toEqual([
      'TypeError: Two tokens have the id "twin".',
      'RangeError: The size of "none" is 0: it is a whole number of cells, one or more.',
      'RangeError: The size of "half" is 1.5: it is a whole number of cells, one or more.',
      'TypeError: "adrift" needs a cell to stand at.',
      'TypeError: A token needs an id that is text: 7 is not.',
      'TypeError: The label of "named" is text: 7 is not.',
      'TypeError: A scene needs a list of tokens, which may be empty.',
      'TypeError: A scene needs a map as core resolves one: this one has no defaults.',
      'TypeError: A scene needs a map as core resolves one: this one has no cells.',
      'TypeError: A scene needs a map as core resolves one: this one has no blocksMove.',
      'TypeError: A scene needs a map with a width and a height.',
      'TypeError: A look\'s ink is a color written as #rrggbb: black is not.',
      'TypeError: A look\'s background is a color written as #rrggbb: #fff is not.',
      'TypeError: A look\'s accent is a color written as #rrggbb: 7 is not.',
      'taken',
    ]);
    // The scene before every refusal is the one on the board: the scout is picked where it stood.
    await page.evaluate(() => maps.hosts.left.handle.fit());
    expect(await click(page, 'left', over(await sweep(page, 'left'), { x: 4, y: 2, z: 3 }))).toEqual({ cell: { x: 4, y: 2, z: 3 }, entity: 'scout' });
    expect(errors).toEqual([]);
    await page.close();
  });

  test('shows whole a scene whose map has the level, after one whose map lacked it dropped the cut', async () => {
    const { page, errors } = await opened();
    const levels = async () => [...new Set((await sweep(page, 'left')).map((sample) => sample.cell?.z ?? 0))].sort();
    await page.evaluate(() => {
      const { handle } = maps.mount('left');
      handle.show(maps.scenes.bridge);
      handle.setLevel(0);
      handle.fit();
    });
    expect(await levels()).toEqual([0]);
    await page.evaluate(() => {
      const { handle } = maps.hosts.left;
      handle.show(maps.scenes.field);
      handle.show(maps.scenes.bridge);
      handle.fit();
    });
    expect((await levels()).at(-1)).toBe(3);
    expect(errors).toEqual([]);
    await page.close();
  });

  test('mounts two boards that answer apart, disposes of one twice, and hears nothing from a canvas that is disposed of or detached', async () => {
    const { page, errors } = await opened();
    await page.evaluate(() => {
      maps.mount('left').handle.show(maps.scenes.bridge);
      maps.mount('right').handle.show(maps.scenes.field);
    });
    const left = await middle(page, 'left');
    // The middle of the field is where four cells meet: a little down and right of it is cell (2, 2).
    const right = await middle(page, 'right').then(({ x, y }) => ({ x: x + 12, y: y + 12 }));
    const counts = () => page.evaluate(() => Object.fromEntries(Object.entries(maps.hosts).map(([id, host]) => [id, [host.picks.length, host.pointers.length]])));

    // Each tells its own host, of its own map.
    expect(await click(page, 'right', right)).toEqual({ cell: { x: 2, y: 2 }, entity: null });
    expect(await counts()).toEqual({ left: [0, 0], right: [1, 1] });
    expect(await click(page, 'left', left)).toEqual({ cell: { x: 3, y: 2, z: 3 }, entity: null });
    expect(await counts()).toEqual({ left: [1, 1], right: [1, 1] });
    // A level and a tilt are one board's: the flat map beside it refuses a cut and stays as it was.
    expect(await page.evaluate(() => {
      maps.hosts.left.handle.setLevel(0);
      maps.hosts.left.handle.setTilt(true);
      try {
        maps.hosts.right.handle.setLevel(0);
        return 'cut';
      } catch (error) {
        return (error as Error).message;
      }
    })).toBe('There is no level 0: the map shown has no levels.');
    expect(await click(page, 'right', right)).toEqual({ cell: { x: 2, y: 2 }, entity: null });

    // Disposed of twice, and asked for everything after: nothing throws, nothing is left, and its context is given back.
    const gone = await page.evaluate(() => {
      const { handle, canvas } = maps.hosts.left;
      const gl = canvas.getContext('webgl2');
      handle.dispose();
      handle.dispose();
      handle.show(maps.scenes.field);
      // What a live board refuses, a disposed one does not look at.
      handle.show({ map: maps.scenes.field.map, tokens: [{ id: 'twin', at: { x: 0, y: 0 } }, { id: 'twin', at: { x: 1, y: 0 } }] });
      handle.setLevel(9);
      handle.setLook({ ink: 'black' });
      handle.setLook({ ink: '#000000' });
      handle.setSelection({ entity: 'ogre' });
      handle.fit();
      handle.zoom(2);
      handle.setTilt(false);
      handle.dispose();
      return { children: document.getElementById('left')!.children.length, connected: canvas.isConnected, lost: gl?.isContextLost() ?? null, others: maps.hosts.right.canvas.getContext('webgl2')?.isContextLost() ?? null };
    });
    expect(gone).toEqual({ children: 0, connected: false, lost: true, others: false });

    // Its canvas is told of a pointer, as a page that kept hold of it might: no listener is left to hear.
    const before = await counts();
    await page.evaluate(({ x, y }) => {
      const { canvas } = maps.hosts.left;
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointerleave']) canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, pointerId: 1, bubbles: true }));
      canvas.dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, deltaY: 120, cancelable: true }));
    }, left);
    await page.mouse.click(left.x, left.y);
    expect(await counts()).toEqual(before);

    // A canvas the host itself took out of the page, mid-press and with its board not disposed of, says nothing either.
    await page.evaluate(() => maps.mount('left').handle.show(maps.scenes.bridge));
    await page.mouse.move(left.x, left.y);
    await page.mouse.down();
    const detached = await page.evaluate(({ x, y }) => {
      const host = maps.hosts.left;
      const heard = [host.picks.length, host.pointers.length];
      host.canvas.remove();
      host.canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, button: 0, pointerId: 1 }));
      host.claim = true;
      host.canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId: 1 }));
      return { heard, now: [host.picks.length, host.pointers.length] };
    }, left);
    await page.mouse.up();
    expect(detached.heard).toEqual([0, 1]);
    expect(detached.now).toEqual(detached.heard);
    await page.evaluate(() => maps.hosts.left.handle.dispose());

    // The board beside them went on through all of it.
    expect(await click(page, 'right', right)).toEqual({ cell: { x: 2, y: 2 }, entity: null });
    expect(await click(page, 'right', { x: right.x - 47, y: right.y - 47 })).toEqual({ cell: { x: 1, y: 1 }, entity: 'pawn' });
    expect(errors).toEqual([]);
    await page.close();
  });

  test('remounts a board twenty times beside a live one, which keeps its context and its picture', async () => {
    const { page, errors } = await opened();
    await page.evaluate(() => maps.mount('right').handle.show(maps.scenes.field));
    const right = await middle(page, 'right').then(({ x, y }) => ({ x: x + 12, y: y + 12 }));
    const inked = await page.evaluate(() => maps.inked('right'));
    expect(inked).toBeGreaterThan(3);
    const lost = await page.evaluate(async () => {
      const contexts: (boolean | null)[] = [];
      for (let round = 0; round < 20; round++) {
        const host = maps.mount('left');
        host.handle.show(maps.scenes.bridge);
        host.handle.setTilt(round % 2 === 1);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const gl = host.canvas.getContext('webgl2');
        host.handle.dispose();
        contexts.push(gl?.isContextLost() ?? null);
      }
      return contexts;
    });
    expect(lost).toEqual(Array.from({ length: 20 }, () => true));
    expect(await page.evaluate(() => [document.querySelectorAll('#left canvas').length, document.querySelectorAll('canvas').length, maps.hosts.right.canvas.getContext('webgl2')?.isContextLost()])).toEqual([0, 1, false]);
    expect(await page.evaluate(() => maps.inked('right'))).toBe(inked);
    expect(await click(page, 'right', right)).toEqual({ cell: { x: 2, y: 2 }, entity: null });

    // And once more, to stay: both are live.
    await page.evaluate(() => maps.mount('left').handle.show(maps.scenes.bridge));
    expect(await click(page, 'left', await middle(page, 'left'))).toEqual({ cell: { x: 3, y: 2, z: 3 }, entity: null });
    expect(await page.evaluate(() => maps.inked('left'))).toBeGreaterThan(3);
    expect(await click(page, 'right', right)).toEqual({ cell: { x: 2, y: 2 }, entity: null });
    expect(errors).toEqual([]);
    await page.close();
  });
});

// What the release rehearsal records of the candidate (`docs/testing.md`): what was packed and
// installed, and what the second host cost to start in a browser of its own. The times and sizes
// are written down and never judged: a machine decides them, and the owner reads them.
describe('the rehearsal\'s report', () => {
  /** The process ids under one, with the memory each holds, where `ps` can say. */
  const processesUnder = (root: number): Promise<{ pid: number; rssKb: number }[]> => new Promise((resolve) => {
    execFile('ps', ['-eo', 'pid=,ppid=,rss='], (error, out) => {
      if (error) return resolve([]);
      const rows = out.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
      const found = new Map<number, number>();
      let grew = true;
      while (grew) {
        grew = false;
        for (const [pid, parent, rss] of rows) {
          if (!found.has(pid) && (parent === root || found.has(parent))) {
            found.set(pid, rss);
            grew = true;
          }
        }
      }
      resolve([...found].map(([pid, rssKb]) => ({ pid, rssKb })));
    });
  });

  test('is written beside the tarball, with the candidate, the pin, the lockfile and what the second host cost to start', async () => {
    const before = new Set((await processesUnder(process.pid)).map(({ pid }) => pid));
    const own = await chromium.launch();
    // The browser's own processes, by what this one did not have under it before.
    const mine = async () => (await processesUnder(process.pid)).filter(({ pid }) => !before.has(pid));
    let peakRssKb = 0;
    let sampling = false;
    const sampler = setInterval(async () => {
      if (sampling) return;
      sampling = true;
      peakRssKb = Math.max(peakRssKb, (await mine()).reduce((sum, { rssKb }) => sum + rssKb, 0));
      sampling = false;
    }, 100);

    /** One visit, from the address to a batch of two seeds: how long each step took, what was fetched for it, and the workers alive after it. */
    const visit = async (context: import('playwright').BrowserContext) => {
      const page = await context.newPage();
      const fetched: Promise<number>[] = [];
      page.on('response', (response) => fetched.push(response.body().then((body) => body.length, () => 0)));
      const steps: Record<string, { ms: number; bytes: number; requests: number; workers: number }> = {};
      let counted = 0;
      let bytes = 0;
      const step = async (name: string, act: () => Promise<unknown>) => {
        const began = performance.now();
        await act();
        const ms = Math.round(performance.now() - began);
        const sizes = await Promise.all(fetched.slice(counted));
        steps[name] = { ms, bytes: sizes.reduce((sum, size) => sum + size, 0), requests: sizes.length, workers: page.workers().length };
        counted += sizes.length;
        bytes += steps[name].bytes;
      };
      const status = (pattern: RegExp) => page.waitForFunction((source) => new RegExp(source).test(document.getElementById('status')!.textContent ?? ''), pattern.source);
      await step('page', () => page.goto(`${origin}${BASE}`, { waitUntil: 'load' }));
      await step('start', async () => { await page.click('#start'); await status(/^Ready/); });
      await step('sessionWorker', () => page.evaluate(() => playtest.session.prepare(playtest.runs['worg-vs-scout']).then(() => null)));
      await step('firstPlay', async () => { await page.click('#play'); await status(/^Played worg-vs-scout/); });
      await step('playAgain', () => page.evaluate(() => playtest.session.play(playtest.runs['worg-vs-scout'], 2).then(() => null)));
      await step('firstBatch', () => page.evaluate(() => playtest.pool.run(playtest.runs['worg-vs-scout'], ['1', '2'], null).done.then(() => null)));
      await step('batchAgain', () => page.evaluate(() => playtest.pool.run(playtest.runs['worg-vs-scout'], ['3', '4'], null).done.then(() => null)));
      const cdp = await context.newCDPSession(page);
      await cdp.send('Performance.enable');
      const { metrics } = await cdp.send('Performance.getMetrics') as { metrics: { name: string; value: number }[] };
      const pageHeapBytes = metrics.find(({ name }) => name === 'JSHeapUsedSize')?.value ?? null;
      await page.close();
      return { steps, bytes, requests: counted, pageHeapBytes };
    };

    const context = await own.newContext();
    const cold = await visit(context);
    const warm = await visit(context);
    clearInterval(sampler);
    const processes = (await mine()).length;
    const chromiumVersion = own.version();
    await own.close();

    // Nothing of the engine before the tester starts, one worker for the session, and one more for each of the pool's two.
    for (const { steps } of [cold, warm]) {
      expect([steps.page.workers, steps.start.workers, steps.firstPlay.workers, steps.firstBatch.workers, steps.batchAgain.workers]).toEqual([0, 0, 1, 3, 3]);
      expect(steps.page.bytes).toBeLessThan(steps.start.bytes);
      expect([steps.playAgain.requests, steps.batchAgain.requests]).toEqual([0, 0]);
    }

    const lockfile = readFileSync(`${consumer}/package-lock.json`);
    const lock = JSON.parse(lockfile.toString()) as { packages: Record<string, { version: string; resolved: string; integrity: string }> };
    const { resolved, ...installed } = lock.packages[`node_modules/${release.name}`];
    expect(installed.integrity).toBe(release.integrity);
    const { reach, sources, ...candidate } = release as Release & Record<string, unknown>;
    const report = {
      candidate,
      pin: JSON.parse(readFileSync(`${consumer}/src/pin.json`, 'utf8')) as unknown,
      fixtures: PINNED,
      lockfile: { sha256: createHash('sha256').update(lockfile).digest('hex'), installed, tools: Object.fromEntries(['typescript', 'vite'].map((name) => [name, lock.packages[`node_modules/${name}`].version])) },
      environment: {
        node: process.version, chromium: chromiumVersion, platform: `${platform()} ${arch()}`, cpus: cpus().length, cpu: cpus()[0]?.model ?? null,
        memoryMb: Math.round(totalmem() / 2 ** 20),
      },
      method: {
        visits: 'One headless Chromium launched for this alone, with an empty cache. `cold` is its first visit to the site built for /library/playtest/, and `warm` a second page in the same context. The server sends no cache headers and does not compress.',
        steps: 'page: the address until `load`. start: the click until the page says Ready (the data, its digests, the engine and both runs). sessionWorker: the first `prepare`, which makes the worker, loads core in it and compiles 5e. firstPlay and playAgain: seeds 1 and 2 of Worg vs Scout in that worker. firstBatch: seeds 1 and 2 on a pool of two, which makes both workers and compiles in each. batchAgain: seeds 3 and 4 on the same pool.',
        bytes: 'The length of every response body the page and its workers were given during the step, as served.',
        workers: 'The page\'s workers alive after the step.',
        memory: '`peakRssMb` is the most the browser\'s processes held together, as `ps` gives resident memory every 100 ms over both visits; pages shared between processes are counted in each, and it is null where `ps` can\'t say. `pageHeapBytes` is the page\'s own JavaScript heap at the end of a visit, without its workers. Node\'s is `process.resourceUsage().maxRSS` after seed 1 of both fixtures, and its time runs from the imports to the last record.',
      },
      node: { ms: nodeRun.cost.ms, peakRssMb: Math.round(nodeRun.cost.peakRssKb / 1024) },
      browser: { cold, warm, processes, peakRssMb: peakRssKb > 0 ? Math.round(peakRssKb / 1024) : null },
    };
    writeFileSync(`${root}dist/package/rehearsal.json`, `${JSON.stringify(report, null, 2)}\n`);
    expect(JSON.parse(readFileSync(`${root}dist/package/rehearsal.json`, 'utf8'))).toMatchObject({ candidate: { integrity: release.integrity, coreCommit: CORE_COMMIT }, fixtures: PINNED });
  });
});

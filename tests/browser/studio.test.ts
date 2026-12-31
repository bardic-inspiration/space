// The built site in headless Chromium: matches played in workers, the board
// drawn with WebGL, and the three modes driven as a designer would.
//   npm run build && npm run test:browser

import { beforeAll, describe, expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import type { Board } from '../../src/board/board.ts';
import { flightRules } from '../helpers.ts';
import { hashOf, openSite, shots } from './site.ts';

declare const studio: Studio;
declare const boards: Map<string, Board>;
declare const FolderFiles: new (handle: FileSystemDirectoryHandle) => import('../../src/project/files.ts').ProjectFiles;

const { page, errors, answer, confirm, select, settle, inked, cell } = await openSite();

describe('Board view', () => {
  test('opens the playable Citadel with just the board, then reveals the log or inspector without moving the cursor', async () => {
    const start = await page.evaluate(() => ({ variant: studio.state.variant, cursor: studio.state.cursor, issues: studio.state.issues }));
    expect(start.variant).toBe('citadel');
    expect(start.issues).toEqual([]);
    const pieces = await page.evaluate(() => {
      const match = studio.state.match!;
      const state = match.cache.at(studio.state.cursor);
      const { map } = match.compiled.scenario;
      const tokens = match.presentation.layout(state).find(({ instrument }) => instrument.form.id === 'token')!.items;
      return tokens.filter(({ point }) => point && !map!.blocksMove.some((cell) => cell.x === Math.floor(point.x) && cell.y === Math.floor(point.y))).length;
    });
    expect(pieces).toBe(5);
    await page.getByRole('button', { name: 'Present board' }).click();
    expect(await page.getByRole('slider').isVisible()).toBe(false);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.timeline');
    const board = page.locator('[data-board="main"] canvas');
    expect((await board.boundingBox())!.width).toBeGreaterThan(1400);
    expect(await page.locator('.log').isVisible()).toBe(false);
    expect(await page.locator('.inspector').isVisible()).toBe(false);
    await page.getByRole('button', { name: 'Log', exact: true }).click();
    await page.waitForSelector('.log-row');
    await page.keyboard.press('Escape');
    await settle();
    const fighter = await cell(5, 6);
    await page.mouse.click(fighter.x, fighter.y);
    await page.waitForSelector('.inspector');
    expect(await page.locator('.inspector').innerText()).toContain('Fighter');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => studio.state.cursor)).toBe(start.cursor);
    expect(await page.locator('.inspector').isVisible()).toBe(false);
  });
});

describe('Replay effects', () => {
  // Freeze only the fade so assertions never depend on the speed of software WebGL.
  beforeAll(async () => {
    const style = await page.addStyleTag({ content: '.replay-effects { animation-play-state: paused; }' });
    return () => style.evaluate((element) => (element as HTMLElement).remove());
  });

  test('stock playback draws a moving marker and a cell area from recorded signals, without a look', async () => {
    await page.evaluate(async (rules) => {
      const files = studio.state.project!.files;
      (files as unknown as { files: Map<string, string> }).files.set('rulesets/junkyard/ruleset.yaml', rules);
      await studio.open(files, { ruleset: 'junkyard', variant: '@yard' });
      studio.setLook('none');
      const flight = studio.watched!.log.find((e) => e.t === 'signal' && e.name === 'flight')!;
      studio.setCursor(flight.seq + 1);
    }, JSON.stringify(flightRules()));
    await settle();
    const motion = await page.locator('.replay-effects').evaluate((element) => {
      const svg = element as SVGSVGElement;
      svg.pauseAnimations();
      const marker = svg.querySelector('circle')!;
      const point = (time: number) => {
        svg.setCurrentTime(time);
        const { e, f } = marker.getCTM()!;
        return [e, f];
      };
      return [point(0), point(.3), point(1)];
    });
    expect(motion[0][0]).toBeLessThan(motion[1][0]);
    expect(motion[1][0]).toBeLessThan(motion[2][0]);
    expect(motion[1][1]).toBeLessThan(motion[0][1]);
    await page.keyboard.press('ArrowRight');
    await settle();
    expect(await page.locator('[data-effect="projectile"]').count()).toBe(0);
    expect(await page.locator('[data-effect="cells"] polygon').count()).toBe(2);
    await page.evaluate(() => studio.openExamples());
  });

  test('INV-1: a focused token follows the inspector on damage and rewind. Switching effects preserves inspection', async () => {
    await select('dnd-5e-2024', '@pack-ambush');
    const snapshot = () => page.evaluate(() => [studio.state.hash, studio.state.match!.record, studio.state.cursor]);
    await page.evaluate(() => studio.setCursor(292, false, false));
    await settle();
    const token = page.locator('[data-token="wolf-a"]');
    expect(await token.count()).toBe(1);
    expect(await page.locator('.readout').count()).toBe(0);
    await token.focus();
    expect(await token.innerText()).toContain('11 / 11');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await settle();
    expect(await token.innerText()).toContain('2 / 11');
    expect(await page.locator('.inspector').innerText()).toMatch(/hp\s+2\b/);
    expect(await page.locator('.replay-effects').textContent()).toContain('-9 HP');
    await page.evaluate(() => studio.set({ overlay: [{ fn: 'adjacent', args: [{ x: 1, y: 1 }], result: [] }] }));
    await page.getByLabel('Layers', { exact: true }).click();
    await page.getByLabel('Replay effects').uncheck();
    expect(await page.evaluate(() => studio.state.overlay?.length)).toBe(1);
    await page.keyboard.press('Escape');
    expect(await page.locator('.replay-effects').count()).toBe(0);
    expect(await page.locator('.inspector').isVisible()).toBe(true);
    await page.keyboard.press('ArrowLeft');
    await settle();
    expect(await token.innerText()).toContain('11 / 11');
    const before = await snapshot();
    await page.selectOption('[aria-label="Look"]', 'none');
    expect(await token.count()).toBe(0);
    expect(await snapshot()).toEqual(before);
    await page.getByLabel('Layers', { exact: true }).click();
    await page.getByLabel('Replay effects').check();
    await page.keyboard.press('Escape');
    await page.evaluate(() => studio.setCursor(288));
    await settle();
    expect(await page.locator('[data-effect="line"]').count()).toBe(1);
    await page.selectOption('[aria-label="Look"]', 'default');
    await page.evaluate(() => studio.setCursor(287));
    await settle();
    expect(await page.locator('.replay-effects').count()).toBe(0);
  });

  test('parent and fork replay a shared event once per board and clear on seek', async () => {
    await select('dnd-5e-2024', '@pack-ambush');
    await page.evaluate(async () => {
      studio.set({ replayEffects: true });
      await studio.runFork({}, 303);
    });
    const lines = page.locator('[data-effect="line"]');
    for (let pass = 0; pass < 2; pass++) {
      await page.evaluate(() => studio.setCursor(287));
      await settle();
      expect(await lines.count()).toBe(0);
      await page.evaluate(() => { studio.set({ speed: 64 }); studio.toggle(); });
      await page.waitForFunction(() => studio.state.cursor >= 303);
      await page.evaluate(() => { studio.pause(); studio.setCursor(288); });
      await settle();
      for (const board of ['main', 'partner']) {
        expect(await page.locator(`[data-board="${board}"] [data-effect="line"]`).count()).toBe(1);
      }
    }
    await page.evaluate(() => studio.openExamples());
  });
});

describe('M0', () => {
  test('the built site plays a match in a worker, and its record is core\'s', async () => {
    expect(await select('checkers', '@standard')).toBe(hashOf('checkers', 'standard', 1));
    const policy = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content'));
    expect(policy).toContain("'unsafe-eval'");
    expect(errors).toEqual([]);
  });
});

describe('M1: Run', () => {
  test('hold \'em: INV-1: the table has its places and no overlay, and a second look changes the picture and not the match', async () => {
    const hash = await select('holdem', '@four-handed');
    await page.evaluate(() => {
      const { log } = studio.state.match!;
      studio.setCursor(log.find((entry) => entry.t === 'global' && entry.field === 'board' && (entry.value as number[]).length === 3)!.seq + 1);
      studio.stepDecision(1);
    });
    await page.waitForFunction(() => studio.state.decision?.info);
    await expect.poll(() => page.locator('.decision').innerText()).toContain('The debug overlay is unavailable');
    expect(await page.locator('.tray').count()).toBe(0);
    const felt = await page.locator('[data-board="main"] canvas').screenshot();
    const variantHash = await page.evaluate(() => studio.state.hash);
    await page.selectOption('select[aria-label="Look"]', 'ledger');
    await settle();
    const ledger = await page.locator('[data-board="main"] canvas').screenshot();
    expect(felt.equals(ledger)).toBe(false);
    expect(await page.evaluate(() => [studio.state.hash, studio.state.match!.record.logHash])).toEqual([variantHash, hash]);
    await page.selectOption('select[aria-label="Look"]', 'default');
  });

  test('at a decision the inspector lists as many options as `of`, with the one the log chose', async () => {
    await select('dnd-5e-2024', '@pack-ambush');
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Shift+ArrowRight');
      await page.waitForFunction(() => studio.state.decision?.info && studio.state.decision.seq === studio.state.cursor);
      const of = await page.evaluate(() => (studio.state.match!.log[studio.state.cursor] as { of: number }).of);
      await expect.poll(() => page.locator('[data-testid="options"] .option').count()).toBe(of);
      expect(await page.locator('[data-testid="options"] .option.chosen').count()).toBe(1);
    }
  });

  test('the overlay draws the host calls of a move, and themes and tilt redraw the board', async () => {
    await select('pathfinder-2e-slice', 'citadel');
    // A turn that starts in a corner of the rock, which cuts off a diagonal.
    await page.evaluate(() => studio.setCursor(183));
    await page.waitForFunction(() => studio.state.decision?.info);
    await page.locator('.intent-head', { hasText: 'stride' }).click();
    const before = await page.locator('[data-board="main"] canvas').screenshot();
    await page.locator('.candidate.domain').first().click();
    await page.waitForFunction(() => studio.state.overlay !== null);
    await settle();
    expect(await page.evaluate(() => studio.state.overlay!.some((call) => call.fn === 'adjacent'))).toBe(true);
    expect((await page.locator('[data-board="main"] canvas').screenshot()).equals(before)).toBe(false);
    await page.screenshot({ path: `${shots}overlay.png` });
    await page.getByRole('button', { name: 'Dark' }).click();
    await page.getByRole('button', { name: 'Tilt' }).click();
    await settle();
    await page.screenshot({ path: `${shots}dark-tilt.png` });
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('button', { name: 'Tilt' }).click();
  });

  test('the ravine bridge\'s ground changes at its `ground` entries, and back when scrubbed before them', async () => {
    await select('dnd-5e-2024', '@ravine-bridge');
    const shotsAt = async (offset: number) => {
      await page.evaluate((by) => {
        const write = studio.state.match!.log.find((entry) => entry.t === 'ground')!;
        studio.setCursor(write.seq + by);
        studio.selectEntity(undefined, (write as { at: { x: number; y: number; z: number } }).at);
      }, offset);
      await settle();
      return page.locator('.inspector').innerText();
    };
    expect(await shotsAt(0)).toMatch(/terrain\s+open/);
    expect(await shotsAt(1)).toMatch(/terrain\s+difficult \(the map has open\)/);
    expect(await shotsAt(0)).toMatch(/terrain\s+open/);
  });

  test('the junkyard: scrubbing the whole timeline keeps up', async () => {
    await select('junkyard', '@yard');
    const measured = await page.evaluate(async () => {
      const total = studio.state.match!.log.length;
      const board = boards.get('main')!;
      const steps = 240;
      // What a cursor move costs in script: the fold, the layout, the panels, and the board's update, up to the draw call.
      let shown = 0;
      const show = board.show.bind(board);
      board.show = (...given) => { shown += 1; show(...given); };
      const scripted = performance.now();
      for (let i = 0; i <= steps; i++) {
        const before = shown;
        studio.setCursor(Math.round((i / steps) * total));
        for (let turn = 0; shown === before && turn < 100; turn++) await Promise.resolve();
      }
      const script = (performance.now() - scripted) / (steps + 1);
      // And with a frame drawn for each.
      const drawn = board.frames;
      const started = performance.now();
      for (let i = steps; i >= 0; i--) {
        studio.setCursor(Math.round((i / steps) * total));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const frame = (performance.now() - started) / (steps + 1);
      board.show = show;
      return { total, script, frame, frames: board.frames - drawn, moves: shown };
    });
    console.log(`junkyard scrub: ${measured.total} entries; ${measured.script.toFixed(1)} ms of script a cursor move; a frame every ${measured.frame.toFixed(1)} ms with software WebGL`);
    expect(measured.total).toBeGreaterThan(2000);
    expect(measured.frames).toBeGreaterThan(100);
    // 60 frames a second leaves 16.7 ms a frame. Script must fit well inside it; the frame itself is the GPU's, and headless has none.
    expect(measured.script).toBeLessThan(8);
  });
});

describe('M2: Analyze', () => {
  test('a folder opens as a project, a batch runs across the pool, and nothing outside studio/ is written', async () => {
    const result = await page.evaluate(async () => {
      // A checkout of core, in the browser's private file system: the same API a folder on disk is read through.
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(`core-${Date.now()}`, { create: true });
      const examples = (studio.state.project!.files as unknown as { files: Map<string, string> }).files;
      const base = [...examples].filter(([path]) => !path.startsWith('studio/'));
      for (const [path, text] of base) {
        const parts = path.split('/');
        let at = dir;
        for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part, { create: true });
        const writable = await (await at.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
        await writable.write(text);
        await writable.close();
      }
      const files = new FolderFiles(dir);
      await studio.open(files);
      const opened = { rulesets: studio.state.project!.rulesets(), saves: studio.state.project!.files.saves, studioBefore: (await files.list(['studio'])).length };
      await studio.select('dnd-5e-2024', '@worg-vs-scout');
      studio.set({ mode: 'analyze' });
      await studio.runBatch({ from: 1, to: 40 });
      await studio.state.project!.saved();
      const after = await files.list(['kit', 'rulesets', 'studio']);
      const unchanged = (await Promise.all(base.map(async ([path, text]) => (await files.read(path)) === text))).every(Boolean);
      const records = (await files.read(after.find((path) => path.endsWith('records.jsonl'))!))!.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { seed: string; logHash: string });
      return { opened, written: after.filter((path) => path.startsWith('studio/')).map((path) => path.replace(/\/run-[0-9a-f-]{36}\//, '/<run>/')), others: after.filter((path) => !path.startsWith('studio/')).length, baseCount: base.length, unchanged, records };
    });
    expect(result.opened).toEqual({ rulesets: ['battleship', 'checkers', 'chess', 'dnd-5e-2024', 'gin-rummy', 'holdem', 'international-draughts', 'junkyard', 'pathfinder-2e-slice', 'seven-card-stud', 'spades'], saves: true, studioBefore: 0 });
    expect(result.written.sort()).toEqual(['studio/batches/dnd-5e-2024/@worg-vs-scout/<run>/batch.yaml', 'studio/batches/dnd-5e-2024/@worg-vs-scout/<run>/records.jsonl', 'studio/project.yaml']);
    expect(result.others).toBe(result.baseCount);
    expect(result.unchanged).toBe(true);
    expect(result.records.map((record) => [record.seed, record.logHash])).toEqual(Array.from({ length: 40 }, (_, index) => [String(index + 1), hashOf('dnd-5e-2024', 'worg-vs-scout', index + 1)]));
    await page.evaluate(() => studio.openExamples());
    await page.waitForFunction(() => studio.state.match !== null && studio.state.project!.name === 'Examples');
  });

  test('100 matches of seven-card stud across the pool', async () => {
    await select('seven-card-stud', '@six-handed');
    const timed = await page.evaluate(async () => {
      studio.set({ mode: 'analyze' });
      const started = performance.now();
      const batch = await studio.runBatch({ from: 1, to: 100 });
      return { seconds: (performance.now() - started) / 1000, records: batch!.records.length, workers: studio.batchPool.workerCount, cores: navigator.hardwareConcurrency };
    });
    console.log(`100 matches of seven-card stud: ${timed.seconds.toFixed(1)} s on ${timed.workers} workers (${timed.cores} cores)`);
    expect(timed.records).toBe(100);
    // Core takes 0.2 s for one of these alone. The spec's bound is 10 seconds on 8 workers; scaled to the workers this machine gives.
    expect(timed.seconds).toBeLessThan((10 * 8) / timed.workers);
  });

  test('a batch cancelled halfway and resumed is the batch run through', async () => {
    await select('checkers', '@standard');
    const result = await page.evaluate(async () => {
      const running = studio.runBatch({ from: 1, to: 40 });
      await new Promise<void>((resolve) => {
        const stop = studio.subscribe(() => {
          if ((studio.state.progress?.done ?? 0) >= 12) { stop(); resolve(); }
        });
      });
      studio.cancelBatch();
      const cancelled = (await running)!;
      const partial = cancelled.records.length;
      const whole = (await studio.resumeBatch(cancelled.path))!;
      return { partial, same: whole.path === cancelled.path, runs: studio.state.batches.length, text: studio.state.project!.text(`${whole.path}/records.jsonl`)!, seeds: whole.records.map((record) => record.seed) };
    });
    expect(result.partial).toBeGreaterThanOrEqual(12);
    expect(result.partial).toBeLessThan(40);
    expect([result.same, result.runs]).toEqual([true, 1]);
    expect(result.seeds).toEqual(Array.from({ length: 40 }, (_, index) => String(index + 1)));
    const hashes = result.text.split('\n').filter(Boolean).map((line) => (JSON.parse(line) as { logHash: string }).logHash);
    expect(hashes).toEqual(Array.from({ length: 40 }, (_, index) => hashOf('checkers', 'standard', index + 1)));
  });

  test('two variants of the Citadel compare side by side, a heatmap draws, and an outlier opens in Run', async () => {
    // One with another behavior bound, one on a map with no rock, and what a batch of the three measures.
    await page.evaluate(() => {
      const project = studio.state.project!;
      const [ruleset, base] = ['pathfinder-2e-slice', project.variant('pathfinder-2e-slice', 'citadel')!];
      const version = studio.state.project!.doc<{ ruleset: { version: string } }>(`rulesets/${ruleset}/ruleset.yaml`)!.ruleset.version;
      project.createVariant(ruleset, 'charge', base);
      project.writeVariant(ruleset, 'charge', { ...project.variant(ruleset, 'charge')!.doc, bind: { goblins: 'vanguard' } });
      project.createVariant(ruleset, 'in-the-open', base);
      project.writeShadow(ruleset, 'in-the-open', 'maps/open.yaml', `format: 4\nmap: { id: open }\nruleset: { id: ${ruleset}, version: ${version} }\nwidth: 26\nheight: 14\n`);
      project.writeVariant(ruleset, 'in-the-open', { ...project.variant(ruleset, 'in-the-open')!.doc, map: 'open' });
      studio.writeFile(`studio/metrics/${ruleset}.yaml`, `format: 1
metrics:
  rounds: { value: "game.round" }
  damage: { at: { signal: hp.lose }, value: "amount", fold: sum }
  bigHits: { at: { signal: hp.lose }, value: "amount >= target.hpFull / 2", fold: count }
  deaths: { at: { signal: hp.lose }, when: "amount >= target.hp", value: "target.pos", fold: cells }
`);
    });
    for (const variant of ['citadel', 'charge', 'in-the-open']) {
      await select('pathfinder-2e-slice', variant);
      await page.evaluate(async () => {
        studio.set({ mode: 'analyze' });
        await studio.runBatch({ from: 1, to: 30 });
      });
    }
    expect(await page.locator('.batch').count()).toBe(3);
    await page.getByRole('button', { name: 'Compare' }).click();
    await expect.poll(() => page.locator('[data-testid="compare"] svg[aria-label="Outcome split"]').count()).toBe(3);
    expect(await page.locator('[data-testid="compare"] table tbody tr').count()).toBeGreaterThan(6);
    await page.screenshot({ path: `${shots}compare.png` });

    // The `deaths` heatmap, on the Citadel and beside open ground.
    await page.locator('.batch[data-batch="charge"] input').uncheck();
    await page.getByRole('button', { name: 'Heatmaps' }).click();
    const plain = await inked('main');
    await page.getByRole('button', { name: 'deaths', exact: true }).click();
    await page.waitForSelector('[data-board="partner"] canvas');
    await settle();
    expect(await inked('main')).toBeGreaterThan(plain);
    await page.screenshot({ path: `${shots}heatmap.png` });
    await page.getByRole('button', { name: 'deaths', exact: true }).click();

    await page.locator('.batch[data-batch="in-the-open"] input').uncheck();
    await page.getByRole('button', { name: 'Outliers' }).click();
    const row = page.locator('[data-testid="outliers"] tbody tr').first();
    const seed = await row.locator('td').first().innerText();
    await row.click();
    await page.waitForFunction((wanted) => studio.state.mode === 'run' && studio.state.match?.seed === wanted && !studio.state.running, seed);
    expect(await page.evaluate(() => [studio.state.variant, studio.state.notice])).toEqual(['citadel', expect.stringMatching(/regenerated to its record's logHash/)]);
  });

  test('editing a metric marks the batch stale', async () => {
    await page.evaluate(() => studio.set({ mode: 'analyze', notice: null }));
    expect(await page.locator('.batch .stale').count()).toBe(0);
    await page.getByRole('button', { name: 'Metrics' }).click();
    expect(await page.locator('[data-testid="metric-values"]').innerText()).toMatch(/rounds\s+int\s+\d+/);
    await page.evaluate(() => {
      const path = 'studio/metrics/pathfinder-2e-slice.yaml';
      studio.writeFile(path, studio.state.project!.text(path)!.replace('value: "game.round"', 'value: "game.round * 2"'));
    });
    await expect.poll(() => page.locator('.batch .stale').count()).toBe(3);
    expect(await page.locator('.batch .stale').first().innerText()).toContain('the metrics changed');
  });

  test('a failed seed shows as a failure, a stale run says why and is not resumed or drawn over the map as it is now, and a deletion waits to be confirmed', async () => {
    const ruleset = 'pathfinder-2e-slice';
    await select(ruleset, 'citadel');
    // A run cancelled early, and one laid in the folder with a seed that failed.
    const made = await page.evaluate(async (root) => {
      studio.set({ mode: 'analyze', selectedBatches: [], heat: null });
      const running = studio.runBatch({ from: 1, to: 40 });
      await new Promise<void>((resolve) => {
        const stop = studio.subscribe(() => {
          if ((studio.state.progress?.done ?? 0) >= 3) { stop(); resolve(); }
        });
      });
      studio.cancelBatch();
      const partial = (await running)!;
      const project = studio.state.project!;
      const failed = `${root}/citadel/run-00000000-0000-4000-8000-000000000000`;
      const [first] = partial.records;
      project.write(`${failed}/batch.yaml`, project.text(`${partial.path}/batch.yaml`)!.replace('to: 40', 'to: 2'));
      project.write(`${failed}/records.jsonl`, `${JSON.stringify(first)}\n${JSON.stringify({ ruleset: first.ruleset, version: first.version, scenario: first.scenario, seed: '2', variant: first.variant, error: 'the rules threw at decision 12' })}\n`);
      await studio.refreshHashes();
      studio.set({ selectedBatches: [failed] });
      return { partial: partial.path, failed, recorded: partial.records.length };
    }, `studio/batches/${ruleset}`);
    const row = (path: string) => page.locator(`.batch[data-run="${path}"]`);
    expect(made.recorded).toBeLessThan(40);
    expect(await row(made.partial).innerText()).toMatch(new RegExp(`run [0-9a-f]{8} · \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC · seeds 1 to 40 · ${made.recorded} of 40 recorded · partial`));
    expect(await row(made.partial).getByRole('button', { name: 'Resume' }).isEnabled()).toBe(true);
    expect(await row(made.failed).innerText()).toContain('2 of 2 recorded · 1 failed · complete');
    expect(await row(made.failed).getByRole('button', { name: 'Resume' }).count()).toBe(0);
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    const failure = page.locator('[data-testid="batch-table"] tbody tr').nth(1);
    expect(await failure.innerText()).toContain('failed');
    await failure.click();
    expect(await page.locator('[data-testid="batch-table"] tr.failure').innerText()).toBe('Seed 2 failed: the rules threw at decision 12');
    expect(await page.evaluate(() => studio.state.mode)).toBe('analyze');

    // The variant changes under the partial run.
    await page.evaluate(async () => {
      const rel = `scenarios/${studio.state.resolved!.variant.scenario}.yaml`;
      const before = studio.state.hash;
      const text = studio.document(rel).text!;
      const next = text.replace(/title: [^,}\n]+/, 'title: Another fight');
      if (next === text) throw new Error('the scenario has no title to change');
      studio.writeDocument(rel, next);
      await new Promise<void>((resolve) => {
        const stop = studio.subscribe(() => {
          if (studio.state.hash && studio.state.hash !== before && !studio.state.loading) { stop(); resolve(); }
        });
      });
    });
    await expect.poll(() => row(made.partial).locator('.stale').innerText()).toContain('the variant changed');
    const resume = row(made.partial).getByRole('button', { name: 'Resume' });
    expect(await resume.isDisabled()).toBe(true);
    expect(await resume.getAttribute('title')).toContain('Can\'t resume: the variant changed');
    // Its counts are not laid over the map the variant has now.
    await page.evaluate((path) => studio.set({ selectedBatches: [path] }), made.partial);
    await page.getByRole('button', { name: 'Heatmaps' }).click();
    const plain = await inked('main');
    await page.getByRole('button', { name: 'occupancy', exact: true }).click();
    await settle();
    expect(await page.locator('.analyze').innerText()).toContain('not drawn. Its variant has changed since it was played');
    expect(await inked('main')).toBe(plain);
    expect(await page.locator('[data-board="partner"]').count()).toBe(0);
    await page.screenshot({ path: `${shots}runs.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await settle();
    await page.screenshot({ path: `${shots}runs-phone.png` });
    await page.setViewportSize({ width: 1500, height: 900 });
    await settle();

    // Declined, the run stays. Confirmed, it goes with its selection and its heatmap, and no other run does.
    const count = await page.locator('.batch').count();
    confirm(false);
    await row(made.partial).getByRole('button', { name: 'Delete' }).click();
    await settle();
    expect(await page.locator('.batch').count()).toBe(count);
    expect(await page.evaluate(() => studio.state.selectedBatches.length)).toBe(1);
    confirm(true);
    await row(made.partial).getByRole('button', { name: 'Delete' }).click();
    await expect.poll(() => page.locator('.batch').count()).toBe(count - 1);
    expect(await row(made.failed).count()).toBe(1);
    expect(await page.evaluate(() => [studio.state.selectedBatches, studio.state.heat, studio.state.error])).toEqual([[], null, null]);
  });
});

describe('M3: Build and forks', () => {
  test('checkers\' map editor is read-only', async () => {
    await select('checkers', '@standard');
    await page.evaluate(() => studio.set({ mode: 'build' }));
    await page.locator('.tabs button', { hasText: 'Map' }).click();
    expect(await page.locator('[data-testid="map-readonly"]').innerText()).toContain('no other');
    expect(await page.getByRole('button', { name: 'brush' }).count()).toBe(0);
  });

  test('a map painted on the board is saved as a shadow in a new variant, and plays', async () => {
    await select('junkyard', '@yard');
    await page.evaluate(() => studio.set({ mode: 'build' }));
    await page.locator('.tabs button', { hasText: 'Map' }).click();
    await page.getByRole('button', { name: 'wreck', exact: true }).click();
    answer('walled');
    const [from, to] = [await cell(2, 1), await cell(5, 1)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => studio.state.variant === 'walled' && studio.state.hash !== null && studio.state.compiled?.scenario.map?.blocksMove.some((held) => held.x === 3 && held.y === 1));
    const saved = await page.evaluate(() => studio.state.project!.text('studio/variants/junkyard/walled/files/maps/scrapyard.yaml'));
    expect(saved).toContain("  - '..####..........'");
    expect(await page.evaluate(() => studio.state.issues)).toEqual([]);
    // Undo, per document, takes the stroke back; redo puts it on again.
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(() => !studio.state.project!.has('studio/variants/junkyard/walled/files/maps/scrapyard.yaml'));
    await page.getByRole('button', { name: 'Redo' }).click();
    await page.waitForFunction(() => studio.state.compiled?.scenario.map?.blocksMove.some((held) => held.x === 3 && held.y === 1));
    await page.screenshot({ path: `${shots}map-editor.png` });
    await page.evaluate(() => studio.set({ mode: 'run' }));
    await page.waitForFunction(() => studio.state.match?.hash === studio.state.hash);
    expect(await page.evaluate(() => studio.state.match!.record.outcome.result)).toBe('census');
  });

  test('a match still playing when its edit is taken back never replaces the variant in hand', async () => {
    const after = await page.evaluate(async () => {
      const until = async (holds: () => boolean) => { while (!holds()) await new Promise((resolve) => setTimeout(resolve, 5)); };
      const path = 'studio/variants/junkyard/walled/files/maps/scrapyard.yaml';
      const { hash } = studio.state;
      // Hold the undone variant's match until the redo has compiled.
      const { sessionClient } = studio as unknown as { sessionClient: { play(...args: unknown[]): Promise<unknown> } };
      const play = sessionClient.play;
      let release: (() => void) | undefined;
      let late: Promise<unknown> | undefined;
      sessionClient.play = (...args) => late = (async () => {
        const played = await play.apply(sessionClient, args);
        await new Promise<void>((resolve) => { release = resolve; });
        return played;
      })();
      try {
        studio.undo(path);
        await until(() => release !== undefined);
        studio.undo(path, true);
        await until(() => studio.state.hash === hash);
        release!();
        await late;
        await new Promise((resolve) => setTimeout(resolve));
      } finally {
        sessionClient.play = play;
      }
      return { same: studio.state.match!.hash === hash, running: studio.state.running };
    });
    expect(after).toEqual({ same: true, running: false });
  });

  test('a token dragged on the board moves its entity in the scenario', async () => {
    await page.evaluate(() => studio.set({ mode: 'build' }));
    await page.locator('.tabs button', { hasText: 'Entities' }).click();
    const [from, to] = [await cell(1, 10), await cell(3, 9)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => studio.state.project!.has('studio/variants/junkyard/walled/files/scenarios/yard.yaml') && studio.state.hash !== null);
    expect(await page.evaluate(() => studio.state.project!.text('studio/variants/junkyard/walled/files/scenarios/yard.yaml'))).toContain('pos: [3, 9], gauge: 2');
    // The edit is replayed, and the piece stays selected through it.
    await page.waitForFunction(() => studio.state.match?.hash === studio.state.hash);
    expect(await page.locator('.right').innerText()).toContain('moss-1');
  });

  test('an error typed into a document shows on its line, and the last good compile stays on the board', async () => {
    await page.locator('.tabs button', { hasText: 'Files' }).click();
    await page.locator('.files button', { hasText: 'behaviors/default.yaml' }).click();
    const good = await page.evaluate(() => studio.state.hash);
    await page.evaluate(() => {
      const view = (document.querySelector('.editor') as unknown as { view: { state: { doc: { toString(): string } }; dispatch(spec: unknown): void } }).view;
      const at = view.state.doc.toString().indexOf('idle: 1');
      view.dispatch({ changes: { from: at, to: at + 'idle: 1'.length, insert: 'idle: actor.nerve' }, userEvent: 'input' });
    });
    await page.waitForFunction(() => studio.state.issues.length > 0);
    const issue = await page.evaluate(() => studio.state.issues[0]);
    const text = await page.evaluate((file) => studio.state.project!.text(file)!, issue.file);
    expect(issue.file).toBe('studio/variants/junkyard/walled/files/behaviors/default.yaml');
    expect(issue.line).toBe(text.split('\n').findIndex((line) => line.includes('actor.nerve')) + 1);
    expect(await page.evaluate(() => [studio.state.hash, studio.state.compiled !== null])).toEqual([null, true]);
    await expect.poll(() => page.locator('.cm-lint-marker-error').count()).toBeGreaterThan(0);
    expect(await page.locator('.issues').innerText()).toContain('cannot be run');
    await page.screenshot({ path: `${shots}error.png` });
    await page.evaluate(() => {
      const view = (document.querySelector('.editor') as unknown as { view: { state: { doc: { toString(): string } }; dispatch(spec: unknown): void } }).view;
      const at = view.state.doc.toString().indexOf('idle: actor.nerve');
      view.dispatch({ changes: { from: at, to: at + 'idle: actor.nerve'.length, insert: 'idle: 1' }, userEvent: 'input' });
    });
    await page.waitForFunction(() => studio.state.issues.length === 0 && studio.state.hash !== null);
    expect(good).toBeTruthy();
  });

  test('a fork made in Run opens beside its parent, is saved, and regenerates to its logHash', async () => {
    await select('dnd-5e-2024', '@worg-vs-scout');
    await page.evaluate(() => {
      studio.set({ mode: 'run' });
      const match = studio.state.match!;
      studio.setCursor(match.decisions.find((seq) => (match.log[seq] as { intent?: string; of?: number }).intent === 'move' && (match.log[seq] as { of: number }).of > 3)!);
    });
    await page.waitForFunction(() => studio.state.decision?.info);
    const parent = await page.evaluate(() => studio.state.match!.record.logHash);
    // Another option, a referee's ground change, and a new binding.
    await page.locator('[data-testid="options"] .option:not(.chosen)').first().click();
    await page.getByRole('button', { name: 'terrain difficult', exact: true }).click();
    const spot = await cell(9, 6);
    await page.mouse.click(spot.x, spot.y);
    await page.selectOption('select[aria-label="Bind wild"]', 'packHunter');
    await page.getByRole('button', { name: 'Run the fork' }).click();
    await page.waitForFunction(() => studio.state.branch !== null && !studio.state.running);
    expect(await page.locator('[data-board="partner"]').count()).toBe(1);
    const forked = await page.evaluate(() => ({ hash: studio.state.branch!.record.logHash, at: studio.state.branch!.fork!.at, first: studio.state.branch!.log[studio.state.branch!.fork!.at] }));
    expect(forked.hash).not.toBe(parent);
    expect(forked.first).toMatchObject({ t: 'ground', by: 'referee', at: { x: 9, y: 6, z: 0 } });
    await page.screenshot({ path: `${shots}fork.png` });
    await page.fill('input[aria-label="Fork id"]', 'scout-flees');
    await page.getByRole('button', { name: 'Save the fork' }).click();
    expect(await page.evaluate(() => studio.state.project!.text('studio/forks/dnd-5e-2024/@worg-vs-scout/scout-flees.yaml'))).toContain(`logHash: ${forked.hash}`);

    // A fork of the fork, then both regenerated from what was saved.
    await page.evaluate(() => {
      const branch = studio.state.branch!;
      studio.setCursor(branch.decisions.find((seq) => seq > branch.fork!.at + 10 && (branch.log[seq] as { of: number }).of > 2)!);
    });
    await page.waitForFunction(() => studio.state.decision?.info && studio.state.decision.seq === studio.state.cursor);
    await page.locator('[data-testid="options"] .option:not(.chosen)').first().click();
    await page.getByRole('button', { name: 'Run the fork' }).click();
    await page.waitForFunction((was) => studio.state.branch !== null && !studio.state.running && studio.state.branch.record.logHash !== was, forked.hash);
    const second = await page.evaluate(() => studio.state.branch!.record.logHash);
    await page.fill('input[aria-label="Fork id"]', 'and-then');
    await page.getByRole('button', { name: 'Save the fork' }).click();
    await select('dnd-5e-2024', '@worg-vs-scout');
    for (const [id, hash] of [['scout-flees', forked.hash], ['and-then', second]]) {
      await page.evaluate((fork) => studio.openFork(fork), id);
      expect(await page.evaluate(() => [studio.state.branch!.record.logHash, studio.state.notice])).toEqual([hash, expect.stringContaining('regenerated to its logHash')]);
    }
    expect(errors).toEqual([]);
  });
});

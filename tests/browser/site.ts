// The built site in a page of its own, for one file of browser tests. The
// files run one at a time (`vite.config.ts`), so that what one measures isn't
// slowed by another.

import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { preview } from 'vite';
import { afterAll } from 'vitest';
import type { Board } from '../../src/board/board.ts';
import type { BoardPoint } from '../../src/present/types.ts';
import type { Studio } from '../../src/ui/studio.ts';
import { recordedMatches } from '../helpers.ts';

// What the site leaves on its window for tests.
declare const studio: Studio;
declare const boards: Map<string, Board>;

const root = fileURLToPath(new URL('../../', import.meta.url));
export const shots = `${root}tests/browser/shots/`;

const recorded = recordedMatches();
/** The `logHash` core recorded for a match. */
export const hashOf = (ruleset: string, scenario: string, seed: number): string =>
  recorded.find((record) => record.ruleset === ruleset && record.scenario === scenario && record.seed === String(seed))!.logHash;

export interface Site {
  page: Page;
  url: string;
  /** What the page threw or logged as an error. */
  errors: string[];
  /** Says what the next prompt is answered with. */
  answer(text: string): void;
  /** Says whether the next question is confirmed. One is, until this says otherwise. */
  confirm(yes: boolean): void;
  /** Opens a variant with the seed in hand, and gives its match's `logHash`. */
  select(ruleset: string, variant: string): Promise<string | undefined>;
  /** Waits for two frames. */
  settle(): Promise<unknown>;
  /** How many colors the board's canvas shows: one that drew nothing is all one color. */
  inked(board?: string): Promise<number>;
  /**
   * Where a board point is on the screen, once it has been in one place for two frames running: a selection
   * opens and closes the inspector, which moves the board a frame or two later. Every pointer a test puts on
   * a board goes through here (`tests/pointer.test.ts`).
   */
  at(point: BoardPoint, on?: Where): Promise<{ x: number; y: number }>;
  /** Where a cell's middle is on the screen, settled as `at` has it. */
  cell(x: number, y: number): Promise<{ x: number; y: number }>;
  /** Clicks a board point, where it has settled. */
  click(point: BoardPoint, on?: Where): Promise<void>;
  /** Presses on one board point and releases on another, through `steps` moves. Both are read before the press. */
  drag(from: BoardPoint, to: BoardPoint, steps?: number): Promise<void>;
  /** Puts the pointer over a board point, where it has settled. */
  hover(point: BoardPoint, on?: Where): Promise<void>;
  /** Clicks a point of the page that is no board's, such as a place along the timeline, where the test measured it. */
  tap(x: number, y: number): Promise<void>;
}

/** Which board of the page a point is on, and which of its boards side by side (`Board.toClient`). */
export interface Where {
  board?: string;
  key?: string;
}

/** Serves the built site and opens it, for the file that calls this at its top level. Both close after its tests. */
export async function openSite(): Promise<Site> {
  if (!existsSync(`${root}dist/index.html`)) throw new Error('the site is not built: run `npm run build` first');
  mkdirSync(shots, { recursive: true });
  // A port of its own: the next free one, if this is taken.
  const server = await preview({ root, preview: { port: 4188 }, logLevel: 'silent' });
  // Software WebGL, so the board draws on a machine with no GPU.
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  afterAll(async () => {
    await browser.close();
    await new Promise((resolve) => server.httpServer.close(resolve));
  });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  let answer = 'test-variant';
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  let confirms = true;
  page.on('dialog', (dialog) => void (dialog.type() === 'confirm' && !confirms ? dialog.dismiss() : dialog.accept(dialog.type() === 'prompt' ? answer : undefined)));
  const url = server.resolvedUrls!.local[0];
  await page.goto(url);
  await page.waitForFunction(() => studio.state.match !== null);
  const at: Site['at'] = (point, on = {}) => page.evaluate(async ([one, board, key]) => {
    const read = () => boards.get(board ?? 'main')!.toClient(one, key);
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    // Read in a frame's callbacks only: a frame is what lets a changed layout reach the board.
    await frame();
    let last = read();
    for (;;) {
      await frame();
      const now = read();
      if (now.x === last.x && now.y === last.y) return now;
      last = now;
    }
  }, [point, on.board, on.key] as const);
  return {
    page, url, errors, at,
    click: async (point, on) => {
      const spot = await at(point, on);
      await page.mouse.click(spot.x, spot.y);
    },
    drag: async (from, to, steps = 6) => {
      const [a, b] = [await at(from), await at(to)];
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps });
      await page.mouse.up();
    },
    tap: (x, y) => page.mouse.click(x, y),
    hover: async (point, on) => {
      const spot = await at(point, on);
      await page.mouse.move(spot.x, spot.y);
    },
    answer: (text) => { answer = text; },
    confirm: (yes) => { confirms = yes; },
    select: (ruleset, variant) => page.evaluate(async ([r, v]) => {
      await studio.select(r, v);
      return studio.state.match?.record.logHash;
    }, [ruleset, variant]),
    settle: () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))))),
    inked: (name = 'main') => page.evaluate(async (board) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))));
      // Leave the frame's callbacks: a draw still queued in this frame would swallow the invalidate below,
      // and the canvas is cleared once a frame is shown, so the copy must follow a draw in its own frame.
      await new Promise((resolve) => setTimeout(resolve));
      const canvas = document.querySelector<HTMLCanvasElement>(`[data-board="${board}"] canvas`)!;
      const copy = document.createElement('canvas');
      copy.width = 300;
      copy.height = 180;
      const context = copy.getContext('2d')!;
      boards.get(board)!.invalidate();
      await new Promise((resolve) => requestAnimationFrame(() => {
        context.drawImage(canvas, 0, 0, 300, 180);
        resolve(null);
      }));
      const pixels = context.getImageData(0, 0, 300, 180).data;
      const colors = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4) colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
      return colors.size;
    }, name),
    cell: (x, y) => at({ x: x + 0.5, y: y + 0.5 }),
  };
}

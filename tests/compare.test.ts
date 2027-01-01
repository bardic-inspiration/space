// Two matches side by side (`docs/studio.md`): a second match that is no fork,
// stepped together by decision or apart, and where the two logs first part.

import { beforeAll, describe, expect, test, vi } from 'vitest';
import { apply, emptyState, type GameEvent, type State } from '../src/core.ts';
import { firstDifference, sameDecision } from '../src/log/compare.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { runId } from '../src/analyze/batches.ts';
import { studio, type Watched } from '../src/ui/studio.ts';
import { exampleFiles, recordedMatches } from './helpers.ts';
import { useThreads } from './threads.ts';

const RULESET = 'checkers';
const BASE = '@standard';
/** The base scenario, stopped at its thirtieth decision: the same seed plays the same until then. */
const SHORT = 'short';
const LIMIT = 30;

const settled = () => vi.waitFor(() => {
  const { state } = studio;
  expect(state.loading).toBe(false);
  expect(state.running).toBe(false);
  expect(state.match?.hash).toBe(state.hash);
}, { timeout: 100000, interval: 20 });

/** Opens the examples with a variant in hand, in Run, and waits for its match. */
async function open(ruleset = RULESET, variant = BASE): Promise<Watched> {
  await studio.open(new MemoryFiles(exampleFiles()), { ruleset, variant });
  await settled();
  if (ruleset === RULESET) {
    const project = studio.state.project!;
    project.createVariant(RULESET, SHORT, project.variant(RULESET, BASE)!, 'Short game');
    project.writeVariant(RULESET, SHORT, { ...project.variant(RULESET, SHORT)!.doc, limits: { maxDecisions: LIMIT } });
    await project.saved();
  }
  studio.set({ mode: 'run', viewAs: 'all', error: null, notice: null, together: true });
  return studio.state.match!;
}

/** A log replayed from nothing, apart from every cache the page holds. */
const replayed = (log: readonly GameEvent[], cursor: number): State => log.slice(0, cursor).reduce<State>((state, event) => apply(state, event), emptyState());
const seek = (cursor: number) => studio.setCursor(cursor, false, false);
/** What INV-1 says presentation leaves alone, of the first match. */
const kept = () => {
  const { match, focus, cursor, otherCursor, hash } = studio.state;
  return { record: JSON.stringify(match!.record), log: JSON.stringify(match!.log), variant: match!.hash, inHand: hash, cursor: focus === 'beside' ? otherCursor : cursor };
};

beforeAll(() => useThreads());

describe('firstDifference', () => {
  const log = (...events: unknown[]) => events as GameEvent[];
  test('gives the first event after the seed that differs, as core wrote it', () => {
    expect(firstDifference(log({ t: 'seed', seed: '1' }, { t: 'a' }, { t: 'b', n: 1 }, { t: 'c' }), log({ t: 'seed', seed: '2' }, { t: 'a' }, { t: 'b', n: 2 }, { t: 'c' }))).toBe(2);
    // The same fields in another order are not what core wrote.
    expect(firstDifference(log({ t: 'seed' }, { t: 'a', n: 1 }), log({ t: 'seed' }, { n: 1, t: 'a' }))).toBe(1);
  });
  test('for a log that is the start of the other, gives the end of the shorter', () => {
    const long = log({ t: 'seed' }, { t: 'a' }, { t: 'b' }, { t: 'c' });
    expect(firstDifference(long.slice(0, 2), long)).toBe(2);
    expect(firstDifference(long, long.slice(0, 3))).toBe(3);
  });
  test('for two equal logs gives nothing, even under two seeds', () => {
    expect(firstDifference(log({ t: 'seed', seed: '1' }, { t: 'a' }), log({ t: 'seed', seed: '2' }, { t: 'a' }))).toBeNull();
    expect(firstDifference(log({ t: 'seed' }), log({ t: 'seed' }))).toBeNull();
  });
});

test('sameDecision stands the other log before the decision of the same number, and at its end when it has no such decision', () => {
  const [long, short] = [{ decisions: [2, 5, 9, 12], log: { length: 15 } }, { decisions: [3, 4], log: { length: 7 } }];
  expect([0, 1, 2, 3, 5, 6, 9, 10, 14, 15].map((cursor) => sameDecision(long, short, cursor))).toEqual([0, 3, 3, 4, 4, 7, 7, 7, 7, 7]);
  expect([0, 3, 4, 5, 7].map((cursor) => sameDecision(short, long, cursor))).toEqual([0, 2, 5, 9, 15]);
});

describe('a second match beside the first', () => {
  test('from Run’s Beside, two seeds of one scenario stand side by side: each is named by its variant, seed and log hash, and each board’s state equals a standalone replay at its cursor', async () => {
    const match = await open();
    const before = kept();
    const beside = (await studio.openBeside(2))!;
    expect(studio.state.error).toBeNull();
    expect(studio.state).toMatchObject({ beside, match, branch: null, focus: 'match', mode: 'run' });
    const recorded = (seed: string) => recordedMatches().find((record) => record.ruleset === RULESET && record.scenario === 'standard' && record.seed === seed)!.logHash;
    expect([match.record.logHash, beside.record.logHash]).toEqual([recorded('1'), recorded('2')]);
    expect(studio.nameOf(match)).toBe(`${studio.state.project!.variant(RULESET, BASE)!.title} · seed 1 · ${recorded('1')}`);
    expect(studio.nameOf(beside)).toBe(`${studio.state.project!.variant(RULESET, BASE)!.title} · seed 2 · ${recorded('2')}`);
    expect(kept()).toEqual(before);
    for (const seq of [match.decisions[0], match.decisions[7], match.decisions.at(-1)!, match.log.length]) {
      seek(seq);
      const at = studio.partnerCursor();
      expect(studio.seen(match, seq)).toEqual(replayed(match.log, seq));
      expect(studio.seen(beside, at)).toEqual(replayed(beside.log, at));
    }
  }, 120000);

  test('Together keeps the other at the decision of the same number, and the shorter match waits at its end and says so; apart, each has its own cursor and the timeline marks the other', async () => {
    const match = await open();
    const beside = (await studio.openBeside(1, SHORT))!;
    expect(beside.decisions.length).toBe(LIMIT);
    expect(match.decisions.length).toBeGreaterThan(LIMIT);
    expect(studio.state.together).toBe(true);
    match.decisions.forEach((seq, index) => {
      seek(seq);
      expect(studio.state.otherCursor).toBe(index < LIMIT ? beside.decisions[index] : beside.log.length);
    });
    // Stepping by decision and by event keep it so.
    seek(match.decisions[3]);
    studio.stepDecision(1);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([match.decisions[4], beside.decisions[4]]);
    studio.step(1);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([match.decisions[4] + 1, beside.decisions[5]]);
    // Past its last decision the shorter one waits at its end, and its caption says it has ended.
    seek(match.decisions[LIMIT + 2]);
    expect(studio.state.otherCursor).toBe(beside.log.length);
    expect(studio.toDecide(beside, studio.partnerCursor())).toMatchObject({ ended: expect.stringMatching(/^Ended: /) });
    expect(studio.toDecide(match, studio.state.cursor)).toHaveProperty('agent');
    // Focused, the shorter one leads: the longer stands at the decision of the same number.
    studio.focusOn('beside');
    expect(studio.watched).toBe(beside);
    beside.decisions.forEach((seq, index) => {
      seek(seq);
      expect(studio.state.otherCursor).toBe(match.decisions[index]);
    });

    // Apart: the transport and the keys step the focused one alone.
    studio.focusOn('match');
    seek(match.decisions[5]);
    studio.setTogether(false);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([match.decisions[5], beside.decisions[5]]);
    studio.stepDecision(1);
    studio.step(1);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([match.decisions[6] + 1, beside.decisions[5]]);
    // The mark is the other's decision, as a place on the focused log.
    expect(studio.otherMark()).toBe(match.decisions[5]);
    // Focusing a board moves neither: the cursors change hands.
    studio.focusOn('beside');
    expect([studio.watched, studio.state.cursor, studio.state.otherCursor]).toEqual([beside, beside.decisions[5], match.decisions[6] + 1]);
    studio.stepDecision(-1);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([beside.decisions[4], match.decisions[6] + 1]);
    expect(studio.otherMark()).toBe(beside.decisions[7]);
    // Turning it back on brings the other to the focused one's decision.
    studio.setTogether(true);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([beside.decisions[4], match.decisions[4]]);
  }, 120000);

  test('First difference lands both cursors on the first differing event of one seed under two variants, and two equal logs move nothing and say so', async () => {
    const match = await open();
    const beside = (await studio.openBeside(1, SHORT))!;
    expect(beside.hash).not.toBe(match.hash);
    // The two play alike until the short one's limit ends it.
    const at = beside.log.length - 1;
    expect(beside.log[at].t).toBe('end');
    expect(JSON.stringify(beside.log.slice(1, at))).toBe(JSON.stringify(match.log.slice(1, at)));
    expect(match.log[at]).not.toEqual(beside.log[at]);
    seek(match.decisions[2]);
    expect(studio.firstDifference()).toBe(at);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([at, at]);
    expect(studio.state.notice).toBe(`The two logs first differ at entry ${at}.`);
    // From the other board, and apart, it is the same place.
    studio.setTogether(false);
    studio.focusOn('beside');
    seek(3);
    expect(studio.firstDifference()).toBe(at);
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual([at, at]);

    // The same seed of the same variant: nothing differs.
    await studio.openBeside(1);
    expect(studio.state.beside!.record.logHash).toBe(match.record.logHash);
    seek(match.decisions[9]);
    const stood = [studio.state.cursor, studio.state.otherCursor];
    studio.set({ notice: null });
    expect(studio.firstDifference()).toBeNull();
    expect([studio.state.cursor, studio.state.otherCursor]).toEqual(stood);
    expect(studio.state.notice).toBe('The two logs are the same: there is no difference to go to.');
  }, 120000);

  test('opening a fork closes the second match, and opening a second match closes the fork, each with a notice', async () => {
    const match = await open();
    await studio.openBeside(2);
    seek(match.decisions[4]);
    studio.focusOn('beside');
    // A fork leaves the first match: the second one's decision can't be forked.
    expect(await studio.runFork({})).toBeNull();
    expect(studio.state.error).toMatch(/A fork leaves the first match/);
    expect(studio.state.beside).not.toBeNull();
    studio.focusOn('match');
    studio.set({ error: null });
    const branch = (await studio.runFork({}, match.decisions[4]))!;
    expect(studio.state).toMatchObject({ beside: null, branch, match, focus: 'branch', cursor: match.decisions[4] });
    expect(studio.state.notice).toBe('The second match was closed: a fork takes its place beside the first.');
    studio.set({ notice: null });
    const beside = (await studio.openBeside(3))!;
    expect(studio.state).toMatchObject({ beside, branch: null, match, focus: 'match', cursor: match.decisions[4] });
    expect(studio.state.notice).toBe('The fork was closed: a second match takes its place beside the first.');
    // Playing the first match again leaves no second one.
    await studio.play('4');
    expect(studio.state).toMatchObject({ beside: null, branch: null, focus: 'match' });
  }, 120000);

  test('INV-1: a second match opened from a fork stepped past its fork point, and that fork closed, leave the first match where its board stood', async () => {
    const match = await open();
    const stepped = async () => {
      const branch = (await studio.runFork({ bind: { red: 'random', black: 'random' } }, match.decisions[5]))!;
      expect(branch.record.logHash).not.toBe(match.record.logHash);
      for (let i = 0; i < 14; i++) studio.stepDecision(1);
      // The fork's cursor and its parent's are at the same decision, and at different entries.
      expect(studio.state).toMatchObject({ focus: 'branch', match });
      expect(studio.partnerCursor()).not.toBe(studio.state.cursor);
      return { parent: studio.partnerCursor(), record: JSON.stringify(match.record), log: JSON.stringify(match.log), variant: match.hash };
    };
    const after = () => ({ parent: studio.state.cursor, record: JSON.stringify(studio.state.match!.record), log: JSON.stringify(studio.state.match!.log), variant: studio.state.match!.hash });

    let before = await stepped();
    await studio.openBeside(2);
    expect(studio.state).toMatchObject({ branch: null, focus: 'match', match });
    expect(after()).toEqual(before);
    studio.closeBeside();

    before = await stepped();
    studio.closeBranch();
    expect(studio.state).toMatchObject({ branch: null, focus: 'match', match });
    expect(after()).toEqual(before);
  }, 120000);

  test('INV-1: opening a second match, stepping apart, changing focus and closing it keep the first match’s record, variant hash and cursor', async () => {
    const match = await open();
    seek(match.decisions[6] + 1);
    const before = kept();
    const files = new Map((studio.state.project!.files as MemoryFiles).files);
    const beside = (await studio.openBeside(2, SHORT))!;
    expect(kept()).toEqual(before);
    studio.setTogether(false);
    expect(kept()).toEqual(before);
    studio.focusOn('beside');
    studio.stepDecision(1);
    studio.step(1);
    seek(beside.log.length);
    expect(studio.state.cursor).toBe(beside.log.length);
    expect(kept()).toEqual(before);
    studio.focusOn('match');
    expect(studio.state.cursor).toBe(before.cursor);
    studio.focusOn('beside');
    studio.closeBeside();
    expect(studio.state).toMatchObject({ beside: null, focus: 'match', match });
    expect(kept()).toEqual(before);
    expect(studio.state.cursor).toBe(before.cursor);
    await studio.state.project!.saved();
    expect((studio.state.project!.files as MemoryFiles).files).toEqual(files);
  }, 120000);
});

describe('a batch row’s Beside', () => {
  test('opens that seed under its run’s variant beside the watched match, and refuses a stale row and a match of another ruleset with the reason', async () => {
    const match = await open();
    await studio.select(RULESET, SHORT);
    await settled();
    const batch = (await studio.runBatch({ from: 1, to: 2 }))!;
    await studio.select(RULESET, BASE);
    await settled();
    await studio.refreshHashes();
    studio.set({ mode: 'analyze' });
    const first = studio.state.match!;
    expect(first.record.logHash).toBe(match.record.logHash);
    // The same seed, under another variant of the project.
    const beside = (await studio.besideRecord(batch, batch.records[0]))!;
    expect(studio.state.error).toBeNull();
    expect(studio.state).toMatchObject({ mode: 'run', match: first, beside, variant: BASE, focus: 'match' });
    expect(beside).toMatchObject({ seed: '1', variant: SHORT, hash: batch.doc.variant.hash });
    expect(beside.record.logHash).toBe((batch.records[0] as { logHash: string }).logHash);
    expect(studio.nameOf(beside)).toBe(`Short game · seed 1 · ${beside.record.logHash}`);
    expect(studio.state.notice).toContain(`regenerated to its record's logHash, ${beside.record.logHash}`);

    /** Asks for a row that must be refused: the two on the board stay, and the reason is shown. */
    const refused = async (ask: () => Promise<Watched | null>, why: RegExp) => {
      studio.set({ error: null });
      const held = studio.state;
      expect(await ask()).toBeNull();
      expect(studio.state.error).toMatch(why);
      expect(studio.state).toMatchObject({ match: held.match, beside: held.beside, cursor: held.cursor, otherCursor: held.otherCursor, focus: held.focus });
    };
    const id = runId(batch.path);
    // A record that no longer regenerates to its log.
    const tampered = { ...batch.records[1], logHash: 'not-this-log' };
    await refused(() => studio.besideRecord(batch, tampered), new RegExp(`^Seed 2 of run ${id} was not opened beside the match: it no longer plays as its record says \\(not-this-log then, `));
    // A run of another core, and of another ruleset.
    await refused(() => studio.besideRecord({ ...batch, doc: { ...batch.doc, core: 'an-older-core' } }, batch.records[1]), /it was played on another core, so the match can't be regenerated/);
    await refused(() => studio.besideRecord({ ...batch, doc: { ...batch.doc, ruleset: 'chess' } }, batch.records[1]), /it is a match of chess, and the one being watched is of checkers/);
    await refused(() => studio.openBeside(1, 'no-such'), /^Seed 1 of "no-such" was not opened beside the match: there is no such variant\.$/);
    // The variant changes after the run: its rows are stale.
    const project = studio.state.project!;
    project.writeVariant(RULESET, SHORT, { ...project.variant(RULESET, SHORT)!.doc, limits: { maxDecisions: LIMIT + 1 } });
    await refused(() => studio.besideRecord(batch, batch.records[1]), new RegExp(`^Seed 2 of run ${id} was not opened beside the match: its variant has changed since it was played, so the match can't be regenerated\\.$`));
  }, 180000);

  test('a second match closed, or asked for again and refused, while another is being opened leaves nothing playing, and the seed plays again', async () => {
    const match = await open();
    /** Does something once an open has taken the Run button and asked for its match, as a click then would. */
    const whenPlaying = (act: () => unknown) => {
      const stop = studio.subscribe(() => {
        if (!studio.state.running) return;
        stop();
        queueMicrotask(act);
      });
    };
    await studio.openBeside(2);
    whenPlaying(() => studio.closeBeside());
    expect(await studio.openBeside(3)).toBeNull();
    expect(studio.state).toMatchObject({ running: false, beside: null, match, error: null });

    // An open that is refused drops the one before it, which held the button.
    let refusal: Promise<Watched | null> | undefined;
    whenPlaying(() => { refusal = studio.openBeside(1, 'no-such'); });
    expect(await studio.openBeside(3)).toBeNull();
    expect(await refusal).toBeNull();
    expect(studio.state).toMatchObject({ running: false, beside: null, match });
    expect(studio.state.error).toMatch(/there is no such variant/);

    // A play that takes the first match's place keeps the button until it ends.
    whenPlaying(() => void studio.play('4'));
    expect(await studio.openBeside(3)).toBeNull();
    expect(studio.state.running).toBe(true);
    await settled();
    expect(studio.state).toMatchObject({ running: false, beside: null, seed: '4' });
    expect(studio.state.match!.record.seed).toBe('4');
    expect((await studio.openBeside(3))!.record.seed).toBe('3');
  }, 120000);

  test('a second match refused while a fork is being played leaves the fork playing', async () => {
    await open();
    let fork: Promise<Watched | null> | undefined;
    let refusal: Promise<Watched | null> | undefined;
    const stop = studio.subscribe(() => {
      if (!studio.state.running) return;
      stop();
      // The fork takes the button from the open that is pending, and a refused open then drops that one.
      queueMicrotask(() => {
        fork = studio.runFork({}, studio.state.match!.decisions[0]);
        refusal = studio.openBeside(1, 'no-such');
      });
    });
    expect(await studio.openBeside(3)).toBeNull();
    expect(await refusal).toBeNull();
    expect(studio.state.error).toMatch(/there is no such variant/);
    expect(studio.state).toMatchObject({ running: true, branch: null });
    expect(await fork).not.toBeNull();
    expect(studio.state).toMatchObject({ running: false, beside: null });
    expect(studio.state.branch).not.toBeNull();
  }, 120000);

  test('a match on another map draws on its own board: each holds its own compile, map and look', async () => {
    const match = await open('pathfinder-2e-slice', 'citadel');
    const beside = (await studio.openBeside(1, '@roadside'))!;
    expect(studio.state.error).toBeNull();
    expect(beside.compiled).not.toBe(match.compiled);
    expect(beside.presentation).not.toBe(match.presentation);
    const [here, there] = [match, beside].map((watched) => watched.presentation.scenario.map!);
    expect([here.width, here.height, here.id]).not.toEqual([there.width, there.height, there.id]);
    expect(beside.presentation.scenario).toBe(beside.compiled.scenario);
    // Each board lays out its own pieces on its own map.
    for (const watched of [match, beside]) {
      const state = studio.seen(watched, watched.decisions[0]);
      const ids = watched.presentation.layout(state).flatMap(({ items }) => items.flatMap((item) => (item.entity ? [item.entity] : [])));
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.every((entity) => state.entities[entity] !== undefined)).toBe(true);
    }
    // Changing the look binds each to its own compile again.
    studio.setLook('none');
    expect(studio.state.beside!.presentation.scenario).toBe(beside.compiled.scenario);
    expect(studio.state.beside!.log).toBe(beside.log);
    expect(studio.state.match!.presentation.scenario).toBe(match.compiled.scenario);
  }, 180000);
});

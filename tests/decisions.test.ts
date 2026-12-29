// What a decision is told, and a fork that says how much.

import { describe, expect, test } from 'vitest';
import { UtilitySeat, fork, type GameEvent } from '../src/core.ts';
import { variantHash } from '../src/engine/input.ts';
import { branch, choiceOf, decisionAt, play } from '../src/engine/session.ts';
import { decisionsOf } from '../src/log/cursor.ts';
import { chainOf, listForks, regenerate, saveFork, toSteps, type ForkDoc } from '../src/project/forks.ts';
import { Project } from '../src/project/project.ts';
import { checkDoc } from '../src/project/schemas.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

describe('a decision', () => {
  test.each([['dnd-5e-2024', '@worg-vs-scout'], ['pathfinder-2e-slice', 'citadel'], ['holdem', '@four-handed'], ['chess', '@standard']])('of %s names the agent that decides, and scores each option as `explainChoice` does', (ruleset, variant) => {
    const compiled = compiledOf(project, ruleset, variant);
    const played = play(compiled, 3);
    let scored = 0;
    for (const seq of decisionsOf(played.log).slice(0, 20)) {
      const entry = played.log[seq] as Extract<GameEvent, { t: 'intent' }>;
      const info = decisionAt(compiled, played.log, seq, played.snapshots);
      expect(info.agent).toBe(entry.agent);
      const match = fork(compiled.registry, compiled.scenario, played.log, seq);
      match.advance();
      const seat = compiled.seats()[info.seat];
      if (!(seat instanceof UtilitySeat)) continue;
      expect(info.scores).toEqual(match.explainChoice(seat.behavior).options.map((option) => option.score));
      scored += 1;
    }
    expect(scored).toBeGreaterThan(0);
  });
});

describe('a raise in hold \'em', async () => {
  const compiled = compiledOf(project, 'holdem', '@four-handed');
  const parent = play(compiled, 1);
  const raises = (seq: number) => {
    const info = decisionAt(compiled, parent.log, seq, parent.snapshots);
    return { info, index: info.options.findIndex((option) => option.intent === 'raise') };
  };

  test('that the match made is an option with its range, and the log\'s amount beside it', () => {
    const seq = decisionsOf(parent.log).find((at) => (parent.log[at] as { intent: string }).intent === 'raise')!;
    const entry = parent.log[seq] as Extract<GameEvent, { t: 'intent' }>;
    const { info, index } = raises(seq);
    expect(info.chosen).toBe(index);
    const [name] = Object.keys(info.options[index].ranges!);
    expect(choiceOf(info, index).values).toEqual({ [name]: entry.params[name] });
    // Choosing it again is the parent's match.
    expect(branch(compiled, parent.log, seq, { choose: choiceOf(info, index) }, parent.snapshots).record.logHash).toBe(parent.record.logHash);
  });

  test('to another amount than the parent\'s does not reuse the parent\'s random stream', () => {
    // A seat whose choice here drew from its stream, so the log says where that left it.
    const seq = decisionsOf(parent.log).find((at) => { const entry = parent.log[at] as Extract<GameEvent, { t: 'intent' }>; return entry.intent === 'raise' && entry.rng !== undefined; })!;
    const { info, index } = raises(seq);
    const [[name, range]] = Object.entries(info.options[index].ranges!);
    const was = (parent.log[seq] as Extract<GameEvent, { t: 'intent' }>).params[name] as number;
    const amount = was < range.max ? was + 1 : range.min;
    const forked = branch(compiled, parent.log, seq, { choose: { ...choiceOf(info, index), values: { [name]: amount } } }, parent.snapshots);
    expect(forked.log[seq]).toMatchObject({ t: 'intent', intent: 'raise', params: { [name]: amount } });
    expect((forked.log[seq] as { rng?: number }).rng).toBeUndefined();
  });

  test('that a fork chooses stores the amount in `values`, and regenerates to its logHash', async () => {
    const seq = decisionsOf(parent.log).find((at) => { const { info, index } = raises(at); return index >= 0 && index !== info.chosen; })!;
    const { info, index } = raises(seq);
    const [[name, range]] = Object.entries(info.options[index].ranges!);
    const amount = Math.min(range.min + 1, range.max);
    const steps = { choose: { ...choiceOf(info, index), values: { [name]: amount } } };
    const forked = branch(compiled, parent.log, seq, steps, parent.snapshots);
    expect(forked.log[seq]).toMatchObject({ t: 'intent', intent: 'raise', params: { [name]: amount } });
    // The amount is part of what was chosen: another gives another match.
    const other = branch(compiled, parent.log, seq, { choose: { ...steps.choose, values: { [name]: range.max } } }, parent.snapshots);
    expect(other.record.logHash).not.toBe(forked.record.logHash);

    const hash = await variantHash(project.resolve('holdem', '@four-handed')!.input);
    const doc: ForkDoc = { format: 1, fork: { id: 'raises' }, variant: { id: '@four-handed', hash }, seed: 1, parent: null, at: seq, steps: toSteps(steps), logHash: forked.record.logHash };
    expect(checkDoc('fork', doc)).toEqual([]);
    saveFork(project, 'holdem', doc);
    const [saved] = listForks(project, 'holdem', '@four-handed');
    expect(saved.steps).toEqual([{ choose: { intent: 'raise', params: info.options[index].params, values: { [name]: amount } } }]);
    const { runs } = await regenerate(chainOf([saved], 'raises'), (seed) => play(compiled, seed), (from, at, chosen, binds) => branch(compiled, from.log, at, chosen, [], binds));
    expect(runs[1].record.logHash).toBe(doc.logHash);
  });

  test('beyond its range is refused', () => {
    const seq = decisionsOf(parent.log).find((at) => raises(at).index >= 0)!;
    const { info, index } = raises(seq);
    const [[name, range]] = Object.entries(info.options[index].ranges!);
    expect(() => branch(compiled, parent.log, seq, { choose: { ...choiceOf(info, index), values: { [name]: range.max + 1 } } })).toThrow();
  });
});

// M0: the pipe. Core's recorded matches reproduce through the studio's engine.

import { describe, expect, test } from 'vitest';
import { variantHash } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import { Project } from '../src/project/project.ts';
import { byScenario, compiledOf, coreProject, recordedMatches, sampledMatches } from './helpers.ts';

const project = await Project.open(coreProject());

describe('parity with core\'s recorded matches', () => {
  const sampled = sampledMatches();
  test('the gate replays 461 of core\'s 720 records, some of every scenario', () => {
    expect(recordedMatches()).toHaveLength(720);
    expect(sampled).toHaveLength(461);
    expect(byScenario(sampled).map(([name]) => name)).toEqual(byScenario(recordedMatches()).map(([name]) => name));
    expect(byScenario(sampled)).toHaveLength(18);
  });

  test.each(byScenario(sampled))('%s reproduces every logHash', (_name, records) => {
    const compiled = compiledOf(project, records[0].ruleset, `@${records[0].scenario}`);
    for (const record of records) {
      const played = play(compiled, record.seed);
      expect(played.record.logHash, `seed ${record.seed}`).toBe(record.logHash);
      expect(played.record.version).toBe(record.version);
    }
  });
});

describe('the variant hash', () => {
  test('is 16 hex digits, the same for the same input, and changes with the core commit', async () => {
    const input = project.resolve('checkers', '@standard')!.input;
    const hash = await variantHash(input);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(await variantHash(structuredClone(input))).toBe(hash);
    expect(await variantHash(input, 'another-commit')).not.toBe(hash);
    expect(await variantHash({ ...input, bind: { red: 'random' } })).not.toBe(hash);
  });
});

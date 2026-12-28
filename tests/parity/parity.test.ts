// Every match core recorded, replayed. `npm run parity` runs this file once
// per core of the machine, and each run takes its share of the seeds, so that
// the long scenarios are spread evenly.

import { describe, expect, test } from 'vitest';
import { failed, runJob } from '../../src/analyze/metrics.ts';
import { Project } from '../../src/project/project.ts';
import { byScenario, compiledOf, coreProject, recordedMatches, type RecordedMatch } from '../helpers.ts';

const [share, shares] = [Number(process.env.PARITY_SHARE), Number(process.env.PARITY_SHARES)];
const project = await Project.open(coreProject());

/** Plays recorded matches of one scenario, and gives those whose log is not the one core recorded. */
function unlike(records: RecordedMatch[]): string[] {
  const { ruleset, scenario } = records[0];
  const compiled = compiledOf(project, ruleset, `@${scenario}`);
  return records.flatMap((record) => {
    const played = runJob(compiled, '', String(record.seed), null);
    if (failed(played)) return [`${ruleset}/${scenario} seed ${record.seed}: ${played.error}`];
    return played.logHash === record.logHash && played.version === record.version ? []
      : [`${ruleset}/${scenario} seed ${record.seed}: ${played.logHash} at ${played.version}, recorded ${record.logHash} at ${record.version}`];
  });
}

describe('parity with every match core recorded', () => {
  const recorded = recordedMatches();
  test('core ships 720 records', () => expect(recorded).toHaveLength(720));

  const mine = byScenario(recorded).map(([name, records]) => [name, records.filter((record) => Number(record.seed) % shares === share)] as const).filter(([, records]) => records.length > 0);
  test.each(mine)('%s', (_name, records) => expect(unlike(records)).toEqual([]));
});

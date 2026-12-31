// Every map of every document of every scenario core recorded, turned round
// one at a time, with seed 1 played to its end (`tests/map-order.ts`). Each
// run of `npm run parity` takes its share of the maps.

import { describe, expect, test } from 'vitest';
import { Project } from '../../src/project/project.ts';
import { byScenario, coreProject, recordedMatches } from '../helpers.ts';
import { unnamedOrders } from '../map-order.ts';

const [share, shares] = [Number(process.env.PARITY_SHARE), Number(process.env.PARITY_SHARES)];

describe('a map that core reads in order is part of the run\'s name, over whole matches', async () => {
  const project = await Project.open(coreProject());
  test.each(byScenario(recordedMatches()).map(([name]) => name))('%s', async (name) => {
    const [ruleset, scenario] = name.split('/');
    const { found } = await unnamedOrders(project.resolve(ruleset, `@${scenario}`)!.input, { pick: (index) => index % shares === share });
    expect(found).toEqual([]);
  });
});

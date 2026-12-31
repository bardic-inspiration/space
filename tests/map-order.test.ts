// The names of a run follow the order core reads (`docs/inspecting.md`,
// "Compiled once"): every map of every document of every scenario core
// recorded, turned round one at a time (`tests/map-order.ts`). Here a match
// is played to its first decisions, which is where a scenario's setup and
// its first turns are; `npm run parity` plays each to its end.

import { describe, expect, test } from 'vitest';
import { Project } from '../src/project/project.ts';
import { byScenario, coreProject, recordedMatches } from './helpers.ts';
import { unnamedOrders } from './map-order.ts';

describe('a map that core reads in order is part of the run\'s name', async () => {
  const project = await Project.open(coreProject());
  const tried = new WeakSet<object>();
  const scenarios = byScenario(recordedMatches()).map(([name]) => name);

  test('core records 18 scenarios', () => expect(scenarios).toHaveLength(18));

  test.each(scenarios)('%s', async (name) => {
    const [ruleset, scenario] = name.split('/');
    const { found, maps, tried: asked } = await unnamedOrders(project.resolve(ruleset, `@${scenario}`)!.input, { decisions: 8, tried });
    expect(found).toEqual([]);
    // The scenario and its maps are named with their keys sorted, so core is asked about each of theirs.
    expect(asked).toBeGreaterThan(5);
    expect(maps).toBeGreaterThanOrEqual(asked);
  });
});

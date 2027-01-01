// The names of a run follow the order core reads (`docs/inspecting.md`,
// "Compiled once"): every map of every document of every scenario core
// recorded, turned round one at a time (`tests/map-order.ts`). Here a match
// is played to its first decisions, which is where a scenario's setup and
// its first turns are; `npm run parity` plays each to its end.

import { describe, expect, test } from 'vitest';
import { compileRules, type RunInput } from '../src/engine/input.ts';
import { Project } from '../src/project/project.ts';
import { byScenario, coreProject, recordedMatches } from './helpers.ts';
import { unnamedOrders } from './map-order.ts';
import { builtCharacter, partyFight } from './party.ts';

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

  // No recorded scenario has an entrant, and an export is named with its keys sorted as a scenario is.
  test('a party of two built characters: no map of either export, or of the scenario with their slots, changes the match when turned', async () => {
    const worg = project.resolve('dnd-5e-2024', '@worg-vs-scout')!.input;
    const rules = compileRules(worg);
    const party: RunInput = { ...worg, scenario: partyFight(rules, worg), bind: {}, entrants: { hero: builtCharacter(rules, 'quickFighter'), ally: builtCharacter(rules, 'quickBarbarian') } };
    const { found, maps, tried: asked } = await unnamedOrders(party, { decisions: 8, tried });
    expect(found).toEqual([]);
    // Every map asked about kept the name: the exports' and the scenario's, and none of a rule document, which were tried above.
    expect(asked).toBe(maps);
    expect(asked).toBeGreaterThan(500);
  }, 600000);
});

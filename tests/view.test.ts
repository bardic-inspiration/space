// The state drawn for an agent is what core's `match.agentView` gives, at every
// decision of seed 1 of each ruleset.

import { expect, test } from 'vitest';
import { Match } from '../src/core.ts';
import { viewFor } from '../src/present/view.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

test.each(project.rulesets())('%s: the state drawn for the deciding agent equals match.agentView of it', (ruleset) => {
  const compiled = compiledOf(project, ruleset, project.variants(ruleset).find((variant) => variant.base)!.id);
  const match = new Match(compiled.registry, compiled.scenario, 1);
  const seats = compiled.seats();
  let decisions = 0;
  for (let decision = match.advance(); decision; decision = match.advance()) {
    const view = viewFor(compiled, match.state, decision.agent);
    const core = match.agentView(decision.agent);
    // `toEqual` over a whole state at every decision is slow; the text says where they part.
    const text = JSON.stringify(view);
    if (text !== JSON.stringify(core)) expect(view, `decision ${decisions}`).toEqual(core);
    decisions += 1;
    match.step(seats);
  }
  expect(decisions).toBeGreaterThan(0);
});

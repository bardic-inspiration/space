// An extension that adds what its ruleset doesn't mark `open`, through a
// pattern it uses (`docs/project.md`). Core refuses each thing added by name,
// and what a pattern added is shown at the `uses`.

import { expect, test } from 'vitest';
import { hasNode, lineOf, Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';
import { shutOut } from './sweep.ts';

const project = await Project.open(exampleProject());

test.each(project.rulesets())('%s: what a pattern adds and the ruleset has shut is shown at the `uses`', (ruleset) => {
  const { text, shown } = shutOut(project, ruleset);
  const uses = lineOf(text, ['uses']);
  // The pattern adds a signal, which no ruleset here opens to the pattern alone.
  expect(shown.map((error) => hasNode(text, error.path.split('.').slice(2)))).toContain(false);
  for (const error of shown) {
    expect(error.file).toContain('/extensions/probe.yaml');
    // What the extension writes itself has a line of its own. All the rest is the pattern's.
    const path = error.path.split('.').slice(2);
    expect([error.path, error.line]).toEqual([error.path, hasNode(text, path) ? lineOf(text, path) : uses]);
  }
});

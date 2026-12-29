// The table of rulesets in `docs/examples.md`, held to the folders under `examples/`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());
const docs = readFileSync(fileURLToPath(new URL('../docs/examples.md', import.meta.url)), 'utf8');

const names = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]).sort();
const listed = Object.fromEntries(docs.split('\n').filter((line) => /^\| `/.test(line)).map((line) => {
  const [ruleset, variants, looks, metrics] = line.split('|').slice(1, -1);
  return [names(ruleset)[0], { variants: names(variants), looks: names(looks), metrics: metrics.trim() === 'yes' }];
}));

test('the table lists every ruleset that has variants, a look or metrics, with what it has', () => {
  const held = project.rulesets().flatMap((ruleset) => {
    const variants = project.variants(ruleset).filter((variant) => !variant.base).map((variant) => variant.id).sort();
    const looks = project.under(`studio/presentation/${ruleset}`).map((path) => path.slice(path.lastIndexOf('/') + 1, -'.yaml'.length)).sort();
    const metrics = project.has(`studio/metrics/${ruleset}.yaml`);
    return variants.length || looks.length || metrics ? [[ruleset, { variants, looks, metrics }] as const] : [];
  });
  expect(listed).toEqual(Object.fromEntries(held));
});

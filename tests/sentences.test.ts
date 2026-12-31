// What a log row says (`docs/inspecting.md`).

import { expect, test } from 'vitest';
import type { GameEvent } from '../src/core.ts';
import { play } from '../src/engine/session.ts';
import { StateCache } from '../src/log/cursor.ts';
import { buildTree } from '../src/log/tree.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import { sentenceOf, textOf } from '../src/present/sentences.ts';
import { Project } from '../src/project/project.ts';
import { fill, parseTemplate, type Typed } from '../src/present/template.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

test('a write to a global map names the key written', async () => {
  const compiled = compiledOf(await Project.open(exampleProject()), 'checkers', '@standard');
  const { log } = play(compiled, 1);
  const write = log.find((entry) => entry.t === 'global' && entry.key !== undefined) as Extract<GameEvent, { t: 'global' }>;
  const cache = new StateCache(log);
  const sentence = sentenceOf(write, {
    registry: compiled.registry, presentation: bindPresentation(undefined, compiled),
    tree: buildTree(log, 1 + compiled.scenario.setup.length), stateAt: (count) => cache.at(count),
  });
  expect(textOf(sentence)).toBe(`set game.${write.field}.${write.key} ${write.value}`);
});

test('`{path | \'text\'}` writes the text for a missing value and an empty one, and the value when there is one', () => {
  const compiled = compiledOf(project, 'gin-rummy', '@to-100');
  const state = new StateCache([]).at(0);
  const parts = parseTemplate("barred: {card.face | 'no card'}; {name | \"nobody\"}; {flag ? 'yes'}");
  const said = (scope: Record<string, Typed>) => fill(parts, scope, compiled.registry, state);
  expect(said({})).toBe('barred: no card; nobody; ');
  // The face of a number that is no card is empty.
  expect(said({ card: { value: -1 }, name: { value: '' }, flag: { value: true } })).toBe('barred: no card; nobody; yes');
  expect(said({ card: { value: 42 }, name: { value: 'north' } })).toBe('barred: Q♥; north; ');
});

test('gin rummy, seed 1: every `barred` row that lifts the bar reads no card, and one that sets it names the card', () => {
  const compiled = compiledOf(project, 'gin-rummy', '@to-100');
  const { log } = play(compiled, 1);
  const cache = new StateCache(log);
  const ctx = {
    registry: compiled.registry, presentation: bindPresentation(project.doc<PresentationDoc>('studio/presentation/gin-rummy/default.yaml'), compiled),
    tree: buildTree(log, 1 + compiled.scenario.setup.length), stateAt: (count: number) => cache.at(count),
  };
  const rows = log.filter((entry) => entry.t === 'global' && entry.field === 'barred') as Extract<GameEvent, { t: 'global' }>[];
  const lifts = rows.filter((entry) => entry.value === -1);
  expect(lifts.length).toBeGreaterThan(20);
  expect(rows.length).toBeGreaterThan(lifts.length);
  for (const entry of rows) {
    const card = entry.value as number;
    const face = `${['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'][Math.floor(card / 4)]}${'♣♦♥♠'[card % 4]}`;
    expect(textOf(sentenceOf(entry, ctx))).toBe(`barred from discard: ${card === -1 ? 'no card' : face}`);
  }
});

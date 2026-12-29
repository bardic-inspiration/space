// What a log row says (`docs/inspecting.md`).

import { expect, test } from 'vitest';
import type { GameEvent } from '../src/core.ts';
import { play } from '../src/engine/session.ts';
import { StateCache } from '../src/log/cursor.ts';
import { buildTree } from '../src/log/tree.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import { sentenceOf, textOf } from '../src/present/sentences.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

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

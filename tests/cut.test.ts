// A board cut at a level (`docs/board.md`).

import { expect, test } from 'vitest';
import { cutAt, cutOf } from '../src/forms/relief.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

test('a level the map lacks cuts nothing, so no click gives a cell of it', async () => {
  const map = compiledOf(await Project.open(exampleProject()), 'dnd-5e-2024', '@worg-vs-scout').scenario.map!;
  expect(cutOf(cutAt(map, map.levels! - 1))?.level).toBe(map.levels! - 1);
  expect(cutAt(map, map.levels!)).toBe(map);
});

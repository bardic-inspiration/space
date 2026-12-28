// Where an error is shown (`docs/project.md`): each string of a ruleset, and of
// its modules, is broken in turn, and the line of every error that names it is
// compared with the line broken. A file for each mode lets them run side by
// side. D&D takes seconds to compile, so `project-layers.test.ts` breaks a few
// of its strings by name.

import { describe, expect, test } from 'vitest';
import { Project } from '../src/project/project.ts';
import { exampleProject } from './helpers.ts';
import { misplaced, type Mode } from './sweep.ts';

export async function errorLines(mode: Mode): Promise<void> {
  const project = await Project.open(exampleProject());
  describe(mode, () => {
    test.each(project.rulesets().filter((ruleset) => ruleset !== 'dnd-5e-2024'))('%s: every error is shown on its line, or at the `uses` that brought it in', (ruleset) => {
      const { errors, wrong } = misplaced(project, ruleset, mode);
      expect(errors).toBeGreaterThan(0);
      expect(wrong).toEqual([]);
    }, 300_000);
  });
}

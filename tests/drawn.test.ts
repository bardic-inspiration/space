// What the shipped looks put on the board and in its legend, over seed 1 of
// every scenario, at every tenth entry (`docs/examples.md`).

import { describe, expect, test } from 'vitest';
import { showType, type State } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import { legendOf, type BoundMap } from '../src/forms/map.ts';
import { StateCache } from '../src/log/cursor.ts';
import { bindPresentation, defaultInstruments, type Presentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { baseId, Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const project = await Project.open(exampleProject());

/** Kinds that have a place and that a ruleset's looks leave off the board on purpose, with why. */
const LEFT_OUT: Record<string, Record<string, string>> = {
  'dnd-5e-2024': {
    effect: 'a condition or a bonus on a creature: its one cell, `home`, is a place a prison spell remembers, and the creature is drawn where it is',
    ongoing: 'a spell in effect is not a thing that stands somewhere: what it does to the ground shows in the map\'s layers',
  },
};

/**
 * How close two colors of one legend may be, as their distance in OKLab times
 * 100. D&D's stairs (#c9722e) and raiders (#c2762c) were 1.5 apart, and the
 * closest pair told apart at a glance, monsters and ladder, is 8.9.
 */
const TOO_CLOSE = 8;

function oklab(hex: string): number[] {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const apart = (a: string, b: string) => Math.hypot(...oklab(a).map((value, index) => value - oklab(b)[index])) * 100;

/** Whether an entity has a place: a cell, or a list of them, that says more than the field's default. */
function placed(compiled: Compiled, entity: State['entities'][string]): boolean {
  return [...compiled.registry.kinds.get(entity.kind)!.fields.values()].some((field) => {
    const value = entity.fields[field.name];
    return ['cell', 'list<cell>'].includes(showType(field.type)) && value != null && !(Array.isArray(value) && value.length === 0)
      && JSON.stringify(value) !== JSON.stringify(field.default);
  });
}

/** The legend's entries, as the board lists them: the colors its pieces are told apart by, then the ground's. */
function legend(presentation: Presentation, state: State): [string, string][] {
  const frame = presentation.frame(state);
  const sides = presentation.components.flatMap(({ bound }) => {
    const by = bound.doc.color;
    if (!by || typeof by === 'string') return [];
    const values = new Set(Object.values(state.entities).filter((entity) => entity.kind === bound.of).map((entity) => entity.fields[by.by]));
    return [...values].map((value): [string, string] => [String(value), frame.colorBy(by.by, value)]);
  });
  const ground = presentation.container && frame.map ? legendOf(presentation.container.bound as BoundMap, frame.map) : [];
  return [...sides, ...ground.map(({ layer, value, look }): [string, string] => [`${layer} ${value}`, look.color])];
}

const looks = project.rulesets().flatMap((ruleset) => project.under(`studio/presentation/${ruleset}`).map((path) => ({ ruleset, path })));

describe.each(looks)('$path', ({ ruleset, path }) => {
  const doc = project.doc<PresentationDoc>(path)!;
  const left = LEFT_OUT[ruleset] ?? {};
  const scenarios = project.ids(ruleset, undefined, 'scenarios');

  test('draws every kind that no look at all would, or says why not', () => {
    const compiled = compiledOf(project, ruleset, baseId(scenarios[0]));
    const drawn = Object.values(doc.instruments ?? defaultInstruments(compiled.registry)).map((instrument) => instrument.of);
    const unlooked = Object.values(defaultInstruments(compiled.registry)).flatMap((instrument) => instrument.of ?? []);
    expect(unlooked.filter((kind) => !drawn.includes(kind) && !(kind in left))).toEqual([]);
  });

  test('draws what has a place, and tells the colors of its legend apart', () => {
    const missing = new Set<string>();
    const close = new Set<string>();
    for (const scenario of scenarios) {
      const compiled = compiledOf(project, ruleset, baseId(scenario));
      const presentation = bindPresentation(doc, compiled);
      const { log } = play(compiled, 1);
      const cache = new StateCache(log);
      for (let count = 10; count <= log.length; count += 10) {
        const state = cache.at(count);
        const there = Object.entries(state.entities).filter(([, entity]) => placed(compiled, entity) && !(entity.kind in left));
        // A look with nothing to place is not laid out: a card table's waits for its globals.
        if (there.length > 0) {
          const drawn = new Set(presentation.layout(state).flatMap(({ items }) => items.map((item) => item.entity)));
          for (const [id, entity] of there) if (!drawn.has(id)) missing.add(`${entity.kind} in ${scenario}`);
        }
        const entries = legend(presentation, state);
        for (const [index, [name, color]] of entries.entries()) {
          for (const [other, its] of entries.slice(index + 1)) if (apart(color, its) < TOO_CLOSE) close.add(`${name} ${color} and ${other} ${its} in ${scenario}`);
        }
      }
    }
    expect([...missing]).toEqual([]);
    expect([...close]).toEqual([]);
  });
});

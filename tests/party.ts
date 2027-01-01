// Two characters built under D&D's own rules, and a fight with a slot for each
// (`docs/workers.md`): what a host that imports a proven build gives the engine.
// A character is core's export of a build that has ended, so it carries its proof.

import { Match, exportEntities, loadScenario, type ExportDoc } from '../src/core.ts';
import type { Rules, RunInput } from '../src/engine/input.ts';

/** A level 1 character of a class's quick build, as core exports it when the build has ended. */
export function builtCharacter({ registry, content }: Pick<Rules, 'registry' | 'content'>, preset: string): ExportDoc {
  const doc = {
    format: 4, scenario: { id: 'creation' }, ruleset: { id: registry.id, version: registry.version }, seats: { player: {}, referee: { referee: true } },
    space: { width: 4, height: 4, levels: 2 }, end: [], limits: { maxDecisions: 2000 }, build: true,
    entities: [{ id: 'armory', from: 'armory' }, { id: 'hero', from: 'new-character', fields: { seat: 'player', side: 'heroes', pos: [0, 0, 0], startLevel: 1 } }],
  };
  const match = new Match(registry, loadScenario(registry, doc, { content }), 1);
  let taken = false;
  for (let decision = match.advance(); decision; decision = match.advance()) {
    const quick: number = taken ? -1 : decision.options.findIndex((option) => option.intent === preset);
    taken ||= quick >= 0;
    // Otherwise an Orc acolyte who stops shopping and takes fixed Hit Points, as core's own tests build one.
    match.submit(quick >= 0 ? quick : Math.max(0, decision.options.findIndex((option) => option.intent === 'doneShopping' || option.intent === 'fixedHitPoints'
      || option.params.species === 'orc' || option.params.background === 'acolyte')));
  }
  if (!taken) throw new Error(`the build never offered ${preset}`);
  return JSON.parse(JSON.stringify(exportEntities(match, ['hero']))) as ExportDoc;
}

/** The worg's fight, with a slot for each of two adventurers in the scout's place. */
export function partyFight({ registry }: Pick<Rules, 'registry'>, worg: RunInput) {
  return {
    format: 4, scenario: { id: 'worg-vs-party', title: 'Worg against a party' }, ruleset: { id: registry.id, version: registry.version },
    seats: { wild: { behavior: 'hunter' }, hero: { behavior: 'skirmisher' }, ally: { behavior: 'skirmisher' }, referee: { referee: true } },
    space: { width: 24, height: 12, levels: 2 },
    slots: {
      hero: { kind: 'creature', fields: { seat: 'hero', side: 'adventurers', pos: [20, 6, 0] } },
      ally: { kind: 'creature', fields: { seat: 'ally', side: 'adventurers', pos: [20, 4, 0] } },
    },
    entities: [{ id: 'worg', from: 'worg', fields: { seat: 'wild', side: 'monsters', pos: [2, 6, 0] } }],
    end: (worg.scenario as { end: unknown }).end,
  };
}

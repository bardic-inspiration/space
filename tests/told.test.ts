// What agents are told, in the log and the inspector (`docs/inspecting.md`).

import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { replay, type GameEvent } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import { StateCache } from '../src/log/cursor.ts';
import { isTold, toldOf, worthReading, type ToldReport } from '../src/log/told.ts';
import { buildTree, flatten, rowOf } from '../src/log/tree.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import { sentenceOf, textOf, type SentenceContext } from '../src/present/sentences.ts';
import type { InlineNode, PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, EXAMPLES_ROOT, exampleProject, recordedMatches } from './helpers.ts';

const project = await Project.open(exampleProject());
const scenarios = [...new Set(recordedMatches().map((record) => `${record.ruleset}/${record.scenario}`))];

const lookOf = (ruleset: string): PresentationDoc | undefined => {
  const path = `${EXAMPLES_ROOT}studio/presentation/${ruleset}/default.yaml`;
  return existsSync(path) ? (parse(readFileSync(path, 'utf8')) as PresentationDoc) : undefined;
};

/** A scenario's seed 1, and what a row's sentence is made from. */
function watch(name: string, doc?: PresentationDoc) {
  const [ruleset, scenario] = name.split('/');
  const compiled: Compiled = compiledOf(project, ruleset, `@${scenario}`);
  const { log } = play(compiled, 1);
  const cache = new StateCache(log);
  const tree = buildTree(log, 1 + compiled.scenario.setup.length);
  const context: SentenceContext = { registry: compiled.registry, presentation: bindPresentation(doc ?? lookOf(ruleset), compiled), tree, stateAt: (count) => cache.at(count) };
  return { compiled, log, cache, tree, context };
}

const names = (nodes: InlineNode[]): string[] => nodes.flatMap((node) => (typeof node === 'string' || node.class !== 'i-field' ? [] : [textOf([node])]));

test('there are 18 scenarios', () => expect(scenarios).toHaveLength(18));

describe.each(scenarios)('seed 1 of %s', (name) => {
  test('has a sentence for every entry, and each `observe` names the fields that differ from what was held', () => {
    const { compiled, log, cache, context } = watch(name);
    for (const entry of log) {
      const nodes = sentenceOf(entry, context);
      const text = textOf(nodes);
      expect(text, `entry ${entry.seq}`).not.toMatch(/^$|undefined|\[object/);
      // A look words the rest; these three are Space's own unless it does.
      if (entry.t !== 'observe' || context.presentation.sentences.observe.has(entry.report)) continue;
      const held = cache.at(entry.seq).experience[entry.agent]?.[entry.report]?.[entry.key]?.current?.fields;
      const now = cache.at(entry.seq + 1).experience[entry.agent][entry.report][entry.key].current!.fields;
      const differ = [...compiled.registry.reports.get(entry.report)!.fields.keys()].filter((field) => !held || JSON.stringify(held[field]) !== JSON.stringify(now[field]));
      expect(names(nodes).sort(), `entry ${entry.seq}: ${text}`).toEqual(differ.sort());
    }
  });
});

const dnd = watch('dnd-5e-2024/sunken-crypt', { format: 1, presentation: { ruleset: 'dnd-5e-2024' } });
const first = <T extends GameEvent['t']>(t: T) => dnd.log.find((entry) => entry.t === t) as Extract<GameEvent, { t: T }>;

describe('the wording of what agents are told', () => {
  test('is the agent, the report and its fields', () => {
    const dice = dnd.log.find((entry) => entry.t === 'observe' && entry.report === 'dice')!;
    expect(textOf(sentenceOf(dice, dnd.context))).toMatch(/^.+ is told dice: test \w+, .*total -?\d+/);
    expect(textOf(sentenceOf(first('withdraw'), dnd.context))).toMatch(/^.+ no longer holds \w+/);
    expect(textOf(sentenceOf(first('memory'), dnd.context))).toMatch(/^.+ forgets \w+/);
  });

  test('can be a look\'s own, by report type, for each of the three entries', () => {
    const entries = [first('observe'), first('withdraw'), first('memory')];
    const [observe, withdraw, memory] = entries;
    const worded = bindPresentation({
      format: 1, presentation: { ruleset: 'dnd-5e-2024' },
      sentences: {
        observe: { [observe.report]: 'seen: {report}' }, withdraw: { [withdraw.report]: 'gone: {report}' }, memory: { [memory.report]: '{op}: {report}' },
      },
    }, dnd.compiled);
    expect(worded.issues).toEqual([]);
    expect(entries.map((entry) => textOf(sentenceOf(entry, { ...dnd.context, presentation: worded })))).toEqual([
      `seen: ${observe.report}`, `gone: ${withdraw.report}`, `forget: ${memory.report}`,
    ]);
  });

  test('refuses an unknown report type as an issue', () => {
    const bad = bindPresentation({ format: 1, presentation: { ruleset: 'dnd-5e-2024' }, sentences: { observe: { gossip: 'x' }, withdraw: { gossip: 'x' }, memory: { gossip: 'x' } } }, dnd.compiled);
    expect(bad.issues.map((issue) => issue.path)).toEqual(['sentences.observe.gossip', 'sentences.withdraw.gossip', 'sentences.memory.gossip']);
  });
});

describe('the log with what agents are told left out', () => {
  const opened = new Set(['setup']);
  const all = flatten(dnd.tree, new Set(), opened);
  const rows = flatten(dnd.tree, new Set(), opened, isTold);

  test('has a row for every other entry and none for these', () => {
    expect(rows.filter((row) => row.node.entry && isTold(row.node.entry))).toEqual([]);
    expect(rows).toHaveLength(all.length - dnd.log.filter(isTold).length);
  });

  test('marks the row before a hidden one', () => {
    for (const entry of dnd.log.filter(isTold)) {
      let before = entry.seq - 1;
      while (isTold(dnd.log[before])) before -= 1;
      expect(rowOf(dnd.tree, rows, entry.seq, isTold), `entry ${entry.seq}`).toBe(rowOf(dnd.tree, rows, before, isTold));
      expect(rowOf(dnd.tree, rows, entry.seq, isTold)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('what an agent is told, at the cursor', () => {
  const { compiled, log, cache } = dnd;
  const decisions = log.flatMap((entry) => (entry.t === 'intent' && entry.of !== undefined ? [entry] : []));
  const byType = (reports: ToldReport[]) => reports.reduce<Record<string, { key: string; fields: unknown }[]>>(
    (found, { type, key, fields }) => ({ ...found, [type]: [...found[type] ?? [], { key, fields }] }), {});
  const held = (evidence: Record<string, readonly unknown[]>) => Object.fromEntries(Object.entries(evidence).filter(([, reports]) => reports.length > 0));

  test.each([0.1, 0.5, 0.9])('is what the match itself says the agent experiences, %s of the way through', (share) => {
    const { seq, agent } = decisions[Math.floor(decisions.length * share)];
    const experience = replay(compiled.registry, compiled.scenario, log, { until: seq }).experience(agent);
    const told = toldOf(compiled.registry, cache.at(seq), cache.at(seq - 1), agent);
    expect(told.reports.length).toBeGreaterThan(0);
    expect(told.recall.length).toBeGreaterThan(0);
    expect(byType(told.reports)).toEqual(held(experience.reports));
    expect(byType(told.recall)).toEqual(held(experience.recall));
  });

  test('marks the reports the last entry changed, and no other', () => {
    const entry = log.find((found) => found.t === 'observe' && cache.at(found.seq).experience[found.agent]?.[found.report]?.[found.key] === undefined) as Extract<GameEvent, { t: 'observe' }>;
    const told = toldOf(compiled.registry, cache.at(entry.seq + 1), cache.at(entry.seq), entry.agent);
    expect(told.reports.filter((report) => report.changed).map(({ type, key }) => [type, key])).toEqual([[entry.report, entry.key]]);
  });
});

test('a D&D creature\'s fields worth reading are those away from their default and those just changed', () => {
  const { compiled, log, cache } = dnd;
  const registry = compiled.registry;
  const kind = registry.kinds.get('creature')!;
  const hit = log.find((entry) => entry.t === 'set' && entry.field === 'hp' && entry.seq > 1 + compiled.scenario.setup.length) as Extract<GameEvent, { t: 'set' }>;
  const fields = worthReading(kind, cache.at(hit.seq + 1).entities[hit.id], cache.at(hit.seq).entities[hit.id]);
  expect(fields.length).toBeGreaterThan(400);
  const worth = fields.filter((field) => field.worth);
  expect(worth.length).toBeLessThan(100);
  expect(worth.map((field) => field.name)).toContain('hp');
  expect(fields.filter((field) => field.changed).map((field) => field.name)).toEqual(['hp']);
  for (const { name, value, worth: listed } of fields) {
    const fallback = kind.fields.get(name)!.default;
    expect(listed, name).toBe(name === 'hp' || fallback === undefined || JSON.stringify(fallback) !== JSON.stringify(value));
  }
});

// The reports of each card game that hold cards, and the field that does.
const CARD_REPORTS: [string, Record<string, string>][] = [
  ['holdem/four-handed', { hole: 'cards', board: 'cards', hands: 'cards' }],
  ['seven-card-stud/six-handed', { down: 'cards', dead: 'cards', hands: 'cards' }],
  ['spades/partnership', { hand: 'cards', trick: 'cards' }],
  ['gin-rummy/to-100', { hand: 'cards', theirs: 'card', layout: 'cards' }],
];
const cardFace = (card: number) => `${['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'][Math.floor(card / 4)]}${'♣♦♥♠'[card % 4]}`;

describe.each(CARD_REPORTS)('%s: a report that holds cards', (name, reports) => {
  const told = (entry: GameEvent) => entry.t === 'observe' && entry.report in reports;

  test('reads them by rank and suit in its Told row, and the look says which field the inspector draws as cards', () => {
    const { log, cache, context } = watch(name);
    expect(Object.fromEntries([...context.presentation.told].map(([report, fields]) => [report, [...fields].join()]))).toEqual(reports);
    expect(context.presentation.issues).toEqual([]);
    const seen = new Set<string>();
    for (const entry of log.filter(told) as Extract<GameEvent, { t: 'observe' }>[]) {
      const cards = [cache.at(entry.seq + 1).experience[entry.agent][entry.report][entry.key].current!.fields[reports[entry.report]]].flat() as number[];
      const said = textOf(sentenceOf(entry, context));
      expect(said, `entry ${entry.seq}`).toContain(cards.map(cardFace).join(' '));
      // The gin hand's deadwood and what is left of it are numbers still.
      expect(said.replace(/, deadwood \d+, left [\d, none]+$/, '').replace(/trick \d+/, ''), `entry ${entry.seq}`).not.toMatch(/\d(?![♣♦♥♠0])/);
      seen.add(entry.report);
      const drawn = context.presentation.inlineTold(entry.report, reports[entry.report], cards);
      // A hand played out holds none, and is listed as any empty value.
      expect(drawn && textOf([drawn]), `entry ${entry.seq}`).toBe(cards.length > 0 ? cards.map(cardFace).join('') : null);
      expect(context.presentation.inlineTold(entry.report, 'deadwood', 12)).toBeNull();
    }
    // Seed 1 of gin rummy has no knock that offers a choice of layouts.
    expect([...seen].sort()).toEqual(Object.keys(reports).filter((report) => report !== 'layout').sort());
  });

  test('keeps its number with no look', () => {
    const { log, cache, context } = watch(name, { format: 1, presentation: { ruleset: name.split('/')[0] } });
    expect(context.presentation.told.size).toBe(0);
    const entry = log.find(told) as Extract<GameEvent, { t: 'observe' }>;
    const cards = [cache.at(entry.seq + 1).experience[entry.agent][entry.report][entry.key].current!.fields[reports[entry.report]]].flat() as number[];
    expect(textOf(sentenceOf(entry, context))).toContain(`${reports[entry.report]} ${cards.join(', ')}`);
    expect(context.presentation.inlineTold(entry.report, reports[entry.report], cards)).toBeNull();
  });
});

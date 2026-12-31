// The looks and metrics that ship (`docs/examples.md`).

import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { compileMetrics, measure, type MetricsDoc } from '../src/analyze/metrics.ts';
import { hashLog, type GameEvent } from '../src/core.ts';
import { play, type Played } from '../src/engine/session.ts';
import { lookOf, type BoundMap } from '../src/forms/map.ts';
import { mix } from '../src/forms/form.ts';
import { StateCache } from '../src/log/cursor.ts';
import { effectsAt, type Effect } from '../src/present/effects.ts';
import { bindPresentation, type Presentation } from '../src/present/presentation.ts';
import { pathsOf } from '../src/present/template.ts';
import type { PresentationDoc, SentenceGroup } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import type { Compiled } from '../src/engine/input.ts';
import { compiledOf, EXAMPLES_ROOT, exampleProject, recordedMatches } from './helpers.ts';
// Read by path below, because Vitest empties an imported stylesheet; imported so that a change to it runs this file.
import '../src/ui/styles.css';

const project = await Project.open(exampleProject());
const read = <T>(path: string): T => parse(readFileSync(`${EXAMPLES_ROOT}studio/${path}`, 'utf8')) as T;
const yamlIn = (dir: string): string[] => readdirSync(`${EXAMPLES_ROOT}studio/${dir}`).filter((name) => name.endsWith('.yaml'));
const looks = readdirSync(`${EXAMPLES_ROOT}studio/presentation`).flatMap((ruleset) => yamlIn(`presentation/${ruleset}`).map((file) => `presentation/${ruleset}/${file}`));
const metricFiles = yamlIn('metrics').map((file) => `metrics/${file}`);

/** Every variant and scenario of a ruleset, compiled. */
const variantsOf = (ruleset: string): Compiled[] => project.variants(ruleset).map((variant) => compiledOf(project, ruleset, variant.id));

describe('every shipped look and metrics file', () => {
  test('is found', () => {
    expect(looks).toEqual(expect.arrayContaining(['presentation/dnd-5e-2024/default.yaml', 'presentation/pathfinder-2e-slice/default.yaml']));
    expect(metricFiles).toEqual(expect.arrayContaining(['metrics/dnd-5e-2024.yaml', 'metrics/pathfinder-2e-slice.yaml']));
  });

  test.each(looks)('%s binds to its ruleset with no issue', (path) => {
    const doc = read<PresentationDoc>(path);
    for (const compiled of variantsOf(doc.presentation.ruleset)) expect(bindPresentation(doc, compiled).issues).toEqual([]);
  });

  test.each(metricFiles)('%s binds to its ruleset with no issue', (path) => {
    for (const compiled of variantsOf(path.slice('metrics/'.length, -'.yaml'.length))) {
      expect(compileMetrics(compiled, read<MetricsDoc>(path)).issues).toEqual([]);
    }
  });
});

const RULESETS = ['dnd-5e-2024', 'pathfinder-2e-slice'] as const;
type Ruleset = (typeof RULESETS)[number];
const SEEDS = [1, 2, 3];

/**
 * Signals that only wire rules together, so that the log may keep their fields.
 * Each is a point for a reaction to step in, or says again what another entry
 * says.
 */
const WIRES: Record<Ruleset, Record<string, string>> = {
  'dnd-5e-2024': {
    'attack.prepare': 'lets a reaction change an attack before its roll',
    'attack.aimed': 'lets a reaction change the target before the roll',
    'attack.landing': 'lets a reaction turn a hit into a miss',
    'attack.struck': 'lets a reaction have something else take the hit',
    'attack.dealt': 'says `attack.hit` again, once its damage is dealt',
    'attack.over': 'says an attack is finished, for the features that follow one',
    'blow.bracing': 'lets a reaction reduce damage',
    'blow.dealing': 'lets a reaction add damage',
    'creature.stepping': 'lets a reaction bar a step',
    'creature.told': 'lets a module tell a creature what it can know now',
    'd20.prepare': 'lets a reaction change a roll before it is made',
    'damage.rolled': 'lets a reaction replace a damage total',
    'hp.dropping': 'lets a reaction keep a creature above 0 Hit Points',
    'cover.sheltering': 'lets a reaction raise cover before a saving throw',
    'body.changed': 'has a creature told of its own state',
    'size.changed': 'has sizes looked at again',
    'save.asked': 'lets a module tell a creature of a saving throw it is about to make',
    'weapon.gripped': 'lets a reaction choose the ability an attack uses',
    'weapon.striking': 'lets a reaction change what an attack uses',
    'wound.incoming': 'lets a reaction change damage before it lands',
    'spell.choosing': 'has a reaction name the effect chosen',
    'spell.lending': 'has lent spells offered',
    'spell.sourced': 'gives a lent casting its numbers',
    'spell.drawn': 'takes the cost of a lent casting',
    'spell.done': 'ends a lent casting',
    'spell.finished': 'clears what a shaped casting chose',
    'spell.reaching': 'lets a reaction stop a spell at a ward',
    'spell.shaping': 'lets a reaction spare or hinder targets',
  },
  'pathfinder-2e-slice': {
    'wound.incoming': 'lets a reaction change damage before it lands',
  },
};

interface Match {
  ruleset: Ruleset;
  scenario: string;
  seed: number;
  compiled: Compiled;
  played: Played;
}

/** Seeds 1 to 3 of every scenario of the two rulesets, played once for the tests below. About a minute. */
let matches: Match[] = [];
beforeAll(() => {
  const scenarios = new Set(recordedMatches().filter((record) => (RULESETS as readonly string[]).includes(record.ruleset)).map((record) => `${record.ruleset}/${record.scenario}`));
  matches = [...scenarios].flatMap((name) => {
    const [ruleset, scenario] = name.split('/') as [Ruleset, string];
    const compiled = compiledOf(project, ruleset, `@${scenario}`);
    return SEEDS.map((seed) => ({ ruleset, scenario, seed, compiled, played: play(compiled, seed) }));
  });
}, 600_000);

const lookFor = (ruleset: Ruleset, compiled: Compiled): Presentation =>
  bindPresentation(read<PresentationDoc>(`presentation/${ruleset}/default.yaml`), compiled);
const match = (scenario: string, seed = 1) => matches.find((found) => found.scenario === scenario && found.seed === seed)!;

test('the matches looked at are seeds 1 to 3 of eight scenarios, and seed 1 is core\'s', async () => {
  expect(matches).toHaveLength(8 * SEEDS.length);
  for (const { ruleset, scenario, played } of matches.filter((found) => found.seed === 1)) {
    const record = recordedMatches().find((found) => found.ruleset === ruleset && found.scenario === scenario && found.seed === '1')!;
    expect(await hashLog(played.log)).toBe(record.logHash);
  }
});

describe.each(RULESETS)('the log of %s', (ruleset) => {
  const entries = () => matches.filter((found) => found.ruleset === ruleset).flatMap((found) => found.played.log);
  const look = () => lookFor(ruleset, match(ruleset === 'dnd-5e-2024' ? 'sunken-crypt' : 'roadside').compiled);

  test('has a sentence for every intent chosen', () => {
    const sentences = look().sentences.intent;
    const chosen = new Set(entries().flatMap((entry) => (entry.t === 'intent' ? [entry.intent] : [])));
    expect([...chosen].filter((name) => !sentences.has(name))).toEqual([]);
  });

  test('has a sentence for every signal emitted ten times or more, but those that only wire rules', () => {
    const { sentences, registry } = look();
    const times = new Map<string, number>();
    for (const entry of entries()) if (entry.t === 'signal') times.set(entry.name, (times.get(entry.name) ?? 0) + 1);
    const wires = WIRES[ruleset];
    expect([...times].filter(([name, count]) => count >= 10 && !sentences.signal.has(name) && !(name in wires)).map(([name]) => name)).toEqual([]);
    expect(Object.keys(wires).filter((name) => !registry.signals.has(name) || sentences.signal.has(name))).toEqual([]);
  });

  test('fills every sentence from fields its entry has', () => {
    const { sentences, registry } = look();
    const members = (group: SentenceGroup, key: string) => (group === 'intent' ? registry.intents.get(key)!.params.map((param) => param.name) : [...registry.signals.get(key)!.params.keys()]);
    const unknown = (['intent', 'signal'] as const).flatMap((group) => [...sentences[group]].flatMap(([key, sentence]) => pathsOf(sentence.text)
      .filter(([head, member]) => !(head === 'agent' || (['params', 'args'].includes(head) && members(group, key).includes(member))))
      .map((path) => `${group}.${key}: ${path.join('.')}`)));
    expect(unknown).toEqual([]);
  });
});

/** The effects the board draws once the entry at `seq` is applied, with every creature where its token is. */
function drawn({ ruleset, compiled, played }: Match, seq: number): Effect[] {
  const look = lookFor(ruleset, compiled);
  const cache = new StateCache(played.log);
  const state = cache.at(seq + 1);
  const points = new Map(look.layout(state).flatMap(({ items }) => items.map((item) => [item.entity, item.point] as const)));
  return effectsAt(look, cache, seq + 1, (id) => points.get(id) ?? null);
}
const signalAt = (found: Match, name: string) => found.played.log.find((entry) => entry.t === 'signal' && entry.name === name) as Extract<GameEvent, { t: 'signal' }>;

describe('effects', () => {
  test.each([
    ['a hit', 'attack.hit', 'line', '#d34f32'],
    ['a miss', 'attack.miss', 'line', '#73859c'],
    ['a spell with a target', 'spell.aimed', 'line', '#8a5bc4'],
    ['a spell on an area', 'spell.swept', 'line', '#d9822b'],
    ['a creature caught in an area', 'spell.caught', 'entity', '#d9822b'],
    ['a saving throw', 'save.rolled', 'entity', '#c9a227'],
  ])('%s draws at the first `%s` of devils-court seed 1', (_, name, kind, color) => {
    const court = match('devils-court');
    expect(drawn(court, signalAt(court, name).seq)).toContainEqual(expect.objectContaining({ kind, color }));
  });

  test.each([['a loss of Hit Points', 'hp.lose'], ['a check', 'check.made']])('%s draws at the first `%s` of roadside seed 1', (_, name) => {
    const road = match('roadside');
    expect(drawn(road, signalAt(road, name).seq)).toContainEqual(expect.objectContaining({ kind: 'entity' }));
  });
});

describe.each([['dnd-5e-2024', 'devils-court'], ['pathfinder-2e-slice', 'roadside']] as const)('a creature of %s', (ruleset, scenario) => {
  test('has an HP bar that follows it through a loss and back on rewind', () => {
    const { compiled, played } = match(scenario);
    const look = lookFor(ruleset, compiled);
    const cache = new StateCache(played.log);
    const loss = played.log.find((entry) => entry.t === 'set' && entry.field === 'hp' && entry.seq > compiled.scenario.setup.length
      && (entry.value as number) < (cache.at(entry.seq).entities[entry.id].fields.hp as number)) as Extract<GameEvent, { t: 'set' }>;
    const bar = (count: number) => look.tracked(cache.at(count), loss.id).find((row) => row.label === 'HP')!.fraction!;
    const before = bar(loss.seq);
    expect(bar(loss.seq + 1)).toBeLessThan(before);
    expect(bar(played.log.length)).toBeDefined();
    expect(bar(loss.seq)).toBe(before);
  });

  test('is dimmed once it is out of the fight, and not before', () => {
    const { compiled, played } = match(scenario);
    const look = lookFor(ruleset, compiled);
    const cache = new StateCache(played.log);
    const fallen = signalAt(match(scenario), 'hp.empty').args.target as string;
    const token = (count: number) => look.layout(cache.at(count)).flatMap(({ items }) => items).find((item) => item.entity === fallen)!;
    expect(token(compiled.scenario.setup.length + 1).dim).toBe(false);
    const fell = played.log.findIndex((entry) => entry.t === 'set' && entry.id === fallen && (entry.field === 'defeated' && entry.value === true || entry.field === 'hp' && entry.value === 0));
    // The entries that take it out follow the one that emptied its Hit Points.
    expect(played.log.slice(fell).some((_, index) => token(fell + index + 1)?.dim)).toBe(true);
  });
});

describe('D&D\'s layers', () => {
  const LAYERS: [string, string | number][] = [
    ['terrain', 'difficult'], ['terrain', 'stairs'], ['terrain', 'ladder'], ['terrain', 'water'], ['terrain', 'bars'],
    ['low', 3], ['obscure', 'light'], ['obscure', 'heavy'], ['light', 'dim'], ['light', 'dark'], ['ice', 'true'],
  ];
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const planes = [...css.matchAll(/--plane: (#[0-9a-f]{6})/g)].map((found) => found[1]);
  const distance = (a: string, b: string) => Math.hypot(...[1, 3, 5].map((at) => parseInt(a.slice(at, at + 2), 16) - parseInt(b.slice(at, at + 2), 16)));

  test('are read in two themes', () => expect(planes).toHaveLength(2));

  test.each(planes)('have looks that differ from each other on a plane of %s', (plane) => {
    const compiled = compiledOf(project, 'dnd-5e-2024', '@sunken-crypt');
    const { container } = lookFor('dnd-5e-2024', compiled);
    const bound = container!.bound as BoundMap;
    const shown = LAYERS.map(([name, value]) => {
      const look = lookOf(bound.layers.find((layer) => layer.name === name)!, value)!;
      // As `reliefdraw.ts` colors a floor: a patterned one is washed out under its lines.
      return { name: `${name} ${value}`, pattern: look.pattern, color: look.pattern ? mix(look.color.toLowerCase(), plane, 0.65) : look.color.toLowerCase() };
    });
    const alike = shown.flatMap((a, i) => shown.slice(i + 1).filter((b) => a.pattern === b.pattern && distance(a.color, b.color) < 24).map((b) => `${a.name} / ${b.name}`));
    expect(alike).toEqual([]);
  });
});

describe.each(RULESETS)('the metrics of %s', (ruleset) => {
  test('give a value for every match, and where creatures fell as a heatmap', () => {
    const doc = read<MetricsDoc>(`metrics/${ruleset}.yaml`);
    let fallen = 0;
    for (const found of matches.filter((one) => one.ruleset === ruleset)) {
      const { metrics, cells, errors } = measure(found.compiled, compileMetrics(found.compiled, doc), found.played.log);
      const name = `${found.scenario} ${found.seed}`;
      expect(errors, name).toBeUndefined();
      for (const metric of Object.keys(doc.metrics).filter((key) => doc.metrics[key].fold !== 'cells')) expect(metrics[metric], `${name} ${metric}`).toEqual(expect.any(Number));
      fallen += Object.values(cells.deaths).reduce((sum, count) => sum + count, 0);
    }
    expect(fallen).toBeGreaterThan(0);
  });
});

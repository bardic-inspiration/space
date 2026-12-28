import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, test } from 'vitest';
import type { GameEvent } from '../src/core.ts';
import { compileInput, variantHash } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import { StateCache } from '../src/log/cursor.ts';
import { effectsAt, geometry } from '../src/present/effects.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import type { BoardPoint, PresentationDoc } from '../src/present/types.ts';
import { Project } from '../src/project/project.ts';
import { checkDoc } from '../src/project/schemas.ts';
import { exampleProject, flightRules } from './helpers.ts';

const files = exampleProject();
const project = await Project.open(files);
const ruleset = 'dnd-5e-2024';
const path = `studio/presentation/${ruleset}/default.yaml`;
const doc = project.doc<PresentationDoc>(path)!;
const input = project.resolve(ruleset, '@pack-ambush')!.input;
const pack = compileInput(input);
const { log, record } = play(pack, 1);
const cache = new StateCache(log);

test('the bundled bar reads current and derived values at the cursor, including on rewind', () => {
  const look = bindPresentation(doc, pack);
  const hp = (cursor: number) => look.tracked(cache.at(cursor), 'wolf-a');
  expect(hp(292)).toMatchObject([{ label: 'HP', text: '11 / 11', fraction: 1, always: false }]);
  expect(hp(293)).toMatchObject([{ text: '2 / 11', fraction: 2 / 11 }]);
  expect(hp(292)[0].fraction).toBe(1);
  expect(bindPresentation(undefined, pack).tracked(cache.at(293), 'wolf-a')).toEqual([]);
});

test('entity lists replace scenario lists and defaults. Invalid and zero maxima leave readable text', () => {
  const custom: PresentationDoc = { ...doc, tracked: { creature: {
    default: [{ label: 'Score', value: 10 }],
    scenarios: { 'pack-ambush': [
      { label: 'Name', value: 'self.name', always: true },
      { label: 'Ratio', value: 'double(self.hp) / double(self.hpMax)', display: 'bar' },
    ] },
    entities: { scout: [
      { label: 'Zero', value: 7, max: 0, display: 'bar' },
      { label: 'Missing', value: 'self.absent' },
      { label: 'No max', value: 5, max: 'self.absent', display: 'bar' },
    ], guard: [] },
  } } };
  expect(checkDoc('presentation', custom)).toEqual([]);
  const look = bindPresentation(custom, pack);
  expect(look.issues.map((i) => i.path)).toEqual(['tracked.creature.entities.scout.1.value', 'tracked.creature.entities.scout.2.max']);
  const state = cache.at(293);
  expect(look.tracked(state, 'wolf-a')).toMatchObject([{ text: 'Wolf', always: true }, { fraction: 2 / 11 }]);
  expect(look.tracked(state, 'guard')).toEqual([]);
  expect(look.tracked(state, 'scout').map((field) => [field.text, field.fraction])).toEqual([['7', undefined], ['—', undefined], ['5', undefined]]);
});

test('INV-1: reopening with a look, removing just the override, then removing the file preserves hash and match', async () => {
  const hash = await variantHash(input);
  const copy = exampleProject();
  const spec = readFileSync(new URL('../docs/studio.md', import.meta.url), 'utf8');
  const yaml = spec.split('## Tracked values and signal overrides')[1].split('```yaml')[1].split('```')[0];
  const example: PresentationDoc = parse(yaml);
  const { effects, ...bar } = example;
  for (const look of [example, bar, undefined]) {
    if (look) await copy.write(path, JSON.stringify(look));
    else await copy.remove(path);
    const reopened = await Project.open(copy);
    const run = reopened.resolve(ruleset, '@pack-ambush')!.input;
    expect(await variantHash(run)).toBe(hash);
    const compiled = compileInput(run);
    const presentation = bindPresentation(reopened.studioDoc<PresentationDoc>('presentation', path).doc, compiled);
    expect(presentation.tracked(cache.at(293), 'wolf-a')).toHaveLength(look ? 1 : 0);
    expect(presentation.issues).toEqual([]);
    expect(at(presentation, cache, 288)).toEqual(at(look === example ? tabletop : stock, cache, 288));
    expect(play(compiled, 1).record).toEqual(record);
  }
});

const stock = bindPresentation(undefined, pack);
const tabletop = bindPresentation(doc, pack);
function at(look: typeof stock, replay: StateCache, cursor: number) {
  const pieces = look.layout(replay.at(cursor)).flatMap(({ items }) => items);
  return effectsAt(look, replay, cursor, (id) => pieces.find((piece) => piece.entity === id)?.point ?? null);
}

test('stock lines follow both Pack ambush and Junkyard targets. The look marks a hit but leaves a miss unmarked', () => {
  const yard = compileInput(project.resolve('junkyard', '@yard')!.input);
  const scrap = new StateCache(play(yard, 1).log);
  expect(scrap.log[915]).toMatchObject({ intent: 'strike' });
  expect(at(bindPresentation(undefined, yard), scrap, 916).map((e) => e.kind)).toEqual(['line']);
  expect(log[287]).toMatchObject({ name: 'attack.hit' });
  expect(log[846]).toMatchObject({ name: 'attack.miss' });
  expect(at(stock, cache, 288)).toEqual(at(stock, cache, 253));
  expect(at(stock, cache, 288)).toMatchObject([{ kind: 'line', points: [{ x: 4.5, y: 5.5 }, expect.any(Object)] }]);
  expect(at(tabletop, cache, 288)).toMatchObject([{ kind: 'line', color: '#d34f32' }, { kind: 'entity' }]);
  expect(at(tabletop, cache, 847)).toMatchObject([{ kind: 'line', color: '#73859c' }]);
});

test('the write alone reports the change, including a loss capped at the remaining value', () => {
  for (const look of [stock, tabletop]) {
    expect(log[323]).toMatchObject({ name: 'hp.lose', args: { amount: 6 } });
    expect(at(look, cache, 324)).toEqual([]);
    expect(at(look, cache, 325)).toMatchObject([{ kind: 'entity', delta: -2 }]);
    expect(at(look, cache, 293)).toMatchObject([{ kind: 'entity', delta: -9 }]);
  }
});

test('the ravine bridge shows only the cells written through the cursor, with no guessed trajectory or impact', () => {
  const bridge = compileInput(project.resolve(ruleset, '@ravine-bridge')!.input);
  const replay = new StateCache(play(bridge, 1).log);
  const first = replay.log.find((entry) => entry.t === 'ground')!;
  const ground = replay.log.filter((entry) => entry.t === 'ground' && entry.cause === first.cause);
  expect(ground.length).toBeGreaterThan(1);
  const look = bindPresentation(undefined, bridge);
  const point = (e: GameEvent) => e.t === 'ground' && { x: e.at.x + 0.5, y: e.at.y + 0.5 };
  expect(at(look, replay, ground.at(-1)!.seq + 1)).toMatchObject([{ kind: 'cells', points: ground.map(point) }]);
  expect(at(look, replay, first.seq + 1)).toMatchObject([{ kind: 'cells', points: [point(first)] }]);
});

test('a recorded trajectory follows each waypoint without presentation or a named attack', () => {
  const yard = compileInput({ ...project.resolve('junkyard', '@yard')!.input, ruleset: flightRules() });
  const replay = new StateCache(play(yard, 1).log);
  const flight = replay.log.find((e) => e.t === 'signal' && e.name === 'flight')!;
  expect(at(bindPresentation(undefined, yard), replay, flight.seq + 1)).toMatchObject([
    { kind: 'projectile', points: [{ x: 1.5, y: 1.5 }, { x: 4.5, y: 0.5 }, { x: 7.5, y: 5.5 }] },
  ]);
});

test('a missing target drops only its effect. Areas and affected pieces are independent', () => {
  const center = { x: 2, y: 4 };
  const toward = { x: 3, y: 4 };
  const locate = (id: string): BoardPoint | null => id === 'a' ? center : null;
  expect(geometry({ source: 'a', target: 'missing', cells: [center], affected: ['missing', 'a'] }, locate))
    .toMatchObject([{ kind: 'cells' }, { kind: 'entity', point: center }]);
  expect(geometry({ center, radius: 2 }, locate)).toMatchObject([{ kind: 'area' }]);
  expect(geometry({ center, radius: 2, angle: 45, toward }, locate)).toMatchObject([{ kind: 'area', points: expect.arrayContaining([{ x: 2.5, y: 4.5 }]) }]);
  expect(geometry({ polygon: [center, toward, { x: 5, y: 6 }] }, locate)).toMatchObject([{ kind: 'area' }]);
  expect(geometry({ at: center }, locate)).toMatchObject([{ kind: 'point' }]);
  expect(geometry({ trajectory: [center, 'gone', toward] }, locate)).toEqual([]);
});

test('an incompatible override reports its path and restores stock geometry', () => {
  const bad = { ...doc, effects: { signal: { 'attack.hit': { kind: 'line' as const, from: 'attacker', to: 'critical' } } } };
  const look = bindPresentation(bad, pack);
  expect(look.issues).toMatchObject([{ path: 'effects.signal.attack.hit.to' }]);
  expect(at(look, cache, 288)).toEqual(at(stock, cache, 288));
  expect(checkDoc('presentation', { ...bad, effects: { signal: { x: { color: 'bad' } } } })).not.toEqual([]);
});

test('seeking keeps both states for the inspector and effects without applying the interval twice', () => {
  const reads: number[] = [];
  const replay = new StateCache(new Proxy(log, {
    get(entries, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads.push(Number(key));
      return Reflect.get(entries, key, receiver);
    },
  }));
  for (const cursor of [288, 293, 847, 256, 512, 288]) {
    replay.at(cursor);
    reads.length = 0;
    expect(replay.at(cursor - 1)).toEqual(cache.at(cursor - 1));
    expect(reads).toEqual([]);
  }
});

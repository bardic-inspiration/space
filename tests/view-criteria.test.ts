// Seeing as one agent (`docs/inspecting.md`): that the state drawn for an agent
// is core's, what a view draws in the shipped looks, what it leaves out, what
// reads as unknown, and what the log may say. Each match is played once.

import { describe, expect, test } from 'vitest';
import { Match, type GameEvent } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { play } from '../src/engine/session.ts';
import type { CardsItem } from '../src/forms/cards.ts';
import { decisionsOf, StateCache } from '../src/log/cursor.ts';
import { buildTree } from '../src/log/tree.ts';
import { decksOf, secretCards, secretFrom, unseenIn } from '../src/log/unseen.ts';
import { bindPresentation, type Presentation } from '../src/present/presentation.ts';
import { sentenceOf, textOf } from '../src/present/sentences.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { hiddenField, isLive, leaks, viewFor } from '../src/present/view.ts';
import { MemoryFiles } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleFiles } from './helpers.ts';
import { cursorsOf, seenAt } from './seen.ts';
import { DECK_VARIANTS, KIT_DECK, trickPile } from './deck-variants.ts';
import { hideCreatures } from './view-variant.ts';

const project = await Project.open(new MemoryFiles(exampleFiles()));

/** The scenario a ruleset is tried on. D&D's first is its longest by far. */
const scenarioOf = (ruleset: string): string => (ruleset === 'dnd-5e-2024' ? '@worg-vs-scout' : project.variants(ruleset).find((held) => held.base)!.id);

/** Seed 1 of a shipped scenario, stepped once: its log, and each decision where the state drawn isn't `match.agentView`. */
const stepped = new Map<string, { compiled: Compiled; log: GameEvent[]; decisions: number; differ: number[] }>();
function step(ruleset: string, variant: string) {
  let found = stepped.get(`${ruleset}/${variant}`);
  if (found) return found;
  const compiled = compiledOf(project, ruleset, variant);
  const match = new Match(compiled.registry, compiled.scenario, 1);
  const seats = compiled.seats();
  const differ: number[] = [];
  let decisions = 0;
  for (let decision = match.advance(); decision; decision = match.advance()) {
    // As text: `toEqual` over a whole state at every decision is slow.
    if (JSON.stringify(viewFor(compiled, match.state, decision.agent)) !== JSON.stringify(match.agentView(decision.agent))) differ.push(decisions);
    decisions += 1;
    match.step(seats);
  }
  stepped.set(`${ruleset}/${variant}`, found = { compiled, log: match.log, decisions, differ });
  return found;
}

test.each(project.rulesets())('%s: the state drawn for the deciding agent equals match.agentView of it', (ruleset) => {
  const { decisions, differ } = step(ruleset, scenarioOf(ruleset));
  expect(decisions).toBeGreaterThan(0);
  expect(differ).toEqual([]);
});

/** A match to look at: a shipped one, or one of another project's. */
function watch(ruleset: string, variant = scenarioOf(ruleset), from = project, withLook = true) {
  const { compiled, log } = from === project ? step(ruleset, variant) : ((held: Compiled) => ({ compiled: held, log: play(held, 1).log }))(compiledOf(from, ruleset, variant));
  const cache = new StateCache(log);
  const rows = new StateCache(log);
  const look = () => bindPresentation(withLook ? from.doc<PresentationDoc>(`studio/presentation/${ruleset}/default.yaml`) : undefined, compiled);
  const presentation = look();
  const tree = buildTree(log, 1 + compiled.scenario.setup.length);
  /** A row's text as `agent` may read it, or as it is. */
  const row = (entry: GameEvent, agent?: string, cursor = log.length) => textOf(sentenceOf(entry, {
    registry: compiled.registry, presentation, tree, stateAt: (count) => rows.at(count),
    ...(agent === undefined ? {} : {
      unseen: (one: GameEvent) => unseenIn(compiled, tree, one, (count) => rows.at(count), agent),
      secret: entry.seq < cursor ? undefined : secretFrom(presentation, compiled, tree, cursor, (count) => rows.at(count), agent, entry.seq),
    }),
  }));
  const unseen = (entry: GameEvent, agent: string) => unseenIn(compiled, tree, entry, (count) => rows.at(count), agent);
  const secretOf = (agent: string, cursor: number) => secretCards(presentation, compiled, tree, cursor, (count) => rows.at(count), agent);
  const sealedAt = (agent: string, cursor: number, seq: number) => secretFrom(presentation, compiled, tree, cursor, (count) => rows.at(count), agent, seq);
  return { compiled, log, cache, presentation, look, row, unseen, secretOf, sealedAt, tree };
}

const items = (presentation: Presentation, state: Parameters<Presentation['layout']>[0], name: string) =>
  presentation.layout(state).find(({ instrument }) => instrument.name === name)!.items;

const SUITS = ['♣', '♦', '♥', '♠'];
const faceOf = (card: number) => `${['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'][Math.floor(card / 4)]}${SUITS[card % 4]}`;

test('harbor as red: blue’s sea has red’s shots and no ship, and red’s sea its fleet and no shot', () => {
  const { compiled, log, cache, presentation } = watch('battleship', '@harbor');
  const end = cache.at(log.length);
  const red = Object.entries(end.entities).find(([, entity]) => entity.kind === 'player' && entity.fields.seat === 'red')![0];
  const view = viewFor(compiled, end, red);
  const on = (name: string, board: string) => items(presentation, view, name).filter((item) => item.board === board).length;
  expect(on('fleet', 'red')).toBeGreaterThan(0);
  expect(on('fleet', 'blue')).toBe(0);
  expect(on('shots', 'blue')).toBeGreaterThan(0);
  expect(on('shots', 'red')).toBe(0);
  // Everything still has both.
  expect(items(presentation, end, 'shots').filter((item) => item.board === 'red').length).toBeGreaterThan(0);
});

// What each look calls the hand it holds back.
describe.each([
  { ruleset: 'holdem', field: 'hole', instrument: 'hole' },
  { ruleset: 'seven-card-stud', field: 'down', instrument: 'down' },
  { ruleset: 'gin-rummy', field: 'hand', instrument: 'hand' },
  { ruleset: 'spades', field: 'cards', instrument: 'hand' },
])('$ruleset as one player', ({ ruleset, field, instrument }) => {
  test('draws the others’ cards face down, and no log row names one', () => {
    const { compiled, log, cache, presentation, row, unseen } = watch(ruleset);
    const players = Object.entries(cache.at(log.length).entities).filter(([, entity]) => entity.kind === 'player').map(([id]) => id);
    const [me] = players;
    let downs = 0;
    for (const seq of decisionsOf(log).slice(0, 60)) {
      const truth = cache.at(seq);
      const view = viewFor(compiled, truth, me);
      for (const item of items(presentation, view, instrument) as CardsItem[]) {
        if (!hiddenField(view, item.entity!, field)) continue;
        downs += 1;
        expect([item.back, item.faces, item.unknown]).toEqual([true, [{}], true]);
      }
      expect(JSON.stringify(presentation.layout(view))).not.toContain('could not');
    }
    expect(downs).toBeGreaterThan(0);
    // A card in another's hand, unseen then, is named by no row up to there.
    for (const seq of decisionsOf(log).slice(0, 12)) {
      const truth = cache.at(seq);
      const view = viewFor(compiled, truth, me);
      const secret = players.filter((id) => hiddenField(view, id, field)).flatMap((id) => truth.entities[id].fields[field] as number[]).map(faceOf);
      // Rows past the cursor too: the log lists the whole match.
      const said = log.filter((entry) => !((entry.t === 'observe' || entry.t === 'withdraw' || entry.t === 'memory') && entry.agent !== me))
        .map((entry) => row(entry, me, seq)).join('\n');
      // The top of the pile, and a card played or laid down, everyone has seen.
      const open = JSON.stringify([view.game, view.entities]);
      for (const card of new Set(secret)) {
        if (!open.includes(card)) expect(said.includes(card), `${card} before entry ${seq}: ${said.split('\n').find((line) => line.includes(card))}`).toBe(false);
      }
    }
    expect(log.some((entry) => unseen(entry, me).beyond)).toBe(true);
  });
});

// The fields, params and reports that hold a card as its number, as a row names them.
const NUMBERED = /(?:\.(?:cards|passing|played|hand|down|up|hole|board|top|barred)|\b(?:cards|card|theirs)|\b(?:holds|holds down|shows|is dealt|board:|dealt)) (\d+(?:, \d+)*)(?![\d♣♦♥♠])/g;
const IN_GAME = /\bgame\.(?:top|barred) /;
const FACE = /(?:10|[2-9JQKA])[♣♦♥♠]/g;

const isTold = (entry: GameEvent) => entry.t === 'observe' || entry.t === 'withdraw' || entry.t === 'memory';
const roll = /^roll \d+d\d+: /;

// Between two decisions a card can be in no list at all.
function namesOnlySeen(ruleset: string, from = project, deck = KIT_DECK) {
    const { log, cache, row, secretOf, compiled } = watch(ruleset, undefined, from);
    const stud = ruleset === 'seven-card-stud';
    const stateAt = (count: number) => cache.at(count);
    const cursors = cursorsOf(log, stateAt, deck);
    /** The card each roll dealt: the one its draw took from the deck. */
    const dealt = new Map(log.flatMap((entry) => {
      if (entry.t !== 'roll') return [];
      // The write may come after a signal the draw emits.
      const write = log.slice(entry.seq + 1).find((next) => deck.holds(next) || next.t === 'roll' || next.t === 'intent');
      if (!write || !deck.holds(write)) return [];
      const left = new Set(deck.cards(cache.at(write.seq + 1)));
      return [[entry.seq, deck.cards(cache.at(write.seq)).find((card) => !left.has(card))!] as const];
    }));
    for (const agent of Object.entries(cache.at(log.length).entities).filter(([, entity]) => entity.kind === 'player').map(([id]) => id)) {
      const seen = seenAt(compiled, log, stateAt, agent, cursors, stud, deck);
      for (const cursor of cursors) {
        const known = seen.get(cursor)!;
        // Worked out from the views alone, so that the rows are judged apart from what the code takes for secret.
        const secret = new Set([...Array(52).keys()].filter((card) => !known.has(card)));
        const faces = new Set([...secret].map(faceOf));
        const leaked: string[] = [];
        for (const entry of log.slice(cursor)) {
          if (isTold(entry) && (entry as { agent: string }).agent !== agent) continue;
          if (entry.t === 'roll') {
            if (secret.has(dealt.get(entry.seq)!) && !row(entry, agent, cursor).endsWith('?')) leaked.push(`${entry.seq} rolls ${faceOf(dealt.get(entry.seq)!)}`);
            continue;
          }
          if (entry.t === 'seed' || entry.t === 'end') continue;
          const said = row(entry, agent, cursor);
          if (stud && IN_GAME.test(said)) continue;
          const named = [...said.matchAll(NUMBERED)].flatMap((found) => found[1].split(', ').map(Number)).filter((card) => secret.has(card));
          if (named.length > 0 || said.match(FACE)?.some((face) => faces.has(face))) leaked.push(`${entry.seq} ${said}`);
        }
        expect(leaked.slice(0, 3), `${agent} at ${cursor}`).toEqual([]);
        expect([...secretOf(agent, cursor)].sort((a, b) => a - b), `${agent} at ${cursor}`).toEqual([...secret]);
      }
    }
  }

describe.each([
  // A field each ruleset's cards are dealt into, and those that hold them.
  { ruleset: 'holdem', fields: ['hole', 'board'] },
  { ruleset: 'seven-card-stud', fields: ['down', 'up', 'board'] },
  { ruleset: 'gin-rummy', fields: ['hand', 'top'] },
  { ruleset: 'spades', fields: ['cards'] },
])('$ruleset’s log as one player', ({ ruleset, fields }) => {
  const playersOf = (cache: StateCache, at: number) => Object.entries(cache.at(at).entities).filter(([, entity]) => entity.kind === 'player').map(([id]) => id);

  // With the look, whose sentences give a report's cards by their faces, and with none, where they are numbers.
  test.each([['its look', true], ['no look', false]])('gives the number of no card that reads as `?`, in a report as anywhere, with %s', (_, look) => {
    const { log, cache, row, secretOf } = watch(ruleset, undefined, project, look);
    const [me] = playersOf(cache, log.length);
    let hidden = 0;
    let reports = 0;
    for (const seq of decisionsOf(log).filter((_, index) => [2, 9, 30, 70].includes(index))) {
      const secret = secretOf(me, seq);
      expect(secret.size).toBeGreaterThan(0);
      const faces = new Set([...secret].map(faceOf));
      for (const entry of log.slice(seq)) {
        if (isTold(entry) && (entry as { agent: string }).agent !== me) continue;
        // With no look a count reads as a card's number would, `set game.hand 2`: there only the reports are read.
        if (!look && !isTold(entry)) continue;
        const said = row(entry, me, seq);
        const named = [...said.matchAll(NUMBERED)].flatMap((found) => found[1].split(', ').map(Number))
          // A bet is no card: stud's `game.top 40`.
          .filter(() => !(ruleset === 'seven-card-stud' && IN_GAME.test(said)));
        expect(named.filter((card) => secret.has(card)), `after entry ${seq}: ${entry.seq} ${said}`).toEqual([]);
        expect((said.match(FACE) ?? []).filter((face) => faces.has(face)), `after entry ${seq}: ${entry.seq} ${said}`).toEqual([]);
        if (said.includes('?')) hidden += 1;
        // A report of its own that comes later holds cards it doesn't know yet.
        if (entry.t === 'observe' && said.includes('?')) reports += 1;
      }
    }
    expect(hidden).toBeGreaterThan(0);
    expect(reports).toBeGreaterThan(0);
  });

  test('names no card it hasn’t seen at any cursor, and every one it has', () => namesOnlySeen(ruleset));

  test('gives no roll that dealt a card it can’t see, and every roll that dealt one it can', () => {
    const { log, cache, row, unseen, compiled } = watch(ruleset);
    const [me] = playersOf(cache, log.length);
    const wrong: string[] = [];
    let [down, up] = [0, 0];
    for (const entry of log) {
      if (entry.t !== 'roll') continue;
      const dealt = log.slice(entry.seq + 1).find((next) => next.t === 'set' && fields.includes(next.field) || next.t === 'global' && fields.includes(next.field)) as Extract<GameEvent, { t: 'set' | 'global' }>;
      const view = viewFor(compiled, cache.at(dealt.seq + 1), me);
      const held = dealt.t === 'set' ? view.entities[dealt.id]?.fields[dealt.field] : view.game[dealt.field];
      if (held === undefined) down += 1;
      else up += 1;
      const said = row(entry, me);
      if (said.endsWith('?') !== (held === undefined) || unseen(entry, me).beyond !== (held === undefined)) wrong.push(`${entry.seq} ${said}, dealt to ${dealt.t === 'set' ? dealt.id : ''}.${dealt.field}`);
      expect(said).toMatch(roll);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(down).toBeGreaterThan(0);
    // Spades deals before anyone is told a hand, so no card is its owner's to see yet.
    expect(up > 0).toBe(ruleset !== 'spades');
  });
});

test('a view’s log keeps what the agent may know: its own card, a card face up and a bet', () => {
  const spades = watch('spades');
  const me = Object.entries(spades.cache.at(spades.log.length).entities).find(([, entity]) => entity.kind === 'player')![0];
  const start = decisionsOf(spades.log)[5];
  const mine = spades.cache.at(start).entities[me].fields.cards as number[];
  // It plays one of them later, and the row that says which keeps its number.
  const played = spades.log.slice(start).find((entry) => entry.t === 'set' && entry.id === me && entry.field === 'played' && mine.includes(entry.value as number)) as Extract<GameEvent, { t: 'set' }>;
  expect(spades.row(played, me, start)).toBe(`set ${me}.played ${played.value}`);

  // The top of gin's pile is in a list no one sees, and is face up all the same.
  const gin = watch('gin-rummy');
  const player = Object.entries(gin.cache.at(gin.log.length).entities).find(([, entity]) => entity.kind === 'player')![0];
  const at = decisionsOf(gin.log)[4];
  const top = gin.cache.at(at).game.top as number;
  expect(gin.secretOf(player, at).has(top)).toBe(false);

  // Stud's largest bet is a number that a card of the deck has too.
  const stud = watch('seven-card-stud');
  const first = Object.entries(stud.cache.at(stud.log.length).entities).find(([, entity]) => entity.kind === 'player')![0];
  const before = decisionsOf(stud.log)[2];
  const secret = stud.secretOf(first, before);
  const bet = stud.log.slice(before).find((entry) => entry.t === 'global' && entry.field === 'top' && secret.has(entry.value as number)) as Extract<GameEvent, { t: 'global' }>;
  expect(stud.row(bet, first, before)).toBe(`set game.top ${bet.value}`);
});

test('a report’s other numbers read the same whatever the cards are', () => {
  const { log, cache, row } = watch('gin-rummy');
  const me = Object.entries(cache.at(log.length).entities).find(([, entity]) => entity.kind === 'player')![0];
  const before = decisionsOf(log)[2];
  const hands = log.slice(before).filter((entry) => entry.t === 'observe' && entry.agent === me && entry.report === 'hand');
  const left = hands.map((entry) => row(entry, me, before)).filter((said) => said.includes('left '));
  expect(left.length).toBeGreaterThan(0);
  for (const said of left) expect(said).not.toContain('left ?');
  expect(left.some((said) => /left \d/.test(said))).toBe(true);
});

test('pathfinder as one creature: the roll of another’s initiative reads `?`, and an attack roll doesn’t', () => {
  const { log, cache, row, unseen } = watch('pathfinder-2e-slice');
  const me = (log.find((entry) => entry.t === 'intent') as Extract<GameEvent, { t: 'intent' }>).agent;
  const initiatives = log.filter((entry) => entry.t === 'set' && entry.field === 'initiative' && log[entry.seq - 1].t === 'roll') as Extract<GameEvent, { t: 'set' }>[];
  expect(initiatives.map((entry) => entry.id)).toContain(me);
  for (const entry of initiatives) expect(row(log[entry.seq - 1], me).endsWith('?'), entry.id).toBe(entry.id !== me);
  const attacks = log.filter((entry) => entry.t === 'roll' && log[entry.seq + 1].t === 'signal' && (log[entry.seq + 1] as { name: string }).name === 'check.made');
  expect(attacks.length).toBeGreaterThan(0);
  for (const entry of attacks) expect([row(entry, me), unseen(entry, me).beyond]).toEqual([row(entry), false]);
  expect(cache.at(log.length).entities[me]).toBeDefined();
});

test('a creature has died when it says `dead`, or says `defeated` and has no `dead` to say', () => {
  for (const [ruleset, defeatedKills] of [['pathfinder-2e-slice', true], ['dnd-5e-2024', false]] as const) {
    const { compiled, log, cache } = watch(ruleset);
    const me = (log.find((entry) => entry.t === 'intent') as Extract<GameEvent, { t: 'intent' }>).agent;
    const at = cache.at(log.findIndex((entry) => entry.t === 'intent'));
    const live = (fields: Record<string, unknown>) => isLive(compiled.registry, { ...at, entities: { ...at.entities, [me]: { ...at.entities[me], fields: { ...at.entities[me].fields, ...fields } as typeof at.entities[string]['fields'] } } }, me);
    // Down is not dead.
    expect(live({ hp: 0 }), ruleset).toBe(true);
    expect(live({ defeated: true }), ruleset).toBe(!defeatedKills);
    if (!defeatedKills) expect(live({ dead: true })).toBe(false);
  }
});

test('a view raises no note, and leaves none that would hide a real one', () => {
  for (const ruleset of project.rulesets()) {
    const { compiled, log, cache, look } = watch(ruleset);
    const presentation = look();
    const noted: string[] = [];
    presentation.onNote = (note) => noted.push(`${note.path} ${note.message}`);
    for (const seq of decisionsOf(log).filter((_, index) => index % 10 === 0)) {
      const truth = cache.at(seq);
      const view = viewFor(compiled, truth, (log[seq] as { agent: string }).agent);
      for (const { items: laid } of presentation.layout(view)) for (const item of laid) if (item.entity) presentation.tracked(view, item.entity);
    }
    expect(noted, ruleset).toEqual([]);
  }
});

test('the private fields of the shipped rulesets that no `visible` hides are these', () => {
  const found = Object.fromEntries(project.rulesets().map((ruleset) => {
    const { registry } = step(ruleset, scenarioOf(ruleset)).compiled;
    return [ruleset, [...registry.kinds.values()].flatMap((kind) => [...kind.fields.keys()].filter((field) => leaks(registry, kind.name, field)).map((field) => `${kind.name}.${field}`))];
  }));
  const { 'dnd-5e-2024': dnd, ...others } = found;
  // D&D declares a `visible` on no kind or field, so every private field of its is one.
  expect(dnd.length).toBeGreaterThan(400);
  expect(Object.fromEntries(Object.entries(others).filter(([, fields]) => fields.length > 0))).toEqual({
    holdem: ['player.actedCount'], junkyard: ['part.drives'], spades: ['player.told'],
  });
});

test('one cursor and agent give one view, so that a page that selects it settles', () => {
  const { compiled, cache } = watch('spades');
  const truth = cache.at(40);
  const agent = Object.entries(truth.entities).find(([, entity]) => entity.kind === 'player')![0];
  expect(viewFor(compiled, truth, agent)).toBe(viewFor(compiled, truth, agent));
  expect(viewFor(compiled, truth, agent)).not.toBe(truth);
});

test('a creature out of sight in a D&D match is absent from the view, and the log marks an entry about it', async () => {
  const hiding = await Project.open(new MemoryFiles(hideCreatures(exampleFiles())));
  const { compiled, log, cache, presentation, row, unseen } = watch('dnd-5e-2024', '@worg-vs-scout', hiding);
  let found: { seq: number; agent: string; other: string } | undefined;
  for (const seq of decisionsOf(log)) {
    const truth = cache.at(seq);
    const agent = (log[seq] as { agent: string }).agent;
    const view = viewFor(compiled, truth, agent);
    const other = Object.entries(truth.entities).find(([id, entity]) => entity.kind === 'creature' && !view.entities[id])?.[0];
    if (other) {
      found = { seq, agent, other };
      break;
    }
  }
  expect(found).toBeDefined();
  const { seq, agent, other } = found!;
  const view = viewFor(compiled, cache.at(seq), agent);
  const drawn = presentation.layout(view).flatMap(({ items: laid }) => laid.map((item) => item.entity));
  expect(drawn).toContain(agent);
  expect(drawn).not.toContain(other);
  expect(log.some((entry) => entry.t === 'set' && entry.id === other && unseen(entry, agent).beyond)).toBe(true);
  // The roll of its initiative is its alone too.
  const rolled = log.find((entry) => entry.t === 'set' && entry.id === other && entry.field === 'initiative')!;
  const thrown = log.slice(0, rolled.seq).findLast((entry) => entry.t === 'roll')!;
  expect(row(thrown, agent)).toMatch(/^roll 1d20: \?$/);
});

describe.each(DECK_VARIANTS)('spades with $name', async ({ files, deck, holder }) => {
  const variant = await Project.open(new MemoryFiles(files(exampleFiles())));

  test('names no card it hasn’t seen at any cursor, and every one it has', () => namesOnlySeen('spades', variant, deck));

  test('takes it for a deck, and a card the agent knew is unknown once it is back there', () => {
    const { compiled, log, cache, tree, secretOf } = watch('spades', undefined, variant);
    expect([...decksOf(compiled.registry, tree).holders]).toEqual([holder]);
    const size = (count: number) => deck.cards(cache.at(count)).length;
    const full = log.filter((entry) => deck.holds(entry) && size(entry.seq + 1) === 52 && size(entry.seq) < 52).map((entry) => entry.seq);
    expect(full.length).toBeGreaterThan(1);
    // By the end of a hand every card has been played face up, and the next refill takes them all back.
    expect(secretOf('p-north', log.findLast((entry) => entry.seq < full[1] && entry.t === 'intent')!.seq + 1).size).toBeLessThan(52);
    expect(secretOf('p-north', full[1] + 1).size).toBe(52);
  });
});

test('a hidden global that takes a whole trick at once isn’t taken for a deck, and its cards stay known', async () => {
  const piled = await Project.open(new MemoryFiles(trickPile(exampleFiles())));
  const { compiled, log, tree, secretOf } = watch('spades', undefined, piled);
  expect([...decksOf(compiled.registry, tree).holders]).toEqual(['game.deck']);
  const takes = log.filter((entry) => entry.t === 'global' && entry.field === 'pile' && (entry.value as number[]).length > 0) as Extract<GameEvent, { t: 'global' }>[];
  expect(takes.length).toBeGreaterThan(12);
  for (const take of takes.slice(0, 13)) {
    const trick = (take.value as number[]).slice(-4);
    expect(trick).toHaveLength(4);
    const secret = secretOf('p-north', take.seq + 1);
    expect(trick.filter((card) => secret.has(card)), `after entry ${take.seq}`).toEqual([]);
  }
});

test('spades, seed 1, as p-north: no row after the next refill names a card, from any cursor of the hand', () => {
  const { log, cache, row, sealedAt } = watch('spades');
  const refills = log.filter((entry) => KIT_DECK.holds(entry) && KIT_DECK.cards(cache.at(entry.seq + 1)).length === 52).map((entry) => entry.seq);
  expect(refills.length).toBeGreaterThan(2);
  const [first, second, third] = refills;
  const last = log.findLast((entry) => entry.seq < second && entry.t === 'intent')!.seq;
  // It has seen every card of hand 1 by then: without the rule, hand 2 would read in full.
  expect(sealedAt('p-north', last, last).size).toBe(0);
  const named = (cursor: number, entries: GameEvent[]) => entries.filter((entry) => !(isTold(entry) && (entry as { agent: string }).agent !== 'p-north'))
    .map((entry) => row(entry, 'p-north', cursor)).filter((said) => said.match(NUMBERED) !== null || said.match(FACE) !== null || (roll.test(said) && !said.endsWith('?')));
  const hand2 = log.slice(second, third);
  expect(hand2.some((entry) => /[♣♦♥♠]/.test(row(entry)))).toBe(true);
  expect(named(last, hand2)).toEqual([]);
  // What a row past the cursor may name is the same set for every row from the refill on: every card.
  for (let cursor = first + 1; cursor <= second; cursor++) {
    expect(sealedAt('p-north', cursor, second).size, `at ${cursor}`).toBe(52);
    expect(sealedAt('p-north', cursor, log.length - 1).size, `at ${cursor}`).toBe(52);
    // Up to the refill, the rows read as the cursor leaves them.
    if (cursor < second) expect(sealedAt('p-north', cursor, second - 1)).toBe(sealedAt('p-north', cursor, cursor));
  }
  for (const cursor of [first + 1, Math.floor((first + second) / 2), second]) expect(named(cursor, log.slice(second)).slice(0, 3), `at ${cursor}`).toEqual([]);
});

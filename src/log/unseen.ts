// What of a log entry one agent doesn't know (`docs/inspecting.md`). Read from
// core's views of the states round the entry, and, for what a decision or a
// signal names, from what the entry went on to show the agent.

import type { GameEvent, Registry, Scenario, State, Value, ValueType } from '../core.ts';
import { holdsCard } from './cards.ts';
import { isAgent, viewFor } from '../present/view.ts';
import type { LogTree, TreeNode } from './tree.ts';

export interface Unseen {
  /** Whether the entry is about something the agent can't see. */
  beyond: boolean;
  /** The parts of a sentence that read as `?`: `value`, `was`, `params.<name>`, `fields.<name>`. */
  paths: ReadonlySet<string>;
  /** The state the entry left, as the agent may know it. */
  view: State;
}

type Compiled = { registry: Registry; scenario: Scenario };

const made = new WeakMap<LogTree, Map<string, Unseen>>();

/** `agent` as its view of a state, or the state itself before the agent is there. */
const viewAt = (compiled: Compiled, state: State, agent: string): State => (isAgent(compiled.registry, state, agent) ? viewFor(compiled, state, agent) : state);

export function unseenIn(compiled: Compiled, tree: LogTree, entry: GameEvent, stateAt: (count: number) => State, agent: string): Unseen {
  let held = made.get(tree);
  if (!held) made.set(tree, held = new Map());
  const key = `${agent}:${entry.seq}`;
  let found = held.get(key);
  if (!found) held.set(key, found = judge(compiled, tree, entry, stateAt, agent));
  return found;
}

function judge(compiled: Compiled, tree: LogTree, entry: GameEvent, stateAt: (count: number) => State, agent: string): Unseen {
  const { registry } = compiled;
  const before = stateAt(entry.seq);
  const after = stateAt(entry.seq + 1);
  const view = viewAt(compiled, after, agent);
  const then = viewAt(compiled, before, agent);
  const paths = new Set<string>();
  let beyond = false;
  /** A part that the truth has and the view lacks. */
  const lacks = (path: string, inView: boolean, inTruth: boolean) => {
    if (inView || !inTruth) return;
    paths.add(path);
    beyond = true;
  };
  const entity = (id: string) => {
    const there = Object.hasOwn(after.entities, id) ? [view, after] : [then, before];
    if (Object.hasOwn(there[1].entities, id) && !Object.hasOwn(there[0].entities, id)) beyond = true;
  };

  switch (entry.t) {
    case 'set':
      entity(entry.id);
      lacks('value', view.entities[entry.id]?.fields[entry.field] !== undefined, after.entities[entry.id]?.fields[entry.field] !== undefined);
      lacks('was', then.entities[entry.id]?.fields[entry.field] !== undefined, before.entities[entry.id]?.fields[entry.field] !== undefined);
      break;
    case 'global':
      lacks('value', view.game[entry.field] !== undefined, after.game[entry.field] !== undefined);
      lacks('was', then.game[entry.field] !== undefined, before.game[entry.field] !== undefined);
      break;
    case 'create':
      entity(entry.id);
      for (const name of Object.keys(entry.fields)) lacks(`fields.${name}`, view.entities[entry.id]?.fields[name] !== undefined, after.entities[entry.id]?.fields[name] !== undefined);
      break;
    case 'destroy':
      entity(entry.id);
      break;
    case 'link':
    case 'unlink':
      entity(entry.from);
      entity(entry.to);
      break;
    case 'intent':
    case 'signal': {
      const values: Record<string, Value> = entry.t === 'intent' ? entry.params : entry.args;
      const types: [string, ValueType][] = entry.t === 'intent'
        ? (registry.intents.get(entry.intent)?.params ?? []).map((param) => [param.name, param.type])
        : [...registry.signals.get(entry.name)?.params ?? []];
      if (entry.t === 'intent') {
        entity(entry.agent);
        // How many options another had says what it holds.
        if (entry.agent !== agent) paths.add('of');
      }
      // Another's choice may name what only it holds: a card passed face down. It is
      // known where it then shows in something the agent sees.
      const own = entry.t === 'intent' && entry.agent === agent;
      let shown: Set<string> | undefined;
      for (const [name, type] of types) {
        const value = values[name];
        if (value === undefined || value === null) continue;
        if (type.k === 'ref') entity(value as string);
        else if (entry.t === 'intent' && !own && registry.secrets && (type.k === 'int' || type.k === 'list' || type.k === 'cell')) {
          shown ??= shownBy(compiled, tree, entry.seq, stateAt, agent);
          const known = (Array.isArray(value) ? value : [value]).every((one) => shown!.has(JSON.stringify(one)));
          if (!known) {
            paths.add(`params.${name}`);
            beyond = true;
          }
        }
      }
      break;
    }
    case 'roll': {
      // A roll gives away what it led to: the card it dealt, or the number it set. A signal the agent knows of
      // announces it.
      const led = registry.secrets ? resultOf(registry, tree, entry.seq) : undefined;
      if (led && unseenIn(compiled, tree, led, stateAt, agent).beyond) {
        paths.add('values');
        beyond = true;
      }
      break;
    }
    default:
  }
  return { beyond, paths, view };
}

/**
 * What a roll led to: the first signal or write after it, before the next roll
 * or decision. A global no agent ever sees is passed over, as a deck is.
 */
export function resultOf(registry: Registry, tree: LogTree, seq: number): GameEvent | undefined {
  let rolled = true;
  for (let next = seq + 1; next < tree.bySeq.length; next++) {
    const entry = tree.bySeq[next]?.entry;
    if (!entry) continue;
    // Dice thrown together share what they lead to.
    if (entry.t === 'roll' && rolled) continue;
    rolled = false;
    if (entry.t === 'roll' || entry.t === 'intent') return undefined;
    if (entry.t === 'global' && registry.globals.get(entry.field)?.visible?.constant === false) continue;
    if (entry.t === 'signal' || entry.t === 'set' || entry.t === 'global' || entry.t === 'create' || entry.t === 'destroy') return entry;
  }
  return undefined;
}

/** The values the agent comes to see in what an entry caused. */
function shownBy(compiled: Compiled, tree: LogTree, seq: number, stateAt: (count: number) => State, agent: string): Set<string> {
  const shown = new Set<string>();
  const add = (value: unknown) => {
    shown.add(JSON.stringify(value));
    if (Array.isArray(value)) value.forEach(add);
  };
  const walk = (node: TreeNode) => {
    for (const child of node.children) {
      const entry = child.entry;
      if (entry?.t === 'observe' && entry.agent === agent) Object.values(viewAt(compiled, stateAt(entry.seq + 1), agent).experience[agent]?.[entry.report]?.[entry.key ?? '']?.current?.fields ?? {}).forEach(add);
      else if (entry?.t === 'set' || entry?.t === 'global') {
        const view = viewAt(compiled, stateAt(entry.seq + 1), agent);
        const held = entry.t === 'set' ? view.entities[entry.id]?.fields[entry.field] : view.game[entry.field];
        if (held !== undefined) add(entry.value);
      } else if (entry?.t === 'create') Object.values(viewAt(compiled, stateAt(entry.seq + 1), agent).entities[entry.id]?.fields ?? {}).forEach(add);
      walk(child);
    }
  };
  if (tree.bySeq[seq]) walk(tree.bySeq[seq]);
  return shown;
}

interface Knowledge {
  /** Every card the log puts in a list that a `visible` can hide. */
  cards: ReadonlySet<number>;
  /** The entries read so far, and what the view then showed, by where. */
  read: number;
  held: Map<string, number[]>;
  /** At which entry the agent came to see a card, or lost track of it. */
  changes: { seq: number; card: number; seen: boolean }[];
  /** The last cursor asked about, and its answer. */
  last?: { cursor: number; secret: ReadonlySet<number> };
}

const knowledge = new WeakMap<ReadonlySet<string>, WeakMap<LogTree, Map<string, Knowledge>>>();

/** The cards that can be out of an agent's sight, as a deck's are. */
function cardsOf(registry: Registry, tree: LogTree, drawn: ReadonlySet<string>): Set<number> {
  const cards = new Set<number>();
  const kinds = new Map<string, string>();
  const add = (name: string, value: Value | undefined, type: ValueType | undefined, hidable: boolean) => {
    if (hidable && type?.k === 'list' && holdsCard(name, type, drawn)) for (const card of [value ?? []].flat()) cards.add(card as number);
  };
  const field = (kind: string, name: string, value: Value | undefined) => {
    const spec = registry.kinds.get(kind);
    const held = spec?.fields.get(name);
    add(name, value, held?.type, held?.visible !== undefined || spec?.visible !== undefined);
  };
  for (const node of tree.bySeq) {
    const entry = node?.entry;
    if (entry?.t === 'create') {
      kinds.set(entry.id, entry.kind);
      for (const [name, value] of Object.entries(entry.fields)) field(entry.kind, name, value);
    } else if (entry?.t === 'set' && entry.key === undefined) field(kinds.get(entry.id) ?? '', entry.field, entry.value);
    else if (entry?.t === 'global' && entry.key === undefined) {
      const spec = registry.globals.get(entry.field);
      add(entry.field, entry.value, spec?.type, spec?.visible !== undefined);
    }
  }
  return cards;
}

/** The cards a view shows, by where it shows them. */
function shownAt(registry: Registry, view: State, agent: string, drawn: ReadonlySet<string>): Map<string, number[]> {
  const found = new Map<string, number[]>();
  const add = (where: string, value: Value | undefined) => {
    if (value !== undefined) found.set(where, [value].flat() as number[]);
  };
  for (const [id, entity] of Object.entries(view.entities)) {
    for (const [name, spec] of registry.kinds.get(entity.kind)!.fields) {
      if (holdsCard(name, spec.type, drawn)) add(`${id}.${name}`, entity.fields[name]);
    }
  }
  for (const [name, spec] of registry.globals) if (holdsCard(name, spec.type, drawn)) add(name, view.game[name]);
  // What it holds a report of, it knows.
  for (const [report, byKey] of Object.entries(view.experience[agent] ?? {})) {
    for (const [key, { current }] of Object.entries(byKey)) {
      add(`${report}.${key}.card`, current?.fields.card);
      add(`${report}.${key}.cards`, current?.fields.cards);
    }
  }
  return found;
}

/** Reads the log on to a cursor. */
function readTo(known: Knowledge, compiled: Compiled, tree: LogTree, cursor: number, stateAt: (count: number) => State, agent: string, drawn: ReadonlySet<string>): void {
  const { registry } = compiled;
  for (; known.read < cursor; known.read++) {
    const seq = known.read;
    const entry = tree.bySeq[seq]?.entry;
    if (entry?.t !== 'set' && entry?.t !== 'global' && entry?.t !== 'create' && entry?.t !== 'destroy' && entry?.t !== 'observe' && entry?.t !== 'withdraw' && entry?.t !== 'memory') continue;
    const state = stateAt(seq + 1);
    if (!isAgent(registry, state, agent)) continue;
    // A list no one ever sees that takes several cards at once is a deck made full again: where they are is lost.
    if (entry.t === 'global' && entry.key === undefined && registry.globals.get(entry.field)?.visible?.constant === false && Array.isArray(entry.value)) {
      const before = new Set([stateAt(seq).game[entry.field] ?? []].flat());
      const back = entry.value.filter((card) => !before.has(card as number)) as number[];
      if (back.length > 1) for (const card of back) known.changes.push({ seq, card, seen: false });
    }
    const held = shownAt(registry, viewFor(compiled, state, agent), agent, drawn);
    // Only what newly shows somewhere: a hand not yet cleared says nothing of the next deal.
    for (const [where, cards] of held) {
      const was = known.held.get(where);
      for (const card of cards) if (!was?.includes(card)) known.changes.push({ seq, card, seen: true });
    }
    known.held = held;
  }
}

/**
 * The cards `agent` doesn't know at a cursor: every one of the match's but those
 * it has seen face up, held or been told of since the deck was last made full.
 * The log lists what comes after the cursor too, where one of them may be named.
 */
export function secretCards({ drawn }: { drawn: ReadonlySet<string> }, compiled: Compiled, tree: LogTree, cursor: number, stateAt: (count: number) => State, agent: string): ReadonlySet<number> {
  let trees = knowledge.get(drawn);
  if (!trees) knowledge.set(drawn, trees = new WeakMap());
  let agents = trees.get(tree);
  if (!agents) trees.set(tree, agents = new Map());
  let known = agents.get(agent);
  if (!known) agents.set(agent, known = { cards: cardsOf(compiled.registry, tree, drawn), read: 0, held: new Map(), changes: [] });
  if (known.last?.cursor === cursor) return known.last.secret;
  const secret = new Set(known.cards);
  // No card can be hidden: nothing to read.
  if (secret.size > 0) {
    readTo(known, compiled, tree, cursor, stateAt, agent, drawn);
    for (const change of known.changes) {
      if (change.seq >= cursor) break;
      if (change.seen) secret.delete(change.card);
      else if (known.cards.has(change.card)) secret.add(change.card);
    }
  }
  known.last = { cursor, secret };
  return secret;
}

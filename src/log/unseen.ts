// What of a log entry one agent doesn't know (`docs/inspecting.md`). Read from
// core's views of the states round the entry, and, for what a decision or a
// signal names, from what the entry went on to show the agent.

import type { GameEvent, Registry, Scenario, State, Value, ValueType } from '../core.ts';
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
      if (entry.t === 'intent') entity(entry.agent);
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
    default:
  }
  return { beyond, paths, view };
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

/**
 * The card numbers a view leaves out: those of the lists of them it doesn't
 * have. The log lists what comes after the cursor too, where a card the agent
 * can't see yet may be played.
 */
export function secretCards(registry: Registry, view: State, truth: State): ReadonlySet<number> {
  const secret = new Set<number>();
  const add = (value: Value | undefined, held: Value | undefined, type: ValueType) => {
    if (held === undefined && type.k === 'list' && type.of.k === 'int') for (const card of (value ?? []) as number[]) secret.add(card);
  };
  for (const [id, entity] of Object.entries(truth.entities)) {
    for (const [name, spec] of registry.kinds.get(entity.kind)!.fields) add(entity.fields[name], view.entities[id]?.fields[name], spec.type);
  }
  for (const [name, spec] of registry.globals) add(truth.game[name], view.game[name], spec.type);
  return secret;
}

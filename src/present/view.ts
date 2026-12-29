// What one agent may know of a state (`docs/inspecting.md`). The one place a
// view is made: the board, the inspector and the log all take theirs here, so
// that each cursor and agent has one object, and a reader handed a view can
// tell a hidden value from a missing one.

import { agentViewOf, toldEntries, withoutUntold, type Registry, type Scenario, type State } from '../core.ts';

/** Where a view comes from. */
export interface Seen {
  truth: State;
  agent: string;
}

const views = new WeakMap<State, Map<string, State>>();
const seen = new WeakMap<State, Seen>();

/** Whether a state is a view, and of whom and what. */
export const seenBy = (state: State): Seen | undefined => seen.get(state);

export const isAgent = (registry: Registry, state: State, id: string): boolean =>
  Object.hasOwn(state.entities, id) && registry.kinds.get(state.entities[id].kind)!.agent !== undefined;

/**
 * Whether an agent can be seen as: it exists and has not died. A kind says that
 * with a field `dead`, or else with `defeated`: a ruleset with both, as D&D,
 * can defeat what isn't dead.
 */
export function isLive(registry: Registry, state: State, id: string): boolean {
  if (!isAgent(registry, state, id)) return false;
  const { kind, fields } = state.entities[id];
  return fields[registry.kinds.get(kind)!.fields.has('dead') ? 'dead' : 'defeated'] !== true;
}

/** The state as `agent`, a live one, may know it: what core's `match.agentView` gives. */
export function viewFor({ registry, scenario }: { registry: Registry; scenario: Scenario }, truth: State, agent: string): State {
  let held = views.get(truth);
  if (!held) views.set(truth, held = new Map());
  let view = held.get(agent);
  if (!view) {
    view = withoutUntold(registry, agentViewOf(registry, truth, scenario.world, agent), toldEntries(registry, truth, [agent], []));
    // Core hands back the state itself where there is nothing to leave out: a view is never the truth's own object.
    if (view === truth) view = Object.freeze({ ...truth });
    held.set(agent, view);
    seen.set(view, { truth, agent });
  }
  return view;
}

/** Whether a field of an entity is in the state and left out of this view of it. */
export function hiddenField(state: State, id: string, field: string): boolean {
  const of = seen.get(state);
  if (!of) return false;
  const truth = of.truth.entities[id];
  return !!truth && Object.hasOwn(truth.fields, field) && !(state.entities[id] && Object.hasOwn(state.entities[id].fields, field));
}

export function hiddenGlobal(state: State, name: string): boolean {
  const of = seen.get(state);
  return !!of && Object.hasOwn(of.truth.game, name) && !Object.hasOwn(state.game, name);
}

/** A field that is private and that no `visible` hides, of its own or of its kind: an engine's view would leak it. */
export function leaks(registry: Registry, kind: string, field: string): boolean {
  const spec = registry.kinds.get(kind);
  const held = spec?.fields.get(field);
  return !!held && !held.public && held.visible === undefined && spec!.visible === undefined;
}

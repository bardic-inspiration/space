import type { Value } from '../core.ts';
import type { StateCache } from '../log/cursor.ts';
import type { Presentation } from './presentation.ts';
import type { BoardPoint, CheckContext, EffectDoc, PresentationDoc } from './types.ts';

export function bindEffects(ctx: CheckContext, doc: PresentationDoc['effects']) {
  const effects = new Map<string, EffectDoc>();
  for (const [name, effect] of Object.entries(doc?.signal ?? {})) {
    const path = `effects.signal.${name}`;
    const signal = ctx.registry.signals.get(name);
    if (!signal) {
      ctx.issue(path, `the ruleset declares no signal "${name}"`);
      continue;
    }
    const line = effect.kind === 'line' || effect.kind === 'projectile';
    const area = effect.kind === 'area';
    const needed = { from: line, to: !!effect.kind && !area, cells: area };
    let valid = true;
    for (const key of ['from', 'to', 'cells'] as const) {
      const arg = effect[key];
      const type = arg && signal.params.get(arg);
      if (!needed[key] && arg === undefined) continue;
      if (needed[key] && type && (key === 'cells' ? type.k === 'list' && type.of.k === 'cell'
        : type.k === 'ref' || (effect.kind !== 'entity' && type.k === 'cell'))) continue;
      ctx.issue(`${path}.${key}`, `expected ${needed[key] ? 'a compatible signal argument' : 'no binding'} for ${key}`);
      valid = false;
    }
    if (valid) effects.set(name, effect);
  }
  return effects;
}

export type Effect = { color?: string } & (
  | { kind: 'point' | 'entity'; point: BoardPoint; delta?: number; label?: string }
  | { kind: 'cells' | 'area' | 'line' | 'projectile'; points: BoardPoint[] }
);
type Locate = (id: string) => BoardPoint | null;

function cell(value: Value): BoardPoint | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { x, y } = value;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    ? { x: x + 0.5, y: y + 0.5 } : null;
}

/** Reduce a circle or sector to board vertices before projecting into the tilted view. */
function region(center: BoardPoint, radius: number, toward: BoardPoint | null, angle: Value): BoardPoint[] {
  let start = 0;
  let arc = 2 * Math.PI;
  const points: BoardPoint[] = [];
  if (angle !== undefined || toward) {
    if (!toward || typeof angle !== 'number' || angle <= 0 || angle > 360) return [];
    if (center.x === toward.x && center.y === toward.y) return [];
    arc = angle * Math.PI / 180;
    start = Math.atan2(toward.y - center.y, toward.x - center.x) - arc / 2;
    points.push(center);
  }
  for (let i = 0; i <= 64; i++) {
    const a = start + arc * i / 64;
    points.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) });
  }
  return points;
}

/** Only explicit paths imply motion. A footprint never implies a hit on its occupants. */
export function geometry(args: Record<string, Value>, locate: Locate, override?: EffectDoc): Effect[] {
  const point = (v: Value) => typeof v === 'string' ? locate(v) : cell(v);
  const effects: Effect[] = [];
  const kind = override?.kind;
  const from = point(override?.from ? args[override.from] : args.source ?? args.from ?? args.actor ?? args.attacker);
  const to = point(override?.to ? args[override.to] : args.target ?? args.to ?? args.at);
  const cells = override?.cells ? args[override.cells] : args.cells;
  if ((!kind || kind === 'area') && Array.isArray(cells)) {
    const points = cells.map(cell).filter((p) => p !== null);
    if (points.length) effects.push({ kind: 'cells', points });
  }
  if (!kind && Array.isArray(args.polygon)) {
    const points = args.polygon.map(point);
    if (points.length >= 3 && points.every((p) => p !== null)) effects.push({ kind: 'area', points });
  }
  const center = point(args.center);
  if (!kind && center && typeof args.radius === 'number' && args.radius > 0) {
    const toward = point(args.toward);
    if (args.toward === undefined || toward) {
      const points = region(center, args.radius, toward, args.angle);
      if (points.length) effects.push({ kind: 'area', points });
    }
  }
  if (!kind && Array.isArray(args.trajectory)) {
    const points = args.trajectory.map(point);
    if (points.length >= 2 && points.every((p) => p !== null)) effects.push({ kind: 'projectile', points });
  } else if (from && to && (!kind || kind === 'line' || kind === 'projectile')) {
    effects.push({ kind: kind ?? (args.projectile === true ? 'projectile' : 'line'), points: [from, to] });
  } else if (to && (kind === 'point' || (!kind && args.at && !effects.length))) {
    effects.push({ kind: 'point', point: to });
  }
  if (to && (kind === 'entity' || override?.flash)) effects.push({ kind: 'entity', point: to });
  const affected = Array.isArray(args.affected) ? args.affected : [args.affected];
  for (const id of new Set(affected)) {
    const at = typeof id === 'string' && locate(id);
    if (at && !effects.some((e) => e.kind === 'entity' && e.point === at)) effects.push({ kind: 'entity', point: at });
  }
  if (override?.color) for (const effect of effects) effect.color = override.color;
  return effects;
}

/** Cursor counts entries applied, even when a signal leaves the state object unchanged. */
export function effectsAt(look: Presentation, cache: StateCache, cursor: number, locate: Locate): Effect[] {
  const { log } = cache;
  const event = log[cursor - 1];
  if (!event || event.seq <= look.scenario.setup.length) return [];
  if (event.t === 'signal') return geometry(event.args, locate, look.effects.get(event.name));
  if (event.t === 'intent') {
    const { params } = event;
    const actor = params.target && look.registry.intents.get(event.intent)?.params.find(({ type, name }) =>
      type.k === 'ref' && type.kind === name && name !== 'target');
    return geometry(actor ? { actor: params[actor.name], ...params } : params, locate);
  }
  if (event.t === 'ground') {
    const points = [cell(event.at)!];
    // Only gather writes already applied. A future write might be a different action.
    for (let i = event.seq - 1; event.cause !== undefined && i >= 0; i--) {
      const previous = log[i];
      if (previous.t !== 'ground' || previous.cause !== event.cause) break;
      points.push(cell(previous.at)!);
    }
    return [{ kind: 'cells', points: points.reverse() }];
  }
  if (event.t === 'set' && event.key === undefined && typeof event.value === 'number') {
    const { field, id, value } = event;
    const point = locate(id);
    if (!point) return [];
    const cause = event.cause === undefined ? undefined : log[event.cause];
    const pool = cause?.t === 'signal' && cause.args.target === id &&
      (cause.name === `${field}.lose` || cause.name === `${field}.gain`);
    const tracked = look.tracked(cache.at(cursor), id).find((row) => row.field === field);
    // On a seek, reconstruct the preceding state only for a visible delta.
    if (!pool && !tracked) return [];
    const before = cache.at(event.seq).entities[id]?.fields[field];
    if (typeof before === 'number' && before !== value) {
      return [{ kind: 'entity', point, delta: value - before, label: tracked?.label ?? field }];
    }
  }
  return [];
}

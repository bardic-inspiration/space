// A mark: a glyph for each report of one type that an agent holds, on the
// cell the report names. What is recorded nowhere but in what an agent was
// told can be drawn from it.

import * as THREE from 'three';
import { showCell, showType, type Cell, type Value } from '../core.ts';
import { reader } from '../present/reader.ts';
import type { CheckContext, Frame, InstrumentDoc, ItemBase, Reader } from '../present/types.ts';
import type { BoardKit, Bound, Drawn, Form } from './form.ts';

export const GLYPHS = ['cross', 'dot', 'ring'] as const;
export type Glyph = (typeof GLYPHS)[number];

export interface BoundMark extends Bound {
  report: string;
  at: string;
  glyph: Glyph | { by: string; values: Record<string, string> };
  color: { fixed: string } | { by: string } | null;
  /** Each mark's board, read by the kind of the agent told, since `agent` is one. */
  boardFor?: Map<string, Reader>;
}

export interface MarkItem extends ItemBase {
  glyph: Glyph;
  /** Absent for the theme's ink. */
  color?: string;
}

const isGlyph = (value: unknown): value is Glyph => (GLYPHS as readonly unknown[]).includes(value);
const glyphs = `the glyphs are ${GLYPHS.join(', ')}`;

function check(name: string, doc: InstrumentDoc, ctx: CheckContext): BoundMark | undefined {
  const { registry } = ctx;
  if (doc.of !== undefined) ctx.issue('.of', 'a mark stands for a report, not an entity: it has no `of`');
  const report = doc.report === undefined ? undefined : registry.reports.get(doc.report);
  if (!report) {
    ctx.issue('.report', doc.report === undefined ? 'a mark needs `report`: the report type it draws' : `the ruleset declares no report "${doc.report}"`);
    return undefined;
  }
  const at = typeof doc.at === 'string' ? doc.at.trim() : undefined;
  const type = at === undefined ? undefined : report.fields.get(at);
  if (!type || showType(type) !== 'cell') {
    ctx.issue('.at', at === undefined ? 'a mark needs `at`: the field of the report that is its cell' : type ? `${report.name}.${at} is not a cell` : `${report.name} has no field "${at}"`);
    return undefined;
  }
  let glyph: BoundMark['glyph'] | undefined;
  if (isGlyph(doc.glyph)) glyph = doc.glyph;
  else if (typeof doc.glyph === 'object') {
    const { by, values } = doc.glyph;
    if (!report.fields.has(by)) ctx.issue('.glyph.by', `${report.name} has no field "${by}"`);
    else glyph = doc.glyph;
    for (const [value, one] of Object.entries(values)) if (!isGlyph(one)) ctx.issue(`.glyph.values.${value}`, `there is no glyph "${one}": ${glyphs}`);
  } else ctx.issue('.glyph', doc.glyph === undefined ? `a mark needs \`glyph\`: ${glyphs}` : `there is no glyph "${doc.glyph}": ${glyphs}`);
  if (!glyph) return undefined;

  const agents = [...registry.kinds.values()].filter((kind) => kind.agent);
  let color: BoundMark['color'] = null;
  if (typeof doc.color === 'string') color = { fixed: doc.color };
  else if (doc.color) {
    const { by } = doc.color;
    if (agents.some((kind) => kind.fields.has(by))) color = { by };
    else ctx.issue('.color.by', `no agent has a field "${by}"`);
  }
  let boardFor: BoundMark['boardFor'];
  if (doc.board !== undefined) {
    if (!ctx.boards) ctx.issue('.board', 'the file lists no `boards`');
    else {
      // Read for each kind of agent it makes sense for; refused only when it makes sense for none.
      const refused: string[] = [];
      boardFor = new Map();
      for (const kind of agents) {
        const found = reader({ ...ctx, issue: (_, message) => refused.push(message) }, doc.board, '.board', { expect: ['string', 'seat'], vars: { agent: kind.name } });
        if (found) boardFor.set(kind.name, found.read);
      }
      if (boardFor.size === 0) {
        for (const message of new Set(refused)) ctx.issue('.board', message);
        return undefined;
      }
    }
  }
  return { name, doc, report: report.name, at: at!, glyph, color, boardFor };
}

function layout(bound: BoundMark, frame: Frame): MarkItem[] {
  const { state } = frame;
  return Object.keys(state.experience).flatMap((agent) => {
    const entity = state.entities[agent];
    if (!entity) return [];
    const read = bound.boardFor?.get(entity.kind);
    // An agent the expression says nothing of has no board to mark.
    if (bound.boardFor && !read) return [];
    const of = read?.(state, undefined, { agent });
    if (of === null) return [];
    const board = of === undefined ? undefined : String(of);
    const color = !bound.color ? undefined : 'fixed' in bound.color ? bound.color.fixed : frame.colorBy(bound.color.by, entity.fields[bound.color.by] as Value);
    return Object.entries(state.experience[agent][bound.report] ?? {}).flatMap(([key, held]): MarkItem[] => {
      const fields = held.current?.fields;
      if (!fields) return [];
      const cell = fields[bound.at] as unknown as Cell;
      const point = frame.locate({ cell });
      const glyph = typeof bound.glyph === 'string' ? bound.glyph : bound.glyph.values[String(fields[bound.glyph.by])];
      if (!point || !isGlyph(glyph)) return [];
      return [{
        key: `${bound.name}:${agent}:${key}`, instrument: bound.name, point, glyph, color, dim: false, ...(board === undefined ? {} : { board }),
        label: `${glyph} at ${showCell(cell)}: ${bound.report} told to ${agent}`,
      }];
    });
  });
}

function mount(_bound: BoundMark, kit: BoardKit): Drawn<MarkItem> {
  const geometry: Record<Glyph, THREE.BufferGeometry> = {
    cross: new THREE.PlaneGeometry(0.62, 0.13).rotateX(-Math.PI / 2),
    dot: new THREE.CircleGeometry(0.13, 24).rotateX(-Math.PI / 2),
    ring: new THREE.RingGeometry(0.17, 0.27, 32).rotateX(-Math.PI / 2),
  };
  const held = new Map<string, { group: THREE.Group; look: string }>();
  const remove = (group: THREE.Group) => {
    kit.group.remove(group);
    group.traverse((object) => ((object as THREE.Mesh).material as THREE.Material | undefined)?.dispose());
  };

  return {
    update(items) {
      const theme = kit.theme();
      const seen = new Set<string>();
      for (const item of items) {
        if (!item.point) continue;
        seen.add(item.key);
        const look = `${item.glyph}|${item.color ?? theme.ink}|${item.point.x},${item.point.y},${item.point.h}`;
        const entry = held.get(item.key);
        if (entry?.look === look) continue;
        if (entry) remove(entry.group);
        const group = new THREE.Group();
        const material = new THREE.MeshBasicMaterial({ color: item.color ?? theme.ink });
        for (const turn of item.glyph === 'cross' ? [Math.PI / 4, -Math.PI / 4] : [0]) {
          const mesh = new THREE.Mesh(geometry[item.glyph], material);
          mesh.rotation.y = turn;
          group.add(mesh);
        }
        group.position.set(item.point.x, (item.point.h ?? 0) + 0.09, item.point.y);
        kit.group.add(group);
        held.set(item.key, { group, look });
      }
      for (const [key, entry] of held) {
        if (seen.has(key)) continue;
        remove(entry.group);
        held.delete(key);
      }
    },
    // A mark is no thing of its own: a click goes through to what it lies on.
    pick: () => null,
    dispose() {
      for (const entry of held.values()) remove(entry.group);
      held.clear();
      for (const one of Object.values(geometry)) one.dispose();
    },
  };
}

export const markForm: Form<BoundMark, MarkItem> = { id: 'mark', role: 'component', check, layout, mount, inline: () => null };

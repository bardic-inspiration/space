// An area: an entity that covers the cells of a `list<cell>`, drawn as one
// outlined shape over them.

import * as THREE from 'three';
import type { Cell } from '../core.ts';
import { reader } from '../present/reader.ts';
import type { BoardPoint, CheckContext, Frame, InstrumentDoc, ItemBase, Reader } from '../present/types.ts';
import { checkCommon, colorOf, isDim, subjects, type Common } from './component.ts';
import type { BoardKit, Drawn, Form } from './form.ts';

export interface BoundArea extends Common {
  cells: Reader;
}

export interface AreaItem extends ItemBase {
  cells: BoardPoint[];
  color: string;
}

function check(name: string, doc: InstrumentDoc, ctx: CheckContext): BoundArea | undefined {
  const common = checkCommon(name, doc, ctx);
  if (!common) return undefined;
  if (!common.of) {
    ctx.issue('.of', 'an area stands for an entity: it needs `of`');
    return undefined;
  }
  if (doc.cells === undefined) {
    ctx.issue('.cells', 'an area needs `cells`: the cells it covers');
    return undefined;
  }
  const cells = reader(ctx, doc.cells, '.cells', { of: common.of, expect: 'list<cell>' });
  return cells && { ...common, cells: cells.read };
}

const layout = (bound: BoundArea, frame: Frame): AreaItem[] => subjects(bound, frame).flatMap((id) => {
  const held = bound.cells(frame.state, id) as unknown as Cell[] | null;
  const cells = (held ?? []).flatMap((cell) => frame.locate({ cell }) ?? []);
  if (cells.length === 0) return [];
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const point = { x: mean(cells.map((cell) => cell.x)), y: mean(cells.map((cell) => cell.y)), ...(cells[0].h === undefined ? {} : { h: Math.max(...cells.map((cell) => cell.h!)) }) };
  return [{ key: `${bound.name}:${id}`, instrument: bound.name, entity: id, point, cells, label: id!, dim: isDim(bound, frame, id), color: colorOf(bound, frame, id, '#7d8590') }];
});

/** How far the shape keeps inside the edge of its cells, so that two that touch are told apart. */
const INSET = 0.1;
const EDGE = 0.07;

/** The flat rectangles of a shape over cells: its ground, and the bars of its one outline. */
export function shapeOf(cells: BoardPoint[], inset = INSET): { fill: [number, number, number, number, number][]; edge: [number, number, number, number, number][] } {
  const fill: [number, number, number, number, number][] = [];
  const edge: [number, number, number, number, number][] = [];
  const held = new Set(cells.map((cell) => `${cell.x},${cell.y}`));
  const has = (x: number, y: number) => held.has(`${x},${y}`);
  for (const { x, y, h = 0 } of cells) {
    const [left, right, up, down] = [has(x - 1, y), has(x + 1, y), has(x, y - 1), has(x, y + 1)];
    const x0 = x - 0.5 + (left ? 0 : inset);
    const x1 = x + 0.5 - (right ? 0 : inset);
    const y0 = y - 0.5 + (up ? 0 : inset);
    const y1 = y + 0.5 - (down ? 0 : inset);
    fill.push([x0, y0, x1, y1, h]);
    if (!up) edge.push([x0, y0, x1, y0 + EDGE, h]);
    if (!down) edge.push([x0, y1 - EDGE, x1, y1, h]);
    if (!left) edge.push([x0, y0, x0 + EDGE, y1, h]);
    if (!right) edge.push([x1 - EDGE, y0, x1, y1, h]);
  }
  return { fill, edge };
}

function mount(bound: BoundArea, kit: BoardKit): Drawn<AreaItem> {
  const held = new Map<string, { group: THREE.Group; look: string }>();
  let last: AreaItem[] = [];
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  const build = (item: AreaItem): THREE.Group => {
    const theme = kit.theme();
    const group = new THREE.Group();
    const color = item.dim ? theme.dim : item.color;
    const { fill, edge } = shapeOf(item.cells);
    const add = (parts: typeof fill, material: THREE.Material, lift: number) => {
      for (const [x0, y0, x1, y1, h] of parts) {
        const mesh = new THREE.Mesh(plane, material);
        mesh.scale.set(x1 - x0, 1, y1 - y0);
        mesh.position.set((x0 + x1) / 2, h + lift, (y0 + y1) / 2);
        group.add(mesh);
      }
    };
    add(fill, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: item.dim ? 0.2 : 0.45, depthWrite: false }), 0.04);
    add(edge, new THREE.MeshBasicMaterial({ color }), 0.05);
    return group;
  };
  const remove = (group: THREE.Group) => {
    kit.group.remove(group);
    group.traverse((object) => ((object as THREE.Mesh).material as THREE.Material | undefined)?.dispose());
  };

  return {
    update(items) {
      const theme = kit.theme();
      const seen = new Set<string>();
      for (const item of items) {
        seen.add(item.key);
        const look = `${item.color}|${item.dim}|${theme.dim}|${item.cells.map((cell) => `${cell.x},${cell.y},${cell.h}`).join(';')}`;
        const entry = held.get(item.key);
        if (entry?.look === look) continue;
        if (entry) remove(entry.group);
        const group = build(item);
        kit.group.add(group);
        held.set(item.key, { group, look });
      }
      for (const [key, entry] of held) {
        if (seen.has(key)) continue;
        remove(entry.group);
        held.delete(key);
      }
      last = items;
    },
    pick(ground, sight) {
      for (const item of last) {
        const hit = item.cells.some((cell) => {
          const point = sight && cell.h !== undefined ? sight(cell.h) : ground;
          return Math.abs(point.x - cell.x) <= 0.5 && Math.abs(point.y - cell.y) <= 0.5;
        });
        if (hit) return { instrument: bound.name, entity: item.entity, label: item.label, ...(item.point!.h === undefined ? {} : { height: item.point!.h }) };
      }
      return null;
    },
    dispose() {
      for (const entry of held.values()) remove(entry.group);
      held.clear();
      plane.dispose();
    },
  };
}

export const areaForm: Form<BoundArea, AreaItem> = { id: 'area', role: 'component', check, layout, mount, inline: () => null };

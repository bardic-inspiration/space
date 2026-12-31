// A token: an entity with a place to stand, drawn as a round chip with an
// icon and a ring in its color. Several in one cell fan out inside it. On a
// map with levels it stands at its height, and one over another is moved
// aside so that both show (`docs/board.md`).

import * as THREE from 'three';
import type { Cell, SpaceMap } from '../core.ts';
import { reader } from '../present/reader.ts';
import { fill, parseTemplate, type Part } from '../present/template.ts';
import type { CheckContext, Footprint, Frame, InlineNode, InstrumentDoc, ItemBase, Reader } from '../present/types.ts';
import type { State } from '../core.ts';
import { checkCommon, colorOf, fieldScope, isDim, pointOf, subjects, type Common } from './component.ts';
import type { BoardKit, Drawn, Form, Subject } from './form.ts';
import { paintIcon } from './icons.ts';
import { artMaterial, discard, fadeArt, layArt, standArt } from './image.ts';
import type { PlacedArt } from '../present/art.ts';
import { GROUND_ORDER, reliefOf, standing } from './relief.ts';

export interface BoundToken extends Common {
  label: Part[];
  icon?: string;
  size?: Reader;
}

export interface TokenItem extends ItemBase {
  color: string;
  icon?: string;
  /** Smaller when it shares its cell. */
  scale: number;
  /** The square it covers from its lowest corner, when that is more than one cell. */
  foot?: { x: number; y: number; size: number };
  /** How many levels it is above the ground under it, when it is off it. */
  up?: number;
  /** Something solid, or a larger piece, is over it: it is outlined through that. */
  covered?: true;
  /** How many pieces on its level it is drawn on top of, as a rider on a mount. */
  over?: number;
  /** The image the look gives it, drawn in place of its face: `size` cells wide for each cell of its footprint. Or the model, stood on its counter. */
  art?: PlacedArt;
}

function check(name: string, doc: InstrumentDoc, ctx: CheckContext): BoundToken | undefined {
  const common = checkCommon(name, doc, ctx);
  if (!common) return undefined;
  if (!common.of) {
    ctx.issue('.of', 'a token stands for an entity: it needs `of`');
    return undefined;
  }
  if (doc.at === undefined) ctx.issue('.at', 'a token needs `at`: where it stands');
  const label = parseTemplate(doc.label ?? '{id}');
  const kind = ctx.registry.kinds.get(common.of)!;
  for (const part of label) {
    if ('path' in part && part.path[0] !== 'id' && !kind.fields.has(part.path[0])) ctx.issue('.label', `${kind.name} has no field "${part.path[0]}"`);
  }
  if (Array.isArray(doc.size)) ctx.issue('.size', 'a token\'s `size` is the cells it covers on a side, not a width and a height');
  const size = doc.size === undefined || Array.isArray(doc.size) ? undefined : reader(ctx, doc.size, '.size', { of: common.of, expect: 'int' })?.read;
  return { ...common, label, icon: doc.icon, size };
}

/** The color of a piece that no field colors. */
export const NEUTRAL = '#7d8590';

function describe(bound: BoundToken, frame: Frame, id: string, neutral: string): Omit<TokenItem, 'point' | 'scale'> {
  const label = fill(bound.label, fieldScope(bound, frame, id), frame.registry, frame.state);
  const icons = bound.doc.icons;
  return {
    key: `${bound.name}:${id}`, instrument: bound.name, entity: id,
    label,
    dim: isDim(bound, frame, id), color: colorOf(bound, frame, id, neutral),
    icon: icons && Object.hasOwn(icons, label) ? icons[label] : bound.icon,
  };
}

/** The square a token's entity covers on a state (`docs/building.md`). */
export function footprintOf(bound: BoundToken, state: State, id: string): Footprint {
  if (!bound.size) return { size: 1 };
  const value = bound.size(state, id);
  return typeof value === 'number' && Number.isFinite(value) ? { size: Math.max(1, Math.floor(value)) } : { size: 1, unresolved: true };
}

/**
 * Stands a piece on a map: over the square it covers, `size` cells on a side
 * from `corner`, and marked for how it stands to the ground under and over it.
 * With no corner, the square is the one about its point.
 */
export function stand(item: TokenItem, size: number, corner: Cell | undefined, map: SpaceMap | undefined): TokenItem {
  if (!item.point || (size === 1 && item.point.h === undefined)) return item;
  const middle = item.point;
  const from = corner ?? { x: Math.floor(middle.x - size / 2 + 0.5), y: Math.floor(middle.y - size / 2 + 0.5), z: middle.h };
  if (size > 1) {
    item.foot = { x: from.x, y: from.y, size };
    if (corner) item.point = { ...middle, x: from.x + size / 2, y: from.y + size / 2 };
  }
  const relief = map && reliefOf(map);
  if (relief) {
    const { up, covered } = standing(map!, relief, from, size);
    if (up > 0) item.up = up;
    if (covered) item.covered = true;
  }
  return item;
}

/** Keeps the pieces of one layout apart: those whose squares overlap, and those that share a cell, which fan out inside it. */
export function spread(items: TokenItem[]): TokenItem[] {
  separate(items);
  const sharing = new Map<string, TokenItem[]>();
  for (const item of items) {
    if (!item.point) continue;
    const key = `${item.point.x},${item.point.y},${item.point.h},${item.foot?.size}`;
    sharing.set(key, [...(sharing.get(key) ?? []), item]);
  }
  for (const group of sharing.values()) {
    if (group.length < 2) continue;
    group.forEach((item, index) => {
      const angle = (index / group.length) * Math.PI * 2 - Math.PI / 2;
      item.point = { ...item.point!, x: item.point!.x + Math.cos(angle) * 0.23, y: item.point!.y + Math.sin(angle) * 0.23 };
      item.scale = group.length > 4 ? 0.42 : 0.55;
    });
  }
  return items;
}

function layout(bound: BoundToken, frame: Frame): TokenItem[] {
  return spread(subjects(bound, frame).map((id): TokenItem => {
    const item: TokenItem = { ...describe(bound, frame, id!, NEUTRAL), point: pointOf(bound, frame, id), scale: 1 };
    const { size } = footprintOf(bound, frame.state, id!);
    // One cell on flat ground stands where its point is: its cell is not read again.
    if (!item.point || (size === 1 && item.point.h === undefined)) return item;
    const cell = bound.at && 'cell' in bound.at ? bound.at.cell(frame.state, id) as unknown as Cell : undefined;
    return stand(item, size, cell, frame.map);
  }));
}

/** The square a piece covers. */
const footOf = (item: TokenItem) => item.foot ?? { x: Math.floor(item.point!.x), y: Math.floor(item.point!.y), size: 1 };

/**
 * Keeps pieces whose squares overlap apart, short of those that fan out. On
 * different levels they are moved along a diagonal, the higher up and to the
 * right. A larger one above hides the smaller all the same, so that is
 * marked as covered. On one level the smaller lies on the larger.
 */
function separate(items: TokenItem[]): void {
  const placed = items.filter((item) => item.point);
  if (!placed.some((item) => item.foot || item.point!.h !== undefined)) return;
  const height = (item: TokenItem) => item.point!.h ?? 0;
  const moves = placed.map((item, index) => {
    const foot = footOf(item);
    const levels = new Set([height(item)]);
    for (const [at, other] of placed.entries()) {
      if (other === item) continue;
      const its = footOf(other);
      if (its.x >= foot.x + foot.size || foot.x >= its.x + its.size || its.y >= foot.y + foot.size || foot.y >= its.y + its.size) continue;
      const same = its.x === foot.x && its.y === foot.y && its.size === foot.size;
      if (height(other) === height(item)) {
        if (its.size > foot.size || (its.size === foot.size && !same && at < index)) item.over = (item.over ?? 0) + 1;
      } else if (same) levels.add(height(other));
      else if (its.size > foot.size && height(other) > height(item)) item.covered = true;
    }
    const sorted = [...levels].sort((a, b) => a - b);
    // From one end of the diagonal to the other, however many levels share the column.
    return sorted.length < 2 ? 0 : (sorted.indexOf(height(item)) / (sorted.length - 1) - 0.5) * APART * foot.size;
  });
  placed.forEach((item, index) => {
    if (moves[index]) item.point = { ...item.point!, x: item.point!.x + moves[index], y: item.point!.y - moves[index] };
  });
}

/** How far the lowest and the highest piece of a column are moved apart, each way, in cells. */
const APART = 0.44;
const RADIUS = 0.437;
/** How far a counter's face is over the floor it stands on. */
const FACE = 0.147;

function mount(bound: BoundToken, kit: BoardKit): Drawn<TokenItem> {
  const rim = new THREE.CylinderGeometry(RADIUS, RADIUS, 0.11, 64);
  const face = new THREE.CircleGeometry(RADIUS, 64);
  const shadow = new THREE.PlaneGeometry(1.25, 1.25);
  const outline = new THREE.RingGeometry(RADIUS - 0.05, RADIUS + 0.03, 64);
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 1, 8);
  const square = new THREE.PlaneGeometry(1, 1);
  const held = new Map<string, { group: THREE.Group; look: string }>();
  let last: TokenItem[] = [];

  const build = (item: TokenItem): THREE.Group => {
    const theme = kit.theme();
    const group = new THREE.Group();
    const disc = new THREE.Group();
    const color = new THREE.Color(item.dim ? theme.dim : item.color);
    const edge = new THREE.Mesh(rim, new THREE.MeshLambertMaterial({ color: color.clone().multiplyScalar(0.42) }));
    edge.position.y = 0.055;
    const glyph = item.icon ?? item.label.slice(0, 2);
    const ink = (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) > 0.39 ? '#191918' : '#fffdf4';
    const texture = kit.texture(`counter|${glyph}|${color.getHexString()}`, 192, 192, (ctx, size) => {
      const gradient = ctx.createLinearGradient(0, 0, size * 0.45, size);
      gradient.addColorStop(0, color.clone().multiplyScalar(1.55).getStyle());
      gradient.addColorStop(1, color.getStyle());
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
      ctx.beginPath();
      ctx.arc(96, 96, 86, 0, 2 * Math.PI);
      ctx.strokeStyle = 'rgba(255,255,255,0.52)';
      ctx.lineWidth = 3;
      ctx.stroke();
      if (glyph) {
        ctx.translate(30, 30);
        paintIcon(ctx, glyph, 132, ink);
      }
    });
    // The look's image stands in for the face, once it is read. The rim keeps the piece's color.
    const image = item.art && !item.art.model ? kit.image(item.art) : null;
    const figure = item.art?.model ? kit.model(item.art) : null;
    const pictured = (options: THREE.MeshBasicMaterialParameters = {}) => {
      const mesh = new THREE.Mesh(square, artMaterial(image!, options));
      layArt(mesh, image!, item.art!, { x: 0, y: 0.113, z: 0 });
      return mesh;
    };
    const top = image ? pictured(item.dim ? { opacity: 0.45 } : {}) : new THREE.Mesh(face, new THREE.MeshBasicMaterial({ map: texture }));
    top.rotation.x = -Math.PI / 2;
    if (!image) top.position.y = 0.112;
    const shade = new THREE.Mesh(shadow, new THREE.MeshBasicMaterial({
      map: kit.texture('counter-shadow', 128, 128, (ctx) => {
        const gradient = ctx.createRadialGradient(64, 64, 32, 64, 64, 64);
        gradient.addColorStop(0, 'rgba(16,12,4,.6)');
        gradient.addColorStop(0.4, 'rgba(16,12,4,.28)');
        gradient.addColorStop(1, 'rgba(16,12,4,0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 128, 128);
      }), transparent: true, depthWrite: false,
    }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.set(0.06, 0, 0.085);
    disc.add(shade, edge, top);
    const width = item.scale * (item.foot?.size ?? 1);
    disc.scale.set(width, item.dim ? item.scale * 0.3 : item.scale, width);
    group.add(disc);
    if (figure) {
      // The look's model stands on the counter, which keeps the piece's color and its footprint.
      const stood = standArt(figure(), item.art!, { x: 0, y: 0.11 * disc.scale.y, z: 0 }, width);
      if (item.dim) fadeArt(stood, 0.35);
      group.add(stood);
    }
    if (item.covered) {
      // Drawn whatever is in front of it: its face, faint, in a firm ring.
      const through = { depthTest: false, transparent: true };
      const ghost = image ? pictured({ opacity: 0.4, ...through }) : new THREE.Mesh(face, new THREE.MeshBasicMaterial({ map: texture, opacity: 0.4, ...through }));
      const ring = new THREE.Mesh(outline, new THREE.MeshBasicMaterial({ color, ...through }));
      for (const [index, mesh] of [ghost, ring].entries()) {
        mesh.rotation.x = -Math.PI / 2;
        if (mesh === ghost && image) {
          mesh.position.multiplyScalar(width);
          mesh.scale.multiplyScalar(width);
        } else mesh.scale.setScalar(width);
        mesh.position.y = 0.113;
        mesh.renderOrder = 6 + index;
        group.add(mesh);
      }
    }
    if (item.point?.h !== undefined && !item.covered) {
      // Seen only where the ground hides it, as a pillar does when the board is tilted: drawn after the ground and before the pieces.
      const behind = new THREE.Mesh(outline, new THREE.MeshBasicMaterial({ color, depthFunc: THREE.GreaterDepth, depthWrite: false }));
      behind.rotation.x = -Math.PI / 2;
      behind.position.y = 0.113;
      behind.scale.setScalar(width);
      behind.renderOrder = GROUND_ORDER + 1;
      group.add(behind);
    }
    if (item.up) {
      // A stem to the ground it is over, seen when the board is tilted.
      const stem = new THREE.Mesh(pole, new THREE.MeshBasicMaterial({ color: theme.ink }));
      stem.scale.y = item.up;
      stem.position.y = -item.up / 2;
      const badge = kit.label(`↑${item.up}`, { size: 0.36, color: theme.ink, plate: theme.background });
      badge.position.set(width * 0.34, 0.2, -width * 0.34);
      group.add(stem, badge);
    }
    return group;
  };

  const remove = (group: THREE.Group) => {
    kit.group.remove(group);
    discard(group);
  };

  return {
    update(items, { animate }) {
      const theme = kit.theme();
      const seen = new Set<string>();
      for (const item of items) {
        if (!item.point) continue;
        seen.add(item.key);
        // An image is drawn once it is read: until then, and if it never is, the piece is as it is without.
        const art = item.art && `${item.art.asset}|${item.art.size}|${item.art.anchor}|${item.art.model?.turn}|${(item.art.model ? kit.model(item.art) : kit.image(item.art)) !== null}`;
        const look = `${item.color}|${item.label}|${item.dim}|${item.scale}|${item.icon}|${item.foot?.size}|${item.up}|${item.covered}|${theme.face}|${theme.ink}|${art}`;
        let entry = held.get(item.key);
        const fresh = !entry;
        if (!entry || entry.look !== look) {
          const group = build(item);
          if (entry) {
            group.position.copy(entry.group.position);
            remove(entry.group);
          }
          entry = { group, look };
          held.set(item.key, entry);
          kit.group.add(group);
        }
        kit.glide(entry.group, { x: item.point.x, y: (item.point.h ?? 0) + 0.035 + (item.over ?? 0) * 0.12, z: item.point.y }, animate && !fresh);
      }
      for (const [key, entry] of held) {
        if (seen.has(key)) continue;
        remove(entry.group);
        held.delete(key);
      }
      last = items;
    },
    pick(ground, sight) {
      // The one drawn uppermost wins, then the nearest, so a fan can be told apart. A large one also has the corners of its cells.
      let best: { item: TokenItem; rank: number; distance: number } | undefined;
      for (const item of last) {
        if (!item.point) continue;
        // The pointer is tried at the height of the counter's face.
        const point = sight && item.point.h !== undefined ? sight(item.point.h + FACE) : ground;
        const distance = Math.hypot(item.point.x - point.x, item.point.y - point.y);
        const foot = item.foot;
        const on = distance <= RADIUS * item.scale * (foot?.size ?? 1) + 0.04;
        if (!on && !(foot && point.x >= foot.x && point.y >= foot.y && point.x < foot.x + foot.size && point.y < foot.y + foot.size)) continue;
        const rank = on ? (item.point.h ?? 0) + (item.over ?? 0) * 0.12 : -1;
        if (!best || rank > best.rank || (rank === best.rank && distance < best.distance)) best = { item, rank, distance };
      }
      return best ? { instrument: bound.name, entity: best.item.entity, label: best.item.label, ...(best.item.point!.h === undefined ? {} : { height: best.item.point!.h }) } : null;
    },
    dispose() {
      for (const entry of held.values()) remove(entry.group);
      held.clear();
      rim.dispose();
      face.dispose();
      shadow.dispose();
      outline.dispose();
      pole.dispose();
      square.dispose();
    },
  };
}

/** A token inline: a chip in its color, with its label. */
function inline(bound: BoundToken, frame: Frame, subject: Subject): InlineNode | null {
  const id = subject.entity;
  if (id === undefined || 'value' in subject) return null;
  if (!frame.state.entities[id]) return { class: 'i-chip i-gone', children: [id] };
  const item = describe(bound, frame, id, NEUTRAL);
  return { class: `i-chip${item.dim ? ' i-dim' : ''}`, title: id, children: [{ class: 'i-dot', style: { background: item.dim ? 'var(--dim)' : item.color } }, item.label] };
}

export const tokenForm: Form<BoundToken, TokenItem> = { id: 'token', role: 'component', check, layout, mount, inline };

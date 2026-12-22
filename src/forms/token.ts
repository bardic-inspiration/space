// A token: an entity with a place to stand, drawn as a round chip with an
// icon and a ring in its color. Several in one cell fan out inside it.

import * as THREE from 'three';
import { fill, parseTemplate, type Part } from '../present/template.ts';
import type { CheckContext, Frame, InlineNode, InstrumentDoc, ItemBase } from '../present/types.ts';
import { checkCommon, colorOf, fieldScope, isDim, pointOf, subjects, type Common } from './component.ts';
import type { BoardKit, Drawn, Form, Subject } from './form.ts';
import { paintIcon } from './icons.ts';

export interface BoundToken extends Common {
  label: Part[];
  icon?: string;
}

export interface TokenItem extends ItemBase {
  color: string;
  icon?: string;
  /** Smaller when it shares its cell. */
  scale: number;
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
  return { ...common, label, icon: doc.icon };
}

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

function layout(bound: BoundToken, frame: Frame): TokenItem[] {
  const items = subjects(bound, frame).map((id) => ({ ...describe(bound, frame, id!, '#7d8590'), point: pointOf(bound, frame, id), scale: 1 }));
  // Several in one cell fan out inside it.
  const sharing = new Map<string, TokenItem[]>();
  for (const item of items) {
    if (!item.point) continue;
    const key = `${item.point.x},${item.point.y}`;
    sharing.set(key, [...(sharing.get(key) ?? []), item]);
  }
  for (const group of sharing.values()) {
    if (group.length < 2) continue;
    group.forEach((item, index) => {
      const angle = (index / group.length) * Math.PI * 2 - Math.PI / 2;
      item.point = { x: item.point!.x + Math.cos(angle) * 0.23, y: item.point!.y + Math.sin(angle) * 0.23 };
      item.scale = group.length > 4 ? 0.42 : 0.55;
    });
  }
  return items;
}

const RADIUS = 0.437;

function mount(bound: BoundToken, kit: BoardKit): Drawn<TokenItem> {
  const rim = new THREE.CylinderGeometry(RADIUS, RADIUS, 0.11, 64);
  const face = new THREE.CircleGeometry(RADIUS, 64);
  const shadow = new THREE.PlaneGeometry(1.25, 1.25);
  const held = new Map<string, { group: THREE.Group; look: string }>();
  let last: TokenItem[] = [];

  const build = (item: TokenItem): THREE.Group => {
    const theme = kit.theme();
    const group = new THREE.Group();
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
    const top = new THREE.Mesh(face, new THREE.MeshBasicMaterial({ map: texture }));
    top.rotation.x = -Math.PI / 2;
    top.position.y = 0.112;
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
    group.add(shade, edge, top);
    group.scale.set(item.scale, item.dim ? item.scale * 0.3 : item.scale, item.scale);
    return group;
  };

  const remove = (group: THREE.Group) => {
    kit.group.remove(group);
    for (const child of group.children) (child as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.dispose();
  };

  return {
    update(items, { animate }) {
      const theme = kit.theme();
      const seen = new Set<string>();
      for (const item of items) {
        if (!item.point) continue;
        seen.add(item.key);
        const look = `${item.color}|${item.label}|${item.dim}|${item.scale}|${item.icon}|${theme.face}|${theme.ink}`;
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
        kit.glide(entry.group, { x: item.point.x, y: 0.035, z: item.point.y }, animate && !fresh);
      }
      for (const [key, entry] of held) {
        if (seen.has(key)) continue;
        remove(entry.group);
        held.delete(key);
      }
      last = items;
    },
    pick(point) {
      // The nearest token under the point wins, so a fan can be told apart.
      let best: { item: TokenItem; distance: number } | undefined;
      for (const item of last) {
        if (!item.point) continue;
        const distance = Math.hypot(item.point.x - point.x, item.point.y - point.y);
        if (distance <= RADIUS * item.scale + 0.04 && (!best || distance < best.distance)) best = { item, distance };
      }
      return best ? { instrument: bound.name, entity: best.item.entity, label: best.item.label } : null;
    },
    dispose() {
      for (const entry of held.values()) remove(entry.group);
      held.clear();
      rim.dispose();
      face.dispose();
      shadow.dispose();
    },
  };
}

/** A token inline: a chip in its color, with its label. */
function inline(bound: BoundToken, frame: Frame, subject: Subject): InlineNode | null {
  const id = subject.entity;
  if (id === undefined || 'value' in subject) return null;
  if (!frame.state.entities[id]) return { class: 'i-chip i-gone', children: [id] };
  const item = describe(bound, frame, id, '#7d8590');
  return { class: `i-chip${item.dim ? ' i-dim' : ''}`, title: id, children: [{ class: 'i-dot', style: { background: item.dim ? 'var(--dim)' : item.color } }, item.label] };
}

export const tokenForm: Form<BoundToken, TokenItem> = { id: 'token', role: 'component', check, layout, mount, inline };

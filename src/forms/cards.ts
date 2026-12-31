// Cards: a `list<int>` or `list<string>`, drawn as a row of faces in list
// order. A face is a rank and a suit read from each card, or words. A list
// whose cards are nobody's to see is one card face down with its `count`.

import * as THREE from 'three';
import type { Value } from '../core.ts';
import { reader } from '../present/reader.ts';
import type { CheckContext, Frame, InlineNode, InstrumentDoc, ItemBase, Reader } from '../present/types.ts';
import { checkCommon, hiddenBinding, isDim, leaked, pointOf, subjects, type Common } from './component.ts';
import type { BoardKit, Drawn, Form, Subject } from './form.ts';
import { RED_SUITS, SUIT_SIGNS, paintSuit, rankText, suitName } from './icons.ts';
import { artMaterial } from './image.ts';
import { faceAsset, type ArtImage, type CardsArt } from '../present/art.ts';

export interface Face {
  rank?: string;
  suit?: string;
  text?: string;
  /** What the list holds for the card: `{card}` in the name of its image. */
  card?: Value;
}

export interface BoundCards extends Common {
  cards?: Reader;
  count?: Reader;
  rank?: Reader;
  suit?: Reader;
  text?: Reader;
  back: boolean;
  /** The ruleset hides the list from some seats. It is drawn as the referee sees it, and marked (S14). */
  hidden: boolean;
}

export interface CardsItem extends ItemBase {
  faces: Face[];
  /** How many cards a face-down pile holds, when that is all that is shown of it. */
  count?: number;
  back: boolean;
  hidden: boolean;
  /** The agent the board is seen as can't see the list or its count. */
  unknown?: true;
  /** Private, and hidden by nothing: shown to the agent, and marked. */
  leaked?: true;
  /** The images the look gives its faces and its back. */
  art?: CardsArt;
}

function check(name: string, doc: InstrumentDoc, ctx: CheckContext): BoundCards | undefined {
  const common = checkCommon(name, doc, ctx);
  if (!common) return undefined;
  if (doc.count !== undefined) {
    if (doc.cards !== undefined) ctx.issue('.count', 'a `count` is in place of `cards`');
    if (doc.back !== true) ctx.issue('.count', 'a `count` is for cards face down: `back: true`');
    if (doc.cards !== undefined || doc.back !== true) return undefined;
    const count = reader(ctx, doc.count, '.count', { of: common.of, expect: 'int' });
    return count && { ...common, count: count.read, back: true, hidden: false };
  }
  if (doc.cards === undefined) {
    ctx.issue('.cards', 'cards need `cards`: the list they show, or a `count` face down');
    return undefined;
  }
  const cards = reader(ctx, doc.cards, '.cards', { of: common.of, expect: ['list<int>', 'list<string>'] });
  if (!cards) return undefined;
  const card = cards.type === 'list<int>' ? 'int' : 'string';
  const face = (part: 'rank' | 'suit' | 'text') => (doc.face?.[part] === undefined
    ? undefined
    : reader(ctx, doc.face[part]!, `.face.${part}`, { of: common.of, vars: { card }, expect: part === 'text' ? 'string' : ['int', 'string'] })?.read);
  if (doc.face?.text !== undefined && (doc.face.rank !== undefined || doc.face.suit !== undefined)) ctx.issue('.face', 'a face is a `rank` and a `suit`, or `text`');
  return { ...common, cards: cards.read, rank: face('rank'), suit: face('suit'), text: face('text'), back: doc.back === true, hidden: hiddenBinding(ctx, common.of, doc.cards) };
}

function faceOf(bound: BoundCards, frame: Frame, id: string | undefined, card: Value): Face {
  return { ...shownOf(bound, frame, id, card), card };
}

function shownOf(bound: BoundCards, frame: Frame, id: string | undefined, card: Value): Face {
  if (!bound.text && !bound.rank && !bound.suit) return { text: String(card) };
  const part = (read: Reader | undefined, show: (value: Value) => string) => {
    if (!read) return undefined;
    const value = read(frame.state, id, { card });
    return value === null ? '?' : show(value);
  };
  if (bound.text) return { text: part(bound.text, String) };
  return { rank: part(bound.rank, rankText), suit: part(bound.suit, suitName) };
}

const layout = (bound: BoundCards, frame: Frame): CardsItem[] => subjects(bound, frame).flatMap((id): CardsItem[] => {
  const source = (bound.count ?? bound.cards)!;
  const read = source(frame.state, id);
  const of = `${bound.name}${id === undefined ? '' : ` of ${id}`}`;
  // What the agent can't see is one card face down.
  if (source.hidden?.(frame.state, id)) {
    return [{
      key: `${bound.name}:${id ?? ''}`, instrument: bound.name, entity: id, point: pointOf(bound, frame, id),
      label: `${of}: not known`, dim: isDim(bound, frame, id), faces: [{}], back: true, hidden: false, unknown: true as const,
    }];
  }
  // A list or a count that is unknown is not an empty one: nothing is drawn.
  if (read === null) return [];
  const count = bound.count ? Number(read) : undefined;
  const cards = (bound.cards ? read : []) as Value[];
  const leak = leaked(bound, frame, bound.count ? bound.doc.count : bound.doc.cards);
  return [{
    key: `${bound.name}:${id ?? ''}`, instrument: bound.name, entity: id, point: pointOf(bound, frame, id),
    label: `${of}${count === undefined ? '' : `: ${count} cards`}${leak ? ' (private, not hidden)' : ''}`, dim: isDim(bound, frame, id),
    faces: cards.map((card) => faceOf(bound, frame, id, card)), count, back: bound.back, hidden: bound.hidden, ...(leak ? { leaked: true as const } : {}),
  }];
});

/** The cards an item draws side by side: a counted pile is one. */
const drawnOf = (item: CardsItem): Face[] => (item.count === undefined ? item.faces : [{}]);

const WIDTH = 0.62;
const HEIGHT = 0.86;
const GAP = 0.08;
const showFace = (face: Face) => face.text ?? `${face.rank ?? ''}${SUIT_SIGNS[face.suit ?? ''] ?? face.suit ?? ''}`;

function paintFace(context: CanvasRenderingContext2D, w: number, h: number, face: Face | null, hidden: boolean, dim: boolean, leak: boolean): void {
  const r = w * 0.1;
  context.clearRect(0, 0, w, h);
  context.beginPath();
  context.roundRect(2, 2, w - 4, h - 4, r);
  context.fillStyle = face ? (dim ? '#c9c9c4' : '#fbfaf6') : '#31507f';
  context.fill();
  context.lineWidth = 3;
  context.strokeStyle = face ? '#8b8b86' : '#1f355a';
  context.stroke();
  if (!face) {
    context.strokeStyle = '#6f8fc4';
    context.lineWidth = 2;
    for (let i = -h; i < w; i += 14) {
      context.beginPath();
      context.moveTo(i, h - 8);
      context.lineTo(i + h, 8);
      context.stroke();
    }
    return;
  }
  const red = RED_SUITS.has(face.suit ?? '');
  context.fillStyle = dim ? '#77776f' : red ? '#b5483a' : '#20242b';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  if (face.text !== undefined) {
    context.font = `600 ${Math.min(h * 0.26, (w * 1.5) / Math.max(1, face.text.length))}px system-ui, sans-serif`;
    context.fillText(face.text, w / 2, h / 2);
  } else {
    context.font = `700 ${h * 0.36}px system-ui, sans-serif`;
    context.fillText(face.rank ?? '', w / 2, h * 0.3);
    if (face.suit && face.suit in SUIT_SIGNS) paintSuit(context, face.suit, w / 2, h * 0.68, h * 0.3);
    else if (face.suit) {
      context.font = `500 ${h * 0.16}px system-ui, sans-serif`;
      context.fillText(face.suit, w / 2, h * 0.7);
    }
  }
  if (hidden || leak) paintMark(context, w, h, leak);
}

/** Hidden from some seats: a mark in the corner. Private and hidden by nothing: one of another color. */
function paintMark(context: CanvasRenderingContext2D, w: number, h: number, leak: boolean): void {
  const r = w * 0.1;
  context.fillStyle = leak ? '#d9822b' : '#7a5bb0';
  context.beginPath();
  context.moveTo(w - 4, 4 + r);
  context.lineTo(w - 4, h * 0.26);
  context.lineTo(w - h * 0.26, 4);
  context.lineTo(w - 4 - r, 4);
  context.closePath();
  context.fill();
}

/** A face as the name of its image has it: rank and suit, such as `QD`, or its words. */
const faceName = (face: Face) => face.text ?? `${face.rank ?? ''}${(face.suit ?? '').slice(0, 1).toUpperCase()}`;

/** The image a card is drawn with, when the look gives one: its back when it is face down, and never the face then. */
function imageOf(item: CardsItem, shown: Face | null): ArtImage | undefined {
  if (!shown) return item.art?.back;
  const faces = item.art?.faces;
  return faces && { asset: faceAsset(faces.asset, faceName(shown), shown.card), key: faces.key };
}

function mount(bound: BoundCards, kit: BoardKit): Drawn<CardsItem> {
  const card = new THREE.PlaneGeometry(WIDTH, HEIGHT);
  const held = new Map<string, { group: THREE.Group; look: string; count: number }>();
  let last: CardsItem[] = [];

  return {
    update(items, { animate }) {
      const seen = new Set<string>();
      for (const item of items) {
        if (!item.point) continue;
        seen.add(item.key);
        let entry = held.get(item.key);
        if (!entry) {
          entry = { group: new THREE.Group(), look: '', count: 0 };
          held.set(item.key, entry);
          kit.group.add(entry.group);
        }
        entry.group.position.set(item.point.x, (item.point.h ?? 0) + 0.03, item.point.y);
        const faces = drawnOf(item);
        // An image is drawn once it is read: until then, and if it never is, the card is as it is without.
        const images = faces.map((face) => {
          const image = imageOf(item, item.back ? null : face);
          return image ? kit.image(image) : null;
        });
        const look = JSON.stringify([item.faces, item.dim, item.back, item.count, item.unknown, item.leaked, item.art, images.map((image) => image !== null)]);
        if (entry.look === look) continue;
        for (const child of [...entry.group.children]) {
          entry.group.remove(child);
          child.traverse((object) => ((object as THREE.Mesh).material as THREE.Material | undefined)?.dispose());
        }
        const span = faces.length * WIDTH + (faces.length - 1) * GAP;
        faces.forEach((face, index) => {
          const shown = item.back ? null : face;
          const key = `card|${shown ? showFace(shown) : 'back'}|${item.hidden}|${item.dim}|${item.leaked}`;
          const image = images[index];
          const mesh = new THREE.Mesh(card, image ? artMaterial(image, item.dim ? { opacity: 0.5 } : {}) : new THREE.MeshBasicMaterial({
            map: kit.texture(key, 124, 172, (context, w, h) => paintFace(context, w, h, shown, item.hidden, item.dim, item.leaked === true)), transparent: true,
          }));
          mesh.rotation.x = -Math.PI / 2;
          if (image && shown && (item.hidden || item.leaked)) {
            // The mark of what is hidden from some seats stays on a card that is a picture.
            const leak = item.leaked === true;
            const mark = new THREE.Mesh(card, new THREE.MeshBasicMaterial({
              map: kit.texture(`card-mark|${leak}`, 124, 172, (context, w, h) => {
                context.clearRect(0, 0, w, h);
                paintMark(context, w, h, leak);
              }), transparent: true, depthWrite: false,
            }));
            mark.position.z = 0.001;
            mark.renderOrder = 1;
            mesh.add(mark);
          }
          const to = { x: -span / 2 + WIDTH / 2 + index * (WIDTH + GAP), y: 0.002 * index, z: 0 };
          // A card that was not there before is dealt in.
          const dealt = animate && entry!.look !== '' && index >= entry!.count;
          mesh.position.set(to.x, dealt ? 0.9 : to.y, dealt ? -0.6 : to.z);
          entry!.group.add(mesh);
          kit.glide(mesh, to, dealt);
        });
        if (item.count !== undefined || item.unknown) {
          const theme = kit.theme();
          const label = kit.label(item.unknown ? '?' : String(item.count), { size: 0.34, color: theme.ink, plate: theme.background });
          label.position.set(0, 0.1, 0);
          entry.group.add(label);
        }
        entry.look = look;
        entry.count = faces.length;
      }
      for (const [key, entry] of held) {
        if (seen.has(key)) continue;
        kit.group.remove(entry.group);
        held.delete(key);
      }
      last = items;
    },
    pick(ground, sight) {
      const hit = last.find((item) => {
        const cards = drawnOf(item).length;
        if (!item.point || cards === 0) return false;
        const point = sight && item.point.h !== undefined ? sight(item.point.h) : ground;
        const span = cards * WIDTH + (cards - 1) * GAP;
        return Math.abs(point.x - item.point.x) <= span / 2 && Math.abs(point.y - item.point.y) <= HEIGHT / 2;
      });
      return hit ? { instrument: bound.name, entity: hit.entity, label: hit.count !== undefined || hit.unknown ? hit.label : `${hit.label}: ${hit.faces.map(showFace).join(' ')}`, ...(hit.point!.h === undefined ? {} : { height: hit.point!.h }) } : null;
    },
    dispose() {
      for (const entry of held.values()) kit.group.remove(entry.group);
      held.clear();
      card.dispose();
    },
  };
}

/** Cards inline: the faces a value written to the binding holds. */
function inline(bound: BoundCards, frame: Frame, subject: Subject): InlineNode | null {
  if (!('value' in subject) || !Array.isArray(subject.value)) return null;
  const faces = subject.value.map((card) => faceOf(bound, frame, subject.entity, card));
  if (faces.length === 0) return { class: 'i-cards i-none', children: ['no cards'] };
  return {
    class: `i-cards${bound.hidden ? ' i-hidden' : ''}`, title: bound.hidden ? 'hidden from some seats' : undefined,
    children: faces.map((face) => ({ class: `i-card${RED_SUITS.has(face.suit ?? '') ? ' i-red' : ''}`, children: [showFace(face)] })),
  };
}

export const cardsForm: Form<BoundCards, CardsItem> = { id: 'cards', role: 'component', check, layout, mount, inline };

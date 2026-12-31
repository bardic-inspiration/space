// A presentation file bound to one compiled variant. Each part is checked
// against the ruleset; a part that is refused falls back to its default, so
// a ruleset with no file at all is fully usable (S10).

import { showType, type Registry, Scenario, SpaceMap, State, Value } from '../core.ts';
import { entriesOf } from '../log/cursor.ts';
import { FORMS, PALETTE, isContainer, type Bound, type ContainerForm, type Form } from '../forms/index.ts';
import { footprintOf, type BoundToken } from '../forms/token.ts';
import { bindArt, type Art } from './art.ts';
import { bindTracked } from './tracked.ts';
import { bindEffects } from './effects.ts';
import { cardsInline, parseTemplate, type Part } from './template.ts';
import type { Footprint, Frame, InlineNode, InstrumentDoc, Issue, ItemBase, PresentationDoc, Reader, SentenceGroup, Where } from './types.ts';

export interface Instrument {
  name: string;
  form: Form;
  bound: Bound;
}

export interface Sentence {
  text: Part[];
  then: string[];
}

export interface Section {
  on: { global: string } | { signal: string };
  title: Part[];
}

export interface Presentation {
  hasTracked: boolean;
  tracked: ReturnType<typeof bindTracked>;
  effects: ReturnType<typeof bindEffects>;
  /** The file's id under `studio/presentation/<ruleset>/`, or `default` when there is none. */
  id: string;
  registry: Registry;
  scenario: Scenario;
  container?: Instrument & { form: ContainerForm };
  components: Instrument[];
  /** The key of an outcome that batches are split by, when the file names one. */
  outcome?: string;
  sections: Section[];
  sentences: Record<SentenceGroup, Map<string, Sentence>>;
  /** The names of the fields and globals the look shows as cards: what an instrument with faces reads, and what a sentence takes a face of. */
  drawn: ReadonlySet<string>;
  /** The report fields the look words as cards, by report type: those a sentence for the report takes a face of. */
  told: ReadonlyMap<string, ReadonlySet<string>>;
  /** The images the look draws in this scenario; absent when it has none for it. */
  art?: Art;
  /** The boards the map is drawn on, side by side; absent when there is one. */
  boards?: { key: string; title: string }[];
  /** Refusals, by path into the file. Each refused part fell back to its default. */
  issues: Issue[];
  /** Told of a refusal that only a later state shows: a board key that isn't listed. */
  onIssue?: (issue: Issue) => void;
  /** Expressions that could not be worked out once setup had run, each once. Not errors: the variant runs. */
  notes: Issue[];
  onNote?: (note: Issue) => void;
  /** `map` stands in for the scenario's own: a map being edited, drawn before it is saved or sound. */
  frame(state: State, map?: SpaceMap): Frame;
  /** The map the board draws, given the scenario's: the container may add places to it, or be one where there is none. */
  stage(map: SpaceMap | undefined): SpaceMap | undefined;
  /** Every instrument's items for one state: the container first. */
  layout(state: State, map?: SpaceMap): { instrument: Instrument; items: ItemBase[] }[];
  /** Whether the look gives the tokens of a kind a size. One that doesn't draws each over one cell. */
  sizes(kind: string): boolean;
  /** The square the board draws an entity over on a state: what Build checks before it puts one down. */
  footprint(state: State, id: string): Footprint;
  /** An entity as its instrument draws it inline: a token as a chip in its color. */
  inlineEntity(id: string, state: State): InlineNode;
  /** A value written to a field or global that an instrument is bound to, as that instrument draws it. */
  inlineValue(at: { kind: string; field: string; entity: string } | { global: string }, value: Value, state: State): InlineNode | null;
  /** The color of an agent's seat, where an instrument colors by a seat: the look's, or the default's. */
  seatColor(agent: string, state: State): string | undefined;
  /** A report's field that the look words as cards, drawn as cards; null for any other, or a value that holds none. */
  inlineTold(report: string, field: string, value: Value): InlineNode | null;
}

/** The instruments a ruleset gets with no file: a map when it has a space, and a token for every kind with exactly one cell field. */
export function defaultInstruments(registry: Registry): Record<string, InstrumentDoc> {
  const instruments: Record<string, InstrumentDoc> = {};
  if (registry.hasSpace) instruments.map = { form: 'map' };
  for (const kind of registry.kinds.values()) {
    const cells = [...kind.fields.values()].filter((field) => field.type.k === 'cell');
    // The seat it belongs to colors it, whatever the field is called.
    const seats = [...kind.fields.values()].filter((field) => field.type.k === 'seat');
    const side = seats.length === 1 ? seats[0].name : kind.fields.has('seat') ? 'seat' : undefined;
    if (cells.length === 0 && registry.hasSpace) {
      // A kind that covers cells. Of several lists, the one an entity can't start without is where it is.
      let lists = [...kind.fields.values()].filter((field) => showType(field.type) === 'list<cell>');
      if (lists.length > 1) lists = lists.filter((field) => field.default === undefined && field.init === undefined);
      if (lists.length === 1) instruments[kind.name] = { form: 'area', of: kind.name, cells: `self.${lists[0].name}`, ...(side ? { color: { by: side } } : {}) };
    }
    if (cells.length !== 1) continue;
    instruments[kind.name] = {
      form: 'token', of: kind.name, at: `self.${cells[0].name}`,
      label: kind.fields.get('name')?.type.k === 'string' ? '{name}' : '{id}',
      ...(side ? { color: { by: side } } : {}),
    };
  }
  return instruments;
}

const GROUPS: SentenceGroup[] = ['intent', 'signal', 'set', 'global', 'create', 'destroy', 'link', 'unlink', 'ground', 'observe', 'withdraw', 'memory'];

/**
 * `assets` reads a file of the look's folder, for its art. Without it the art is bound, and none of it is found.
 */
export function bindPresentation(doc: PresentationDoc | undefined, compiled: { registry: Registry; scenario: Scenario }, id = 'default', assets?: Art['open']): Presentation {
  const { registry, scenario } = compiled;
  const issues: Issue[] = [];
  const issue = (path: string, message: string) => issues.push({ path, message });
  if (doc && doc.presentation.ruleset !== registry.id) issue('presentation.ruleset', `written for ${doc.presentation.ruleset}, but the ruleset is ${registry.id}`);

  const boards = doc?.boards && registry.hasSpace ? Object.entries(doc.boards).map(([key, title]) => ({ key, title })) : undefined;
  if (doc?.boards && !registry.hasSpace) issue('boards', 'the ruleset declares no space, so it has no map to draw on a board');
  const keys = boards?.length ? boards.map((board) => board.key) : undefined;

  const notes: Issue[] = [];
  const noted = new Set<string>();
  /** Until setup has run, a global it writes isn't there to read, so a failure then says nothing about the look. */
  const failed = (path: string, reason: string, state: State) => {
    const entry = entriesOf(state);
    if (noted.has(path) || (entry !== undefined && entry <= scenario.setup.length)) return;
    noted.add(path);
    const note = { path, message: `could not be worked out at ${entry === undefined ? 'the start of play' : `entry ${entry}`}, and shows as unknown: ${reason}` };
    notes.push(note);
    presentation.onNote?.(note);
  };

  // Instruments. One that is refused is left out; with none listed, the defaults stand in.
  const bindAll = (docs: Record<string, InstrumentDoc>, report: boolean): Instrument[] => Object.entries(docs).flatMap(([name, instrument]) => {
    const form = FORMS[instrument.form];
    const at = `instruments.${name}`;
    if (!form) {
      if (report) issue(`${at}.form`, `there is no form "${instrument.form}": the forms are ${Object.keys(FORMS).join(', ')}`);
      return [];
    }
    const bound = form.check(name, instrument, { registry, scenario, boards: keys, issue: (path, message) => report && issue(`${at}${path}`, message), failed: (path, message, state) => failed(`${at}${path}`, message, state) });
    return bound ? [{ name, form, bound }] : [];
  });
  const listed = doc?.instruments && Object.keys(doc.instruments).length > 0;
  const fallback = defaultInstruments(registry);
  let instruments = listed ? bindAll(doc!.instruments!, true) : bindAll(fallback, false);
  const containers = instruments.filter((instrument) => isContainer(instrument.form));
  if (containers.length > 1) issue(`instruments.${containers[1].name}`, 'a ruleset has one map');
  // The others need a stage to stand on: a ruleset with a space always has its map.
  if (containers.length === 0 && registry.hasSpace) instruments = [...bindAll({ map: fallback.map }, false), ...instruments];
  const container = instruments.find((instrument) => isContainer(instrument.form)) as Presentation['container'];
  const components = instruments.filter((instrument) => !isContainer(instrument.form));

  // Colors: what the file gives, then the palette by first appearance in the scenario.
  const colors = new Map<string, Map<string, string>>();
  /** The palette without what the file gave to other values, so that two sides never look the same for it. */
  const paletteFor = (field: string): string[] => {
    const given = Object.values(doc?.colors?.[field] ?? {}).map((color) => color.toLowerCase());
    const free = PALETTE.filter((color) => !given.includes(color));
    return free.length > 0 ? free : PALETTE;
  };
  const colorBy = (field: string, value: Value): string => {
    let known = colors.get(field);
    if (!known) {
      colors.set(field, known = new Map());
      const given = doc?.colors?.[field] ?? {};
      const palette = paletteFor(field);
      let next = 0;
      for (const event of scenario.setup) {
        if (event.t !== 'create' || !(field in event.fields)) continue;
        const key = String(event.fields[field]);
        if (!known.has(key)) known.set(key, given[key] ?? palette[next++ % palette.length]);
      }
      for (const [key, color] of Object.entries(given)) known.set(key, color);
    }
    const key = String(value);
    const palette = paletteFor(field);
    if (!known.has(key)) known.set(key, palette[known.size % palette.length]);
    return known.get(key)!;
  };

  const sections: Section[] = (doc?.sections ?? []).flatMap((section, index) => {
    if ('global' in section.on && !registry.globals.has(section.on.global)) issue(`sections.${index}.on.global`, `the ruleset declares no global "${section.on.global}"`);
    else if ('signal' in section.on && !registry.signals.has(section.on.signal)) issue(`sections.${index}.on.signal`, `the ruleset declares no signal "${section.on.signal}"`);
    else return [{ on: section.on, title: parseTemplate(section.title) }];
    return [];
  });

  const report = (key: string) => (registry.reports.has(key) ? null : `the ruleset declares no report type "${key}"`);
  const known: Record<SentenceGroup, (key: string) => string | null> = {
    intent: (key) => (registry.intents.has(key) ? null : `the ruleset declares no intent "${key}"`),
    signal: (key) => (registry.signals.has(key) ? null : `the ruleset declares no signal "${key}"`),
    set: (key) => {
      const [kind, field] = key.split('.');
      const spec = registry.kinds.get(kind);
      return !spec ? `the ruleset declares no kind "${kind}"` : spec.fields.has(field ?? '') ? null : `${kind} has no field "${field}"`;
    },
    global: (key) => (registry.globals.has(key) ? null : `the ruleset declares no global "${key}"`),
    create: (key) => (registry.kinds.has(key) ? null : `the ruleset declares no kind "${key}"`),
    destroy: (key) => (registry.kinds.has(key) ? null : `the ruleset declares no kind "${key}"`),
    link: (key) => (registry.relations.has(key) ? null : `the ruleset declares no relation "${key}"`),
    unlink: (key) => (registry.relations.has(key) ? null : `the ruleset declares no relation "${key}"`),
    ground: (key) => (registry.cellLayers.has(key) ? null : `the ruleset declares no cell layer "${key}"`),
    observe: report,
    withdraw: report,
    memory: report,
  };
  const sentences = Object.fromEntries(GROUPS.map((group) => [group, new Map<string, Sentence>()])) as Presentation['sentences'];
  for (const group of GROUPS) {
    for (const [key, sentence] of Object.entries(doc?.sentences?.[group] ?? {})) {
      const reason = known[group](key);
      if (reason) {
        issue(`sentences.${group}.${key}`, reason);
        continue;
      }
      const then = typeof sentence === 'string' ? [] : sentence.then ?? [];
      const unknown = then.find((signal) => !registry.signals.has(signal));
      if (unknown !== undefined) issue(`sentences.${group}.${key}.then`, `the ruleset declares no signal "${unknown}"`);
      sentences[group].set(key, { text: parseTemplate(typeof sentence === 'string' ? sentence : sentence.text), then: unknown === undefined ? then : [] });
    }
  }

  // An instrument with faces draws a number alone as a list of one, `[self.played]`. What only decides which cards
  // are drawn is no card.
  const drawn = new Set<string>();
  for (const { bound } of instruments) {
    const { cards, face } = bound.doc;
    if (face === undefined || typeof cards !== 'string') continue;
    for (const [, name] of cards.matchAll(/\[\s*(?:self|game)\.(\w+)\s*\]/g)) drawn.add(name);
  }
  const told = new Map<string, Set<string>>();
  for (const [group, found] of Object.entries(sentences)) {
    for (const [key, { text }] of found) {
      for (const part of text) {
        if (!('path' in part) || part.path.at(-1) !== 'face') continue;
        if (['observe', 'withdraw', 'memory'].includes(group)) {
          if (part.path[0] === 'fields' && part.path.length === 3) told.set(key, (told.get(key) ?? new Set()).add(part.path[1]));
        } else if (['value', 'was'].includes(part.path[0])) drawn.add(group === 'set' ? key.split('.')[1] : key);
      }
    }
  }

  const stage = (map: SpaceMap | undefined): SpaceMap | undefined => (container?.form.stage ? container.form.stage(container.bound, map) : map);
  const frame = (state: State, given?: SpaceMap): Frame => {
    const map = stage(given ?? scenario.mapAt(state));
    return {
      registry, scenario, state, map, colorBy,
      locate: (where: Where) => (container && map ? container.form.locate(container.bound, map, where) : null),
    };
  };
  const tokenOf = (kind: string) => components.find((instrument) => instrument.form.id === 'token' && instrument.bound.of === kind);
  const reads = (instrument: Instrument, field: string, of: string | undefined) => {
    const source = String(instrument.bound.doc.cards ?? instrument.bound.doc.count ?? '').trim();
    return instrument.bound.of === of && source === (of === undefined ? `game.${field}` : `self.${field}`);
  };

  const art = bindArt(doc?.art, {
    registry, scenario, issue, failed, open: assets,
    instruments: new Map(instruments.map((instrument) => [instrument.name, { form: instrument.form.id, of: instrument.bound.of }])),
    late: (path, message) => {
      const found = { path, message };
      issues.push(found);
      presentation.onIssue?.(found);
    },
  });
  /** The items with the art they are drawn with. */
  const dressed = (instrument: Instrument, items: ItemBase[], state: State): ItemBase[] => {
    if (!art) return items;
    if (instrument.form.id === 'cards') {
      const cards = art.cards(instrument.name);
      return cards ? items.map((item) => ({ ...item, art: cards })) : items;
    }
    if (instrument.form.id !== 'token') return items;
    return items.map((item) => {
      const piece = item.entity === undefined ? undefined : art.piece(instrument.name, state, item.entity);
      return piece ? { ...item, art: piece } : item;
    });
  };

  const unlisted = new Set<string>();
  /** The items with their boards: one whose key isn't listed is drawn nowhere, and reported once. */
  const onBoards = (instrument: Instrument, items: ItemBase[], state: State): ItemBase[] => {
    if (!keys) return items;
    const { board } = instrument.bound as Bound & { board?: Reader };
    return items.flatMap((item) => {
      const read = board?.(state, item.entity);
      // What can't be said to be on a board is on none.
      if (read === null) return [];
      const key = board ? String(read) : item.board;
      if (key === undefined) return [item];
      if (keys.includes(key)) return [{ ...item, board: key }];
      const path = `instruments.${instrument.name}.board`;
      if (!unlisted.has(`${path} ${key}`)) {
        unlisted.add(`${path} ${key}`);
        const found = { path, message: `there is no board "${key}": the boards are ${keys.join(', ')}` };
        issues.push(found);
        presentation.onIssue?.(found);
      }
      return [];
    });
  };

  const presentation: Presentation = {
    boards: keys ? boards : undefined,
    hasTracked: !!doc?.tracked,
    tracked: bindTracked({ registry, scenario, issue, failed }, doc?.tracked),
    effects: bindEffects({ registry, scenario, issue }, doc?.effects),
    id, registry, scenario, container, components, outcome: doc?.outcome, sections, sentences, drawn, told, art, issues, notes, frame, stage,
    layout(state, map) {
      const at = frame(state, map);
      return (container ? [container, ...components] : components).map((instrument) => ({ instrument, items: dressed(instrument, onBoards(instrument, instrument.form.layout(instrument.bound, at), state), state) }));
    },
    sizes: (kind) => (tokenOf(kind)?.bound as BoundToken | undefined)?.size !== undefined,
    footprint(state, entity) {
      const kind = state.entities[entity]?.kind;
      const token = kind === undefined ? undefined : tokenOf(kind);
      return token ? footprintOf(token.bound as BoundToken, state, entity) : { size: 1 };
    },
    inlineEntity(entity, state) {
      const kind = state.entities[entity]?.kind;
      const token = kind === undefined ? undefined : tokenOf(kind);
      return token?.form.inline(token.bound, frame(state), { entity }) ?? { class: 'i-id', children: [entity] };
    },
    inlineValue(at, value, state) {
      const instrument = components.find((candidate) => ('global' in at ? reads(candidate, at.global, undefined) : reads(candidate, at.field, at.kind)));
      return instrument?.form.inline(instrument.bound, frame(state), { value, entity: 'entity' in at ? at.entity : undefined }) ?? null;
    },
    seatColor(agent, state) {
      const entity = state.entities[agent];
      const seat = entity && registry.kinds.get(entity.kind)?.agent?.seat;
      if (!seat || entity.fields[seat] === undefined) return undefined;
      // Its own kind's coloring first; else any that colors by a seat, as draughts colors its pieces by their owner.
      const bySeat = (instrument: Instrument, own: boolean): string | undefined => {
        const { of, color } = instrument.bound as Bound & { color?: { fixed: string } | { by: string } | null };
        if (!of || !color || !('by' in color) || (of === entity.kind) !== own) return undefined;
        return (own ? color.by === seat : registry.kinds.get(of)?.fields.get(color.by)?.type.k === 'seat') ? color.by : undefined;
      };
      const field = components.map((instrument) => bySeat(instrument, true)).find(Boolean) ?? components.map((instrument) => bySeat(instrument, false)).find(Boolean);
      return field === undefined ? undefined : colorBy(field, entity.fields[seat]);
    },
    inlineTold: (report, field, value) => (told.get(report)?.has(field) ? cardsInline(value) : null),
  };
  return presentation;
}

/** The key batches are split by: the file's, else `winner` when outcomes have one, otherwise `result`. */
export const outcomeKey = (presentation: Pick<Presentation, 'outcome'> | undefined, outcomes: Record<string, Value>[]): string =>
  presentation?.outcome ?? (outcomes.some((outcome) => 'winner' in outcome) ? 'winner' : 'result');

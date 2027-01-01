// Run (spec 9): a cursor on a finished log. The transport moves it, the
// timeline scrubs it, the log tree and the inspector read the state at it.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RuleError, cellOf, compileExpression, sameCell, showCell, type Cell, type GameEvent, type State, type Value } from '../core.ts';
import { type DecisionInfo } from '../engine/index.ts';
import { isTold, toldOf, type ToldReport } from '../log/told.ts';
import { NO_FOLDS, groupsOf, isFolded, picked, rowsOf, setFolded, targetsOf, toggled } from '../log/folds.ts';
import { rowOf, type Row } from '../log/tree.ts';
import { hiddenField, leaks, seenBy } from '../present/view.ts';
import { Amounts, OptionList, Overlay, draftedIndex, optionText, refusalsOf } from './Decision.tsx';
import { EntityFields, Fields } from './EntityFields.tsx';
import { Icon } from './Icon.tsx';
import { Inline, show } from './Inline.tsx';
import { studio, useStudio, type InspectorSection, type Watched } from './studio.ts';

const ROW = 28;

// ── Transport and timeline ──────────────────────────────────────────────────

function Timeline({ watched, cursor }: { watched: Watched; cursor: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useStudio((state) => state.theme);
  const branch = useStudio((state) => state.branch);
  const revision = useStudio((state) => state.revision);
  // Where a second match stands, on this log: the decision of the same number.
  const other = useStudio(() => studio.otherMark());
  const [width, setWidth] = useState(600);
  // A second match's own forks are another variant's, or nobody's: a fork leaves the first match.
  const forks = useMemo(() => (watched.run ? [] : studio.forks().filter((fork) => String(fork.seed) === watched.seed && (fork.parent ?? null) === (watched.fork?.id ?? null))), [watched, revision]);

  useLayoutEffect(() => {
    const element = canvas.current!;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = canvas.current!;
    const scale = window.devicePixelRatio || 1;
    const height = 36;
    element.width = width * scale;
    element.height = height * scale;
    const context = element.getContext('2d')!;
    context.scale(scale, scale);
    const style = getComputedStyle(element);
    const color = (name: string) => style.getPropertyValue(name).trim();
    const x = (seq: number) => (seq / Math.max(1, watched.log.length)) * width;
    context.clearRect(0, 0, width, height);
    // A fine ruler with longer marks at section boundaries.
    context.fillStyle = color('--grid');
    context.fillRect(0, 17, width, 2);
    context.fillStyle = color('--accent');
    context.fillRect(0, 17, x(cursor), 2);
    for (const seq of watched.decisions) {
      context.fillStyle = color(seq < cursor ? '--accent' : '--tick');
      context.fillRect(Math.round(x(seq)), 12, 1, 12);
    }
    context.fillStyle = color('--ink');
    for (const section of watched.tree.sections) context.fillRect(Math.round(x(section.first)), 7, 1, 22);
    // Where each fork leaves, and where the open branch parts from its parent.
    context.fillStyle = color('--accent');
    for (const at of [...forks.map((fork) => fork.at), ...(branch?.fork ? [branch.fork.at] : [])]) {
      context.beginPath();
      context.moveTo(x(at) - 5, 0);
      context.lineTo(x(at) + 5, 0);
      context.lineTo(x(at), 9);
      context.fill();
    }
    context.beginPath();
    context.arc(Math.max(6, Math.min(width - 6, x(cursor))), 18, 6, 0, 2 * Math.PI);
    context.fill();
    if (other !== null) {
      // The other match: a ring, so that it shows over the focused one's dot.
      context.strokeStyle = color('--ink');
      context.lineWidth = 2;
      context.beginPath();
      context.arc(Math.max(9, Math.min(width - 9, x(other))), 18, 8, 0, 2 * Math.PI);
      context.stroke();
    }
  }, [watched, cursor, width, theme, forks, branch, other]);

  const scrub = (event: React.PointerEvent) => {
    const bounds = canvas.current!.getBoundingClientRect();
    studio.pause();
    studio.setCursor(((event.clientX - bounds.left) / bounds.width) * watched.log.length, false, false);
  };
  return (
    <canvas
      ref={canvas} className="timeline" tabIndex={0} role="slider" aria-label="Timeline" aria-valuemin={0} aria-valuemax={watched.log.length} aria-valuenow={cursor}
      data-other={other ?? undefined} aria-valuetext={other === null ? undefined : `Event ${cursor}; the other match stands at event ${other} of this log`}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); scrub(event); }}
      onPointerMove={(event) => event.buttons === 1 && scrub(event)}
    />
  );
}

/** The controls of two matches side by side: which is in focus, whether they step together, and where they part. */
function BesideBar() {
  const match = useStudio((state) => state.match);
  const beside = useStudio((state) => state.beside);
  const focus = useStudio((state) => state.focus);
  const together = useStudio((state) => state.together);
  const otherCursor = useStudio((state) => state.otherCursor);
  if (!match || !beside) return null;
  const other = focus === 'beside' ? match : beside;
  return (
    <div className="beside-bar" role="group" aria-label="Two matches">
      <button aria-pressed={focus !== 'beside'} title={`Focus ${studio.nameOf(match)}`} onClick={() => studio.focusOn('match')}>Match 1</button>
      <button aria-pressed={focus === 'beside'} title={`Focus ${studio.nameOf(beside)}`} onClick={() => studio.focusOn('beside')}>Match 2</button>
      <i className="divider" />
      <button aria-pressed={together} title="Step the two together, by decision" onClick={() => studio.setTogether(!together)}>Together</button>
      <button title="Put both at the first event where the two logs differ" onClick={() => studio.firstDifference()}>First difference</button>
      <button title="Close the second match" onClick={() => studio.closeBeside()}>Close match 2</button>
      <span className="hint" data-testid="other-cursor">Match {focus === 'beside' ? 1 : 2} at event {otherCursor} / {other.log.length}</span>
    </div>
  );
}

export function Transport() {
  useStudio((state) => state.match);
  useStudio((state) => state.branch);
  useStudio((state) => state.beside);
  useStudio((state) => state.focus);
  const cursor = useStudio((state) => state.cursor);
  const playing = useStudio((state) => state.playing);
  const speed = useStudio((state) => state.speed);
  const watched = studio.watched;
  if (!watched) return <div className="transport">No match is open. Pick a seed and play it.</div>;
  const decision = watched.decisions.filter((seq) => seq < cursor).length;
  return (
    <div className="transport">
      <div className="controls">
        <button onClick={() => studio.stepDecision(-1)} title="Previous decision (Shift+←)"><Icon name="prev" /></button>
        <button onClick={() => studio.step(-1)} title="Back one event (←)"><Icon name="back" /></button>
        <button className="play" onClick={() => studio.toggle()} title={playing ? 'Pause' : 'Play'}><Icon name={playing ? 'pause' : 'play'} size={19} /></button>
        <button onClick={() => studio.step(1)} title="Forward one event (→)"><Icon name="forward" /></button>
        <button onClick={() => studio.stepDecision(1)} title="Next decision (Shift+→)"><Icon name="next" /></button>
        <select aria-label="Speed" title="Events per second" value={speed} onChange={(event) => studio.set({ speed: Number(event.target.value) })}>
          {[1, 2, 4, 8, 16, 32, 64].map((value) => <option key={value} value={value}>{value}/s</option>)}
        </select>
      </div>
      <Timeline watched={watched} cursor={cursor} />
      <div className="count" data-testid="cursor">
        <span>Event <b>{cursor}</b> / {watched.log.length}</span>
        <span>Decision <b>{decision}</b> / {watched.decisions.length}</span>
      </div>
      <BesideBar />
    </div>
  );
}

// ── The log tree ────────────────────────────────────────────────────────────

function LogRow({ row, watched, at, open, selected, agent, optionsShown }: { row: Row; watched: Watched; at: boolean; open: boolean; selected: boolean; agent?: string; optionsShown: string }) {
  const { node, depth } = row;
  const entry = node.entry;
  const fold = row.children > 0;
  const beyond = agent !== undefined && !!entry && studio.unseen(watched, entry, agent).beyond;
  // How many options another had says what it holds, so it waits with them.
  const counted = entry?.t === 'intent' && entry.of !== undefined && (agent === undefined || entry.agent === agent || optionsShown === shownKey(watched, entry.seq, agent));
  // The row's own controls fold and select it. Only the row itself seeks.
  const own = (change: typeof toggled) => (event: React.MouseEvent) => {
    event.stopPropagation();
    studio.setFolds(watched, change(studio.foldsOf(watched), node.id));
  };
  const name = entry ? `entry ${entry.seq}` : node.title;
  const onClick = () => {
    studio.pause();
    // Clicking a row moves the cursor to just after it; a decision, to just before it, where the seat chose.
    if (!entry) return studio.setCursor(node.kind === 'setup' ? node.last + 1 : node.first);
    studio.setCursor(entry.t === 'intent' && entry.of !== undefined ? entry.seq : entry.seq + 1);
    const state = watched.cache.at(entry.seq + 1);
    const named = [entry.t === 'set' || entry.t === 'create' ? entry.id : undefined, entry.t === 'intent' ? Object.values(entry.params).find((value) => typeof value === 'string' && state.entities[value]) as string | undefined : undefined]
      .find((id) => id !== undefined && state.entities[id]);
    if (entry.t === 'ground') studio.selectEntity(undefined, entry.at);
    else if (named) studio.selectEntity(named);
  };
  return (
    <div className={`log-row t-${entry?.t ?? node.kind}${at ? ' at' : ''}${selected ? ' selected' : ''}${entry?.by ? ' referee' : ''}${beyond ? ' beyond' : ''}`} style={{ paddingLeft: 6 + depth * 14, height: ROW }} onClick={onClick} data-seq={entry?.seq} data-row={node.id}>
      {fold ? (
        <>
          <button className="fold" aria-expanded={open} aria-label={`${open ? 'Fold' : 'Unfold'} ${name}`} title={open ? 'Fold' : 'Unfold'} onClick={own(toggled)}>{open ? '▾' : '▸'}</button>
          <button className="pick" role="checkbox" aria-checked={selected} aria-label={`Select ${name}`} title="Select, to fold or unfold with others" onClick={own(picked)} />
        </>
      ) : <span className="fold" />}
      {entry
        ? <><span className="sentence"><Inline nodes={studio.sentence(watched, entry, agent)} /></span>{beyond && <span className="unseen" title={`About something ${agent} can’t see`}>unseen</span>}{counted && <span className="of" title="Legal options it chose among">1 of {entry.of}</span>}{entry.by && <span className="by" title="A referee's">referee</span>}</>
        : <span className="section-title">{node.title}{node.kind === 'setup' ? ` · ${row.children} entries` : ''}</span>}
    </div>
  );
}

/** One decision's options, asked for in one agent's view. */
const shownKey = (watched: Watched, seq: number, agent: string): string => `${watched.record.logHash}:${seq}:${agent}`;

export function LogPanel() {
  useStudio((state) => state.match);
  useStudio((state) => state.branch);
  useStudio((state) => state.beside);
  useStudio((state) => state.focus);
  // A closed panel doesn't index and scroll its rows on every replay effect.
  const cursor = useStudio((state) => state.panel === 'log' ? state.cursor : 0);
  const told = useStudio((state) => state.told);
  const agent = useStudio(() => studio.viewer().agent);
  const optionsShown = useStudio((state) => state.optionsShown);
  // What other agents are told is theirs alone.
  const hidden = told && agent === undefined ? undefined : (entry: GameEvent) => isTold(entry) && (!told || (entry as { agent: string }).agent !== agent);
  const watched = studio.watched;
  const folds = useStudio(() => (studio.watched ? studio.foldsOf(studio.watched) : NO_FOLDS));
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(600);
  const view = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = view.current;
    if (!element) return undefined;
    // A closed panel has no height. It keeps the last one it had, so its rows are drawn as soon as it opens.
    const observer = new ResizeObserver(() => element.clientHeight > 0 && setHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [watched === null]);

  const rows = useMemo(() => (watched ? rowsOf(watched.tree, folds, hidden) : []), [watched?.tree, folds.closed, folds.opened, told, agent]);
  const groups = useMemo(() => (watched ? groupsOf(watched.tree, hidden) : []), [watched?.tree, told, agent]);
  const current = watched && cursor > 0 ? rowOf(watched.tree, rows, cursor - 1, hidden) : -1;
  // The row that marks the cursor is brought into view when it changes: its own row, or the nearest above it that shows when
  // it is folded away. A closed panel marks none, so opening it does the same. The view's measured height is no cause: it
  // lags a frame or more behind, and would pull back a log the tester has since scrolled.
  useLayoutEffect(() => {
    const element = view.current;
    if (!element || current < 0) return;
    const top = current * ROW;
    if (top < element.scrollTop + ROW || top > element.scrollTop + element.clientHeight - ROW * 2) element.scrollTop = Math.max(0, top - element.clientHeight / 2);
  }, [rows[current]?.node, watched]);

  if (!watched) return <div className="panel"><h2>Log</h2><p className="hint">No match is open.</p></div>;
  const selected = folds.selected.size;
  const fold = (shut: boolean) => studio.setFolds(watched, setFolded(folds, targetsOf(folds, groups), shut));
  const first = Math.max(0, Math.floor(scroll / ROW) - 8);
  const last = Math.min(rows.length, Math.ceil((scroll + height) / ROW) + 8);
  return (
    <div className="panel log">
      <h2>Log <span className="hint">{watched.record.ruleset}@{watched.record.version} · {watched.record.scenario} · seed {watched.seed}{watched.fork ? ' · fork' : ''}</span> <button className={`told-rows${told ? ' on' : ''}`} aria-pressed={told} title="Show what agents are told" onClick={() => studio.set({ told: !told })}>Told</button></h2>
      {studio.state.branch ? (
        <div className="row">
          <button className={studio.state.focus === 'match' ? 'on' : ''} onClick={() => studio.set({ focus: 'match' })}>Parent</button>
          <button className={studio.state.focus === 'branch' ? 'on' : ''} onClick={() => studio.set({ focus: 'branch' })}>Fork</button>
          <button onClick={() => studio.closeBranch()}>Close the fork</button>
        </div>
      ) : <div />}
      <div className="row log-tools" role="group" aria-label="Fold the log">
        <button onClick={() => fold(true)} title={selected ? 'Fold the selected rows' : 'Fold every row that has rows under it'}>Fold</button>
        <button onClick={() => fold(false)} title={selected ? 'Unfold the selected rows' : 'Unfold every row'}>Unfold</button>
        <span className="hint" data-testid="log-selected">{selected ? `${selected} selected` : 'every group'}</span>
        <button disabled={!selected} onClick={() => studio.setFolds(watched, { ...folds, selected: new Set() })} title="Drop the selection">Clear</button>
      </div>
      <div className="log-view" ref={view} onScroll={(event) => setScroll(event.currentTarget.scrollTop)} data-rows={rows.length}>
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          <div style={{ position: 'absolute', top: first * ROW, left: 0, right: 0 }}>
            {rows.slice(first, last).map((row, index) => <LogRow key={row.node.id} row={row} watched={watched} agent={agent} optionsShown={optionsShown} at={first + index === current} open={!isFolded(folds, row.node.id)} selected={folds.selected.has(row.node.id)} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── The inspector ───────────────────────────────────────────────────────────

/** A section's heading: a button that folds it and says whether it is open. */
function SectionHead({ id, title, note, sticky }: { id: InspectorSection; title: ReactNode; note?: ReactNode; sticky?: boolean }) {
  const folded = useStudio((state) => state.foldedSections.has(id));
  return (
    <div className={`sec-head${sticky ? ' sticky' : ''}`} data-section={id}>
      <h3><button aria-expanded={!folded} onClick={() => studio.toggleSection(id)}><span className="chevron">{folded ? '▸' : '▾'}</span> {title}</button></h3>
      {note && <span className="hint note">{note}</span>}
    </div>
  );
}

/** A part of the inspector that folds on its own. Folded, it keeps what was typed and opened in it. */
function Section({ id, title, children }: { id: InspectorSection; title: ReactNode; children: ReactNode }) {
  const folded = useStudio((state) => state.foldedSections.has(id));
  return (
    <>
      <SectionHead id={id} title={title} />
      <div className="sec-body" hidden={folded}>{children}</div>
    </>
  );
}

/** A stored value of an entity: cards as their faces, where the presentation shows the field as cards. */
function fieldValue(watched: Watched, entity: string, kind: string, field: string, value: Value, state: State): ReactNode {
  const drawn = watched.presentation.inlineValue({ kind, field, entity }, value, state);
  return drawn && typeof drawn !== 'string' && drawn.class.startsWith('i-cards') ? <Inline nodes={[drawn]} /> : show(value);
}

/** An entity's derived values, worked out only once they are opened: a D&D creature has hundreds. */
function Derived({ watched, id, kind, state }: { watched: Watched; id: string; kind: string; state: State }) {
  const view = seenBy(state);
  const [open, setOpen] = useState(false);
  const { registry, scenario } = watched.compiled;
  const names = [...registry.kinds.get(kind)!.derived.keys()];
  const rows = useMemo(() => (!open ? [] : names.map((name): [string, string] => {
    try {
      return [name, show(compileExpression(registry, `self.${name}`, { vars: { self: kind } }).evaluate(view?.truth ?? state, scenario, { vars: { self: id }, ...(view ? { viewer: view.agent } : {}) }))];
    } catch (error) {
      if (error instanceof RuleError && error.code === 'hidden') return [name, '?'];
      return [name, `(${(error as Error).message.split('\n')[0]})`];
    }
  })), [open, state, id]);
  if (names.length === 0) return null;
  return (
    <details className="derived" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Derived <span className="hint">{names.length}</span></summary>
      {open && <Fields rows={rows} />}
    </details>
  );
}

/** A report's field in the list: cards where the look words it as cards, and `?` for a card the view's agent doesn't know. */
function toldValue(watched: Watched, type: string, name: string, value: Value, viewer: string | undefined): ReactNode {
  const drawn = studio.toldField(watched, type, name, value, viewer);
  return drawn === null ? show(value) : <Inline nodes={[drawn]} />;
}

function Reports({ title, reports, watched, viewer }: { title: string; reports: ToldReport[]; watched: Watched; viewer?: string }) {
  return (
    <section data-told={title}>
      <h5>{title} <span className="hint">{reports.length}</span></h5>
      {reports.map(({ type, key, fields, changed }) => (
        <details key={`${type}/${key}`} className={changed ? 'report changed' : 'report'}>
          <summary>{key === type ? type : `${type} ${key}`}</summary>
          <Fields rows={Object.entries(fields).map(([name, value]) => [name, toldValue(watched, type, name, value, viewer)])} />
        </details>
      ))}
    </section>
  );
}

/** What an agent holds and recalls at the cursor, with what the last entry changed marked. */
function Told({ watched, id, state, before }: { watched: Watched; id: string; state: State; before: State }) {
  const viewer = seenBy(state)?.agent;
  const told = useMemo(() => toldOf(watched.compiled.registry, state, before, id), [watched, state, before, id]);
  return (
    <div className="told">
      <h4>Told</h4>
      <Reports title="Holds" reports={told.reports} watched={watched} viewer={viewer} />
      <Reports title="Recalls" reports={told.recall} watched={watched} viewer={viewer} />
    </div>
  );
}

/** An entity of a view with `?` in place of each field the view leaves out. */
function withUnknown(state: State, id: string): State['entities'][string] {
  const entity = state.entities[id];
  const view = seenBy(state);
  const unknown = view ? Object.keys(view.truth.entities[id]?.fields ?? {}).filter((field) => hiddenField(state, id, field)) : [];
  return unknown.length === 0 ? entity : { ...entity, fields: { ...entity.fields, ...Object.fromEntries(unknown.map((field) => [field, '?'])) } };
}

function EntityInspector({ watched, id, state, before }: { watched: Watched; id: string; state: State; before: State }) {
  const view = seenBy(state);
  const truth = view?.truth.entities[id];
  const { registry } = watched.compiled;
  const section = (kind: string | undefined, body: ReactNode) => <Section id="entity" title={<>{id}{kind && <span className="hint"> {kind}</span>}</>}>{body}</Section>;
  if (view && truth && !state.entities[id]) return section(undefined, <p className="hint">Not known to {studio.agentName(watched, view.agent)}: <b>{id}</b>.</p>);
  // What the agent can't see of it is listed, as unknown.
  const entity = state.entities[id] && withUnknown(state, id);
  if (!entity) return section(undefined, <p className="hint"><b>{id}</b> does not exist at this point of the match.</p>);
  const kind = registry.kinds.get(entity.kind)!;
  const links = Object.entries(state.links).flatMap(([rel, pairs]) => pairs.filter(([from, to]) => from === id || to === id).map(([from, to]) => `${rel}: ${from} → ${to}`));
  return section(entity.kind, (
    <div className="entity">
      <EntityFields kind={kind} entity={entity} before={before.entities[id] && withUnknown(before, id)} show={(name, value) => (view && leaks(registry, entity.kind, name)
        ? <>{fieldValue(watched, id, entity.kind, name, value, state)} <span className="leak">private, not hidden</span></>
        : fieldValue(watched, id, entity.kind, name, value, state))} />
      <Derived key={id} watched={watched} id={id} kind={entity.kind} state={state} />
      {links.length > 0 && <><h4>Links</h4><ul className="plain">{links.map((link) => <li key={link}>{link}</li>)}</ul></>}
      {kind.agent && (view && view.agent !== id ? <p className="hint">What {id} is told is not known to {studio.agentName(watched, view.agent)}.</p>
        : <Told watched={watched} id={id} state={state} before={before} />)}
    </div>
  ));
}

function CellInspector({ watched, cell, state }: { watched: Watched; cell: Cell; state: State }) {
  const { scenario } = watched.compiled;
  const now = scenario.mapAt(state);
  const document = scenario.map;
  if (!now || !document || now.grid !== 'square') return null;
  const shown = cell.z === undefined ? cellOf(now, cell) : cell;
  const at = (map: typeof now) => map.cells.find((held) => sameCell(held, shown))?.values ?? map.defaults;
  const [held, written] = [at(now), at(document)];
  const blocked = (list: Cell[]) => list.some((other) => sameCell(other, shown));
  return (
    <Section id="cell" title={`Cell ${showCell(shown)}`}>
      <Fields rows={[
        ...Object.entries(held).map(([layer, value]): [string, string, boolean] => [layer, `${show(value)}${written[layer] !== value ? ` (the map has ${show(written[layer])})` : ''}`, written[layer] !== value]),
        ['blocks movement', String(blocked(now.blocksMove))], ['blocks sight', String(blocked(now.blocksSight))],
      ]} />
    </Section>
  );
}

/** At a decision: pick another option, change a binding, or make a referee's change. The branch opens beside its parent. */
function ForkControls({ info, watched }: { info: DecisionInfo; watched: Watched }) {
  const draft = useStudio((state) => state.draft);
  const tool = useStudio((state) => state.refereeTool);
  const { registry, scenario, behaviors } = watched.compiled;
  const referee = studio.refereeSeat();
  const mutable = [...registry.cellLayers.values()].filter((layer) => layer.mutable);
  const seats = Object.keys(scenario.doc.seats).filter((seat) => !scenario.doc.seats[seat].referee);
  const valuesOf = (layer: (typeof mutable)[number]) => (layer.type.k === 'enum' ? registry.enums.get(layer.type.name)! : layer.type.k === 'bool' ? [true, false] : []);
  useEffect(() => {
    studio.tool = tool ? (event) => {
      if (event.type === 'down' && event.cell) studio.paintGround(event.cell);
      return true;
    } : null;
    return () => { studio.tool = null; };
  }, [tool]);
  const changes = draft.author?.changes ?? [];
  const touched = Boolean(draft.choose || changes.length > 0 || Object.keys(draft.bind ?? {}).length > 0);
  const refused = refusalsOf(info, draft.choose).length > 0;
  return (
    <div className="fork">
      <div className="binds"><span className="hint">Bind for the rest of the match: </span>
        {seats.map((seat) => (
          <span key={seat} className="bind">{seat}
            <select aria-label={`Bind ${seat}`} value={draft.bind?.[seat] ?? ''} onChange={(event) => {
              const bind = { ...draft.bind };
              if (event.target.value) bind[seat] = event.target.value;
              else delete bind[seat];
              studio.setDraft({ ...draft, bind });
            }}>
              <option value="">as played</option>
              <option value="random">random</option>
              {[...behaviors.byName.keys()].map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </span>
        ))}
      </div>
      {mutable.length === 0 ? <p className="hint">This ruleset has no mutable layer, so there is no ground for a referee to change.</p>
        : !referee ? <p className="hint">A referee change needs a referee seat, and this scenario has none.</p>
          : (
            <div className="referee">
              <span>Referee: paint </span>
              {mutable.flatMap((layer) => valuesOf(layer).map((value) => (
                <button key={`${layer.name}:${value}`} className={tool?.layer === layer.name && tool.value === value ? 'on' : ''}
                  onClick={() => studio.set({ refereeTool: tool?.layer === layer.name && tool.value === value ? null : { layer: layer.name, value } })}>
                  {layer.name} {String(value)}
                </button>
              )))}
              {changes.length > 0 && <span className="hint"> {changes.length} {changes.length === 1 ? 'change' : 'changes'} <button onClick={() => studio.setDraft({ ...draft, author: undefined })}>Clear</button></span>}
              {tool && <p className="hint">Click cells on the board to write them.</p>}
            </div>
          )}
      <form className="row" noValidate onSubmit={(event) => { event.preventDefault(); if (touched && !refused) void studio.runFork(); }}>
        {draft.choose && <Amounts key={draftedIndex(info, draft.choose)} info={info} choose={draft.choose} />}
        <button type="submit" className="primary" disabled={!touched || refused}>Run the fork</button>
        {draft.choose ? !refused && <span className="hint">chooses {optionText(draft.choose)}</span> : <span className="hint">the seat’s behavior chooses, unless you pick an option above</span>}
      </form>
    </div>
  );
}

function DecisionInspector({ watched }: { watched: Watched }) {
  const decision = useStudio((state) => state.decision);
  const second = useStudio((state) => state.focus === 'beside');
  const agent = useStudio(() => studio.viewer().agent);
  const shown = useStudio((state) => state.optionsShown);
  const folded = useStudio((state) => state.foldedSections);
  if (!decision) return null;
  const entry = watched.log[decision.seq] as Extract<GameEvent, { t: 'intent' }>;
  const info = decision.info;
  const grid = watched.compiled.scenario.map?.grid === 'square';
  // Another's options name what it holds, and so does how many there were: they wait until the tester asks.
  const others = agent !== undefined && agent !== entry.agent;
  const kept = others && shown !== shownKey(watched, decision.seq, agent);
  // What the list and the overlay hold is this decision's, of this log.
  const at = `${watched.record.logHash}:${decision.seq}`;
  const shut = (['decision', 'fork', 'overlay'] as const).every((id) => folded.has(id));
  return (
    <>
      <SectionHead id="decision" sticky title={<>Decision <span className="hint">entry {decision.seq}</span></>}
        note={<>{entry.seat} · {studio.agentName(watched, entry.agent)}{!kept && entry.of !== undefined && ` · ${entry.of} ${entry.of === 1 ? 'option' : 'options'}`}</>} />
      {/* One box of one height, whatever it holds: what is under it stays put while the options load and from one decision to the next. */}
      <div className={`decision${shut ? ' shut' : ''}`} tabIndex={shut ? undefined : 0} role="group" aria-label="Decision details">
        <div className="sec-body" hidden={folded.has('decision')}>
          {!info ? <p className="hint">{decision.error ?? (others ? `${entry.seat} chose…` : `${entry.seat} chose among ${entry.of} options…`)}</p> : (
            <>
              <Fields rows={[['seat', info.seat], ['agent', info.agent], ['driven by', info.driver], ...(kept ? [] : [['options', String(info.options.length)] as [string, string]])]} />
              {kept
                ? <p className="hint">The options are not known to {studio.agentName(watched, agent!)}. <button onClick={() => studio.set({ optionsShown: shownKey(watched, decision.seq, agent!) })}>Show them, to fork</button></p>
                : <OptionList key={at} info={info} />}
            </>
          )}
        </div>
        <SectionHead id="fork" title="Fork here" />
        <div className="sec-body" hidden={folded.has('fork')}>
          {second ? <p className="hint">A fork leaves the first match, and takes the second one’s place. <button onClick={() => studio.focusOn('match')}>Focus match 1</button></p>
            : info && !kept ? <ForkControls info={info} watched={watched} /> : <p className="hint">{info ? 'A fork picks among the options, once they are shown.' : 'Loading the options…'}</p>}
        </div>
        <SectionHead id="overlay" title="Debug overlay" />
        <div className="sec-body" hidden={folded.has('overlay')}>
          {!grid ? <p className="hint">The debug overlay is unavailable: this map has no grid, so core asks no spatial question of it.</p>
            : info ? <Overlay key={at} info={info} intents={new Set(watched.compiled.registry.intents.keys())} /> : <p className="hint">Loading the options…</p>}
        </div>
      </div>
    </>
  );
}

function BranchBar({ watched }: { watched: Watched }) {
  const branch = useStudio((state) => state.branch);
  const revision = useStudio((state) => state.revision);
  const variant = useStudio((state) => state.variant);
  const [id, setId] = useState('');
  const forks = useMemo(() => studio.forks(), [revision, variant]);
  return (
    <div className="forks">
      {branch?.fork && (
        <form className="row" onSubmit={(event) => { event.preventDefault(); if (id) studio.saveBranch(id); }}>
          <span>{branch.fork.id ? `Fork “${branch.fork.id}”` : 'An unsaved fork'} leaves at entry {branch.fork.at}.</span>
          {!branch.fork.id && <><input aria-label="Fork id" placeholder="fork id" value={id} onChange={(event) => setId(event.target.value.replace(/[^A-Za-z0-9_-]/g, '-'))} size={12} /><button type="submit" disabled={!id}>Save the fork</button></>}
        </form>
      )}
      {forks.length > 0 && (
        <label>Saved forks
          <select aria-label="Saved forks" value="" onChange={(event) => event.target.value && void studio.openFork(event.target.value)}>
            <option value="">Open…</option>
            {forks.map((fork) => <option key={fork.fork.id} value={fork.fork.id}>{fork.fork.title ?? fork.fork.id} · seed {fork.seed} · entry {fork.at}{fork.parent ? ` · of ${fork.parent}` : ''}</option>)}
          </select>
        </label>
      )}
      <span className="hint">{watched.fork ? '' : ''}</span>
    </div>
  );
}

export function Inspector() {
  const mode = useStudio((state) => state.mode);
  useStudio((state) => state.match);
  useStudio((state) => state.branch);
  useStudio((state) => state.beside);
  useStudio((state) => state.focus);
  const cursor = useStudio((state) => state.cursor);
  const selection = useStudio((state) => state.selection);
  useStudio((state) => state.viewAs);
  const hash = useStudio((state) => state.hash);
  const variant = useStudio((state) => state.variant);
  const compiled = useStudio((state) => state.compiled);
  const watched = mode === 'run' ? studio.watched : null;
  if (!watched) {
    if (!compiled) return <div className="panel"><h2>Inspector</h2></div>;
    const start = studio.startState(compiled);
    const chosen = selection?.entity ? start.entities[selection.entity] : undefined;
    return (
      <div className="panel inspector">
        <h2>Inspector</h2>
        {selection?.entity && chosen && (
          <div className="entity" key={selection.entity}>
            <h3>{selection.entity} <span className="hint">{chosen.kind}</span></h3>
            <EntityFields kind={compiled.registry.kinds.get(chosen.kind)!} entity={chosen} before={chosen} show={(_, value) => show(value)} />
          </div>
        )}
        {!selection?.entity && <p className="hint">Select a token on the board.</p>}
      </div>
    );
  }
  const state = studio.seen(watched, cursor);
  const before = studio.seen(watched, Math.max(0, cursor - 1));
  const record = watched.record;
  return (
    <div className="panel inspector">
      <h2>Inspector</h2>
      <BranchBar watched={watched} />
      <DecisionInspector watched={watched} />
      {selection?.entity && <EntityInspector key={selection.entity} watched={watched} id={selection.entity} state={state} before={before} />}
      {selection?.cell && <CellInspector watched={watched} cell={selection.cell} state={state} />}
      <Section id="match" title="Match">
      <Fields rows={[
        ['ruleset', `${record.ruleset}@${record.version}`], ['scenario', record.scenario], ['map', watched.compiled.scenario.map?.id ?? (watched.compiled.scenario.map ? 'inline' : 'none')],
        ['variant', `${watched.variant ?? variant} · ${watched.hash}${!watched.run && hash && hash !== watched.hash ? ' (changed since)' : ''}`], ['seed', watched.seed],
        ['outcome', show(record.outcome)], ['decisions', `${record.decisions} (${record.forced} forced)`], ['options', `mean ${record.options.mean}, max ${record.options.max}`],
        ['events', String(record.events)], ['entities', `${record.entities.start} at the start, ${record.entities.end} at the end`], ['logHash', record.logHash],
        ...Object.entries(record.seats).map(([seat, held]): [string, string] => [`seat ${seat}`, `${held.driver} · ${held.decisions} decisions`]),
      ]} />
      </Section>
    </div>
  );
}

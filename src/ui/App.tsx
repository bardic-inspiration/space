// The workspace: three modes around one persistent board.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Board } from '../board/board.ts';
import { aboveOf } from '../board/level.ts';
import { legendOf, surfaceColor, type BoundMap } from '../forms/map.ts';
import { Icon } from './Icon.tsx';
import type { State } from '../core.ts';
import { AnalyzePanel, useHeat } from './AnalyzePanel.tsx';
import { BoardView, boardNamed, type Scene } from './BoardView.tsx';
import { BuildPanel } from './BuildPanel.tsx';
import { Inspector, LogPanel, Transport } from './RunPanel.tsx';
import { studio, useStudio, watchedOf, type Mode, type Watched } from './studio.ts';
import { isLive } from '../present/view.ts';

const MODES: Mode[] = ['run', 'build', 'analyze'];

function Brand() {
  return <b className="brand">
    <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
      <path fill="currentColor" d="M1 8 16 0l15 8-15 8zM1 16l5-2.7L16 19l10-5.7 5 2.7-15 8zM1 24l5-2.7L16 27l10-5.7 5 2.7-15 8z" />
    </svg>
    space
  </b>;
}

function MatchMenu() {
  const project = useStudio((state) => state.project)!;
  const ruleset = useStudio((state) => state.ruleset);
  const variant = useStudio((state) => state.variant);
  const seed = useStudio((state) => state.seed);
  const running = useStudio((state) => state.running);
  const hash = useStudio((state) => state.hash);
  const loading = useStudio((state) => state.loading);
  useStudio((state) => state.revision);
  const [typed, setTyped] = useState(seed);
  useEffect(() => setTyped(seed), [seed]);
  const watching = useStudio((state) => state.match !== null);
  const [beside, setBeside] = useState({ seed: '', variant: '' });
  useEffect(() => setBeside({ seed: '', variant: '' }), [ruleset, variant]);
  const variants = project.variants(ruleset);
  const title = variants.find((entry) => entry.id === variant)?.title ?? variant;
  return (
    <details className="match-menu">
      <summary title="Match settings">
        <strong>{title}</strong><Icon name="down" size={15} />
        <span className="seed-number">Seed {seed}</span>
        {loading && <span className="hint loading-rules" role="status">Loading the rules…</span>}
      </summary>
      <div className="popover">
        <h2>Match</h2>
        <label>Ruleset
          <select aria-label="Ruleset" value={ruleset} onChange={(event) => void studio.select(event.target.value)}>
            {project.rulesets().map((id) => <option key={id} value={id}>{project.rulesetTitle(id)}</option>)}
          </select>
        </label>
        <label>Variant
          <select aria-label="Variant" value={variant} onChange={(event) => void studio.select(ruleset, event.target.value)}>
            <optgroup label="Scenarios">
              {variants.filter((held) => held.base).map((held) => <option key={held.id} value={held.id}>{held.title}</option>)}
            </optgroup>
            {variants.some((held) => !held.base) && (
              <optgroup label="Variants">
                {variants.filter((held) => !held.base).map((held) => <option key={held.id} value={held.id}>{held.title} ({held.scenario})</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <form className="seed" onSubmit={(event) => {
          event.preventDefault();
          event.currentTarget.closest('details')!.open = false;
          void studio.play(typed);
        }}>
          <label>Seed <input aria-label="Seed" value={typed} onChange={(event) => setTyped(event.target.value)} size={5} /></label>
          <button type="submit" className="primary" disabled={!hash || running || loading}>{running ? 'Playing…' : 'Play seed'}</button>
        </form>
        <form className="seed beside" onSubmit={(event) => {
          event.preventDefault();
          event.currentTarget.closest('details')!.open = false;
          void studio.openBeside(beside.seed, beside.variant || variant);
        }}>
          <label>Beside it, seed <input aria-label="Seed of the second match" value={beside.seed} onChange={(event) => setBeside({ ...beside, seed: event.target.value })} size={5} /></label>
          <label>of
            <select aria-label="Variant of the second match" value={beside.variant || variant} onChange={(event) => setBeside({ ...beside, variant: event.target.value })}>
              {variants.map((held) => <option key={held.id} value={held.id}>{held.title}</option>)}
            </select>
          </label>
          <button type="submit" disabled={!watching || running || loading || beside.seed.trim() === ''} title="Play this seed and watch it beside the match on the board">Beside</button>
        </form>
        <hr />
        <h3>{project.name}{!project.files.saves && <span className="hint"> · Changes stay in this tab</span>}</h3>
        <div className="row">
          <button onClick={() => void studio.openFolder()} title="Open a project folder (desktop Chromium)"><Icon name="folder" size={15} /> Open folder</button>
          <button onClick={() => void studio.openExamples()}>Examples</button>
        </div>
        <p className="hint"><a href="./NOTICE.md" target="_blank" rel="noreferrer">Notices for the bundled rulesets</a></p>
      </div>
    </details>
  );
}

function TopBar({ present }: { present: () => void }) {
  const project = useStudio((state) => state.project);
  const mode = useStudio((state) => state.mode);
  const theme = useStudio((state) => state.theme);
  const panel = useStudio((state) => state.panel);
  const next = theme === 'light' ? 'dark' : 'light';
  return (
    <header className="top">
      <div className="identity"><Brand />{project && <MatchMenu />}</div>
      <nav className="modes" aria-label="Workspace">
        {MODES.map((id) => <button key={id} aria-pressed={mode === id} onClick={() => studio.set({ mode: id })}>
          <Icon name={id} size={16} />{id[0].toUpperCase() + id.slice(1)}
        </button>)}
      </nav>
      <div className="actions">
        {mode === 'run' && <>
          {(['log', 'inspect'] as const).map((id) => {
            const name = id === 'log' ? 'Log' : 'Inspect';
            return <button key={id} title={name} aria-label={name} aria-pressed={panel === id} onClick={() => studio.set({ panel: panel === id ? null : id })}>
              <Icon name={id} /><span>{name}</span>
            </button>;
          })}
          <i className="divider" />
        </>}
        <button onClick={() => { localStorage.setItem('studio.theme', next); studio.setTheme(next); }} title={theme === 'light' ? 'Dark' : 'Light'}>
          <Icon name={theme === 'light' ? 'moon' : 'sun'} />
        </button>
        {mode === 'run' && <button onClick={() => { studio.set({ refereeTool: null }); present(); }} title="Present board"><Icon name="expand" /></button>}
      </div>
    </header>
  );
}

function both(action: (board: Board) => void) {
  for (const name of ['main', 'partner']) {
    const board = boardNamed(name);
    if (board) action(board);
  }
}

/** Whose knowledge Run shows. It changes no record, variant hash or replay position (INV-1). */
function ViewAs() {
  const viewAs = useStudio((state) => state.viewAs);
  useStudio((state) => state.match);
  useStudio((state) => state.branch);
  useStudio((state) => state.beside);
  useStudio((state) => state.focus);
  const cursor = useStudio((state) => state.cursor);
  const watched = studio.watched;
  if (!watched) return null;
  const truth = watched.cache.at(cursor);
  const agents = Object.keys(truth.entities).filter((id) => isLive(watched.compiled.registry, truth, id));
  const { agent, gone } = studio.viewer();
  return (
    <label className="view-as">View as
      <select aria-label="View as" value={viewAs} onChange={(event) => studio.set({ viewAs: event.target.value })}>
        <option value="all">Everything</option>
        <option value="decider">The one deciding</option>
        {agents.map((id) => <option key={id} value={id}>{studio.agentName(watched, id)}</option>)}
        {viewAs !== 'all' && viewAs !== 'decider' && !agents.includes(viewAs) && <option value={viewAs}>{viewAs} (not live)</option>}
      </select>
      {viewAs === 'decider' && agent && <span className="hint">{studio.agentName(watched, agent)}</span>}
      {gone && <span className="hint" role="status">{gone} is not live here: showing everything</span>}
    </label>
  );
}

function BoardTools() {
  const run = useStudio((state) => state.mode === 'run');
  const effects = useStudio((state) => state.replayEffects);
  const presentation = useStudio((state) => state.presentation);
  const hidden = useStudio((state) => state.hiddenLayers);
  const tilt = useStudio((state) => state.tilt);
  const level = useStudio((state) => state.level);
  const hover = useStudio((state) => state.hover);
  const look = useStudio((state) => state.look);
  const layers = (presentation?.container?.bound as BoundMap | undefined)?.layers ?? [];
  const compiled = useStudio((state) => state.compiled);
  const frame = useMemo(() => presentation && compiled && presentation.frame(studio.startState(compiled)), [compiled, presentation]);
  const looks = studio.looks();
  // The map the main board shows. Core hands back the same one until the ground changes.
  const map = useStudio((state) => {
    if (!state.presentation || !state.compiled) return undefined;
    const { mode, preview, cursor } = state;
    const watched = mode !== 'run' ? null : watchedOf(state);
    if (watched) return watched.presentation.scenario.mapAt(watched.cache.at(cursor));
    return (mode === 'build' && preview) || state.presentation.scenario.map;
  });
  // The state the main board shows, for counting the pieces above the level.
  const shown = useStudio((state) => {
    if (state.level === null || !state.compiled) return undefined;
    const watched = state.mode !== 'run' ? null : watchedOf(state);
    return watched ? studio.seen(watched, state.cursor) : studio.startState(state.compiled);
  });
  const above = useMemo(() => (presentation && shown && level !== null ? aboveOf(presentation.layout(shown, map), level) : 0), [presentation, shown, map, level]);
  // Whether the board shows an agent something private that nothing hides.
  const viewed = useStudio((state) => {
    const watched = state.mode !== 'run' || state.viewAs === 'all' ? null : watchedOf(state);
    return watched ? studio.seen(watched, state.cursor) : undefined;
  });
  const leaking = useMemo(() => !!presentation && !!viewed && presentation.layout(viewed).some(({ items }) => items.some((item) => 'leaked' in item)), [presentation, viewed]);
  const legend = useMemo(() => (presentation?.container && map ? legendOf(presentation.container.bound as BoundMap, map) : []), [presentation, map]);
  return (
    <div className="board-tools">
      <div className="key">
        {leaking && <span className="leak-key"><i className="swatch" />private, not hidden</span>}
        {presentation?.components.map(({ bound, name }) => {
          const by = bound.doc.color;
          if (!frame || !by || typeof by === 'string') return null;
          const values = new Set(Object.values(frame.state.entities)
            .filter((entity) => entity.kind === bound.of)
            .map((entity) => entity.fields[by.by]));
          return [...values].map((value) => <span key={name + String(value)}><i className="pip" style={{ background: frame.colorBy(by.by, value) }} />{String(value)}</span>);
        })}
        {legend.filter(({ layer }) => !hidden.includes(layer)).map(({ layer, value, look: style }) =>
          <span key={layer + value} data-layer={layer}><i className={`swatch ${style.pattern ?? ''}`} style={{ backgroundColor: map?.levels === undefined ? surfaceColor(style, 'var(--ink)') : style.color }} />{value}</span>)}
      </div>
      <span className="hover">{hover}</span>
      <div className="actions">
        {run && <ViewAs />}
        {(run || layers.length > 0) && <details className="layers">
          <summary title="Layers" aria-label="Layers"><Icon name="layers" /></summary>
          <div className="popover">
            <h2>Layers</h2>
            {run && <label className="layer">
              <input type="checkbox" checked={effects} onChange={() => studio.set({ replayEffects: !effects })} />
              Replay effects
            </label>}
            {layers.map((layer) => (
              <label key={layer.name} className="layer">
                <input type="checkbox" checked={!hidden.includes(layer.name)} onChange={() => studio.toggleLayer(layer.name)} />
                {layer.name} {layer.mutable && <small>mutable</small>}
                {layer.type === 'number' && <i className="swatch wide" style={{ background: `linear-gradient(90deg, ${layer.ramp.join(', ')})` }} />}
              </label>
            ))}
          </div>
        </details>}
        <label className="look" title={`Look · ${look}`}><Icon name="look" />
          <select aria-label="Look" value={look} onChange={(event) => studio.setLook(event.target.value)}>
            {[...new Set(['default', ...looks])].map((id) => <option key={id} value={id}>{looks.includes(id) ? id : 'default (none written)'}</option>)}
            <option value="none">no presentation file</option>
          </select>
        </label>
        {map?.levels !== undefined && (
          <label className="level">Level
            <select value={level ?? 'all'} onChange={(event) => studio.set({ level: event.target.value === 'all' ? null : Number(event.target.value) })}>
              <option value="all">All</option>
              {Array.from({ length: map.levels }, (_, z) => <option key={z} value={z}>{z}</option>)}
            </select>
            {level !== null && <span className="above">{above} above</span>}
          </label>
        )}
        <button aria-pressed={tilt} onClick={() => studio.set({ tilt: !tilt })} title="Tilt"><Icon name="tilt" /></button>
        <i className="divider" />
        <button onClick={() => both((board) => board.zoom(1.2))} title="Zoom out"><Icon name="minus" /></button>
        <button onClick={() => both((board) => board.zoom(1 / 1.2))} title="Zoom in"><Icon name="plus" /></button>
        <button onClick={() => both((board) => board.fit())} title="Fit the map (F)"><Icon name="fit" /></button>
      </div>
    </div>
  );
}

function Issues() {
  const issues = useStudio((state) => state.issues);
  const error = useStudio((state) => state.error);
  const notice = useStudio((state) => state.notice);
  const notes = useStudio((state) => state.notes);
  if (issues.length === 0 && notes.length === 0 && !error && !notice) return null;
  return (
    <div className="issues">
      {notice && <div className="notice said"><span>{notice}</span> <button onClick={() => studio.set({ notice: null })}>Dismiss</button></div>}
      {error && <div className="issue bad said"><span>{error}</span> <button onClick={() => studio.set({ error: null })}>Dismiss</button></div>}
      {issues.length > 0 && <div className="issue-head">{issues.length} {issues.length === 1 ? 'error' : 'errors'}: this variant cannot be run until they are fixed. The last good compile stays on the board.</div>}
      {issues.slice(0, 40).map((issue, index) => (
        <button key={index} className="issue bad" onClick={() => window.dispatchEvent(new CustomEvent('studio:goto', { detail: issue }))} title="Open in the editor">
          <code>{issue.file}{issue.line ? `:${issue.line}` : ''}</code> {issue.path && <i>{issue.path}</i>} {issue.message}
          {issue.candidates && <span className="hint" data-testid="issue-candidates"> Written in one of: {issue.candidates.map((spot) => `${spot.file}${spot.line ? `:${spot.line}` : ''}`).join(', ')}</span>}
        </button>
      ))}
      {notes.map((note) => (
        <button key={`${note.file} ${note.path}`} className="issue" data-testid="look-note" onClick={() => window.dispatchEvent(new CustomEvent('studio:goto', { detail: note }))} title="Open in the editor">
          Note: <code>{note.file}{note.line ? `:${note.line}` : ''}</code> <i>{note.path}</i> {note.message}
        </button>
      ))}
    </div>
  );
}

/**
 * A Run board's caption: which match it is, with a fork or a second match open, and who is to decide there. Each board
 * reads its own log. The view is the focused board's agent on both, and a board that agent isn't live on says it shows everything.
 */
function ToDecide({ watched, cursor, label }: { watched: Watched; cursor: number; label?: string }) {
  const found = studio.toDecide(watched, cursor);
  const whole = studio.wholeFor(watched, cursor);
  return (
    <>
      {label && <span className="which">{label}</span>}
      {'ended' in found ? <span className="to-decide" data-ended>{found.ended}</span> : (
        <span className="to-decide" data-deciding={'agent' in found ? found.agent : '?'}>
          To decide:{' '}
          {'agent' in found ? <b>{found.color && <span className="i-dot" style={{ background: found.color }} />}{found.name}</b>
            : <b title="Out of this agent's sight">?</b>}
        </span>
      )}
      {whole !== null && <span className="hint" role="status">{whole} is not live here: showing everything</span>}
    </>
  );
}

/** What each board shows in each mode. */
function Boards() {
  const mode = useStudio((state) => state.mode);
  const match = useStudio((state) => state.match);
  const branch = useStudio((state) => state.branch);
  const beside = useStudio((state) => state.beside);
  const focus = useStudio((state) => state.focus);
  const cursor = useStudio((state) => state.cursor);
  const otherCursor = useStudio((state) => state.otherCursor);
  useStudio((state) => state.viewAs);
  const animate = useStudio((state) => state.animate);
  const compiled = useStudio((state) => state.compiled);
  const presentation = useStudio((state) => state.presentation);
  const preview = useStudio((state) => state.preview);
  const heat = useHeat();

  const start: State | null = useMemo(() => (compiled ? studio.startState(compiled) : null), [compiled]);
  let main: Scene | null = null;
  let partner: Scene | null = null;
  let captions: [ReactNode?, ReactNode?] = [];
  // With two matches each keeps its board, and the one in focus takes the pointer.
  const second = mode === 'run' && match && beside ? focus === 'beside' : null;
  if (mode === 'run' && match && beside) {
    const at = second ? [otherCursor, cursor] : [cursor, otherCursor];
    [main, partner] = [match, beside].map((watched, index): Scene => ({
      presentation: watched.presentation, state: studio.seen(watched, at[index]), replay: { cache: watched.cache, cursor: at[index] }, animate: animate && second === (index === 1),
    }));
    captions = [<ToDecide watched={match} cursor={at[0]} label={`1 · ${studio.nameOf(match)}`} />, <ToDecide watched={beside} cursor={at[1]} label={`2 · ${studio.nameOf(beside)}`} />];
  } else if (mode === 'run' && match) {
    const watched = focus === 'branch' && branch ? branch : match;
    main = { presentation: watched.presentation, state: studio.seen(watched, cursor), replay: { cache: watched.cache, cursor }, animate };
    if (branch) {
      const other = watched === branch ? match : branch;
      const at = studio.partnerCursor();
      partner = { presentation: other.presentation, state: studio.seen(other, at), replay: { cache: other.cache, cursor: at } };
      const names = watched === branch ? ['Fork', 'Parent'] : ['Parent', 'Fork'];
      captions = [<ToDecide watched={watched} cursor={cursor} label={names[0]} />, <ToDecide watched={other} cursor={at} label={names[1]} />];
    } else captions = [<ToDecide watched={watched} cursor={cursor} />];
  } else if (mode === 'analyze' && heat.scenes[0]) {
    main = heat.scenes[0];
    partner = heat.scenes[1] ?? null;
    captions = heat.captions;
  } else if (presentation && start) main = { presentation, state: start, map: mode === 'build' ? preview : null };

  return (
    <div className={`boards${partner ? ' split' : ''}`}>
      <BoardView name="main" scene={main} interactive={!second} caption={captions[0]} heat={mode === 'analyze' ? heat.heats[0] : null}
        focused={second === null ? undefined : !second} onFocus={second ? () => studio.focusOn('match') : undefined} />
      {partner && <BoardView name="partner" scene={partner} interactive={second === true} caption={captions[1]} heat={mode === 'analyze' ? heat.heats[1] : null}
        focused={second === null ? undefined : second} onFocus={second === false ? () => studio.focusOn('beside') : undefined} />}
    </div>
  );
}

function useKeys() {
  const [present, setPresent] = useState(false);
  useEffect(() => {
    const dismissMenus = (event?: PointerEvent) => {
      const menu = document.querySelector<HTMLDetailsElement>('.app details[open].match-menu, .app details[open].layers');
      if (!menu || (event && menu.contains(event.target as Node))) return false;
      if (!event && menu.classList.contains('layers')) menu.querySelector('summary')?.focus();
      menu.open = false;
      return true;
    };
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key === 'Escape') {
        if (dismissMenus()) return;
        if (present) setPresent(false);
        else studio.set({ panel: null });
        return;
      }
      if (target.closest('input, textarea, select, .cm-editor')) return;
      if (event.key === 'f') return both((board) => board.fit());
      if (event.key === ' ' && target.closest('button, summary')) return;
      if (studio.state.mode !== 'run') return;
      if (event.key === ' ') studio.toggle();
      else if (event.key === 'ArrowRight') event.shiftKey ? studio.stepDecision(1) : studio.step(1);
      else if (event.key === 'ArrowLeft') event.shiftKey ? studio.stepDecision(-1) : studio.step(-1);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', dismissMenus);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', dismissMenus);
    };
  }, [present]);
  return { present, setPresent };
}

export function App() {
  const project = useStudio((state) => state.project);
  const opening = useStudio((state) => state.opening);
  const error = useStudio((state) => state.error);
  const mode = useStudio((state) => state.mode);
  const panel = useStudio((state) => state.panel);
  const { present, setPresent } = useKeys();
  const presenting = present && mode === 'run';
  if (!project) {
    return (
      <div className="app">
        <header className="top"><Brand /></header>
        <div className="splash">
          {opening ? 'Opening…' : error}
          {!opening && <p><button onClick={() => void studio.openExamples()}>Open the examples</button> <button onClick={() => void studio.openFolder()}>Open a folder…</button></p>}
        </div>
      </div>
    );
  }
  return (
    <div className={`app mode-${mode}${presenting ? ' presenting' : ''}`}>
      <TopBar present={() => setPresent(true)} />
      {presenting && <button className="exit" title="Exit presentation (Esc)" onClick={() => setPresent(false)}><Icon name="shrink" /></button>}
      <main className="work" data-panel={panel}>
        <aside className="left" hidden={mode === 'run' && panel !== 'log'}>
          {mode === 'run' && <LogPanel />}
          {mode === 'analyze' && <AnalyzePanel />}
          {mode === 'build' && <BuildPanel />}
        </aside>
        <section className="middle">
          <Boards />
          <BoardTools />
          {mode === 'run' && <Transport />}
          <Issues />
        </section>
        {mode === 'run' && panel && <button className="close-panel" title="Close panel" onClick={() => studio.set({ panel: null })}><Icon name="close" /></button>}
        {(mode === 'build' || (mode === 'run' && panel === 'inspect')) && <aside className="right"><Inspector /></aside>}
      </main>
    </div>
  );
}

// The store (S1): one module, no state library. It holds the open project,
// the variant in hand and its last good compile, the match being watched (a
// log, a cursor and a selection), and what Analyze and Build are working on.
// Panels read it with `useStudio` and change it through its methods.

import { isAbove } from '../board/level.ts';
import { useSyncExternalStore } from 'react';
import { parse } from '../yaml.ts';
import {
  deleteRefusal, listBatches, metricsHash, metricsPath, missingSeeds, newRunPath, resumeBlocks, runId, seedsOf, staleness, tally, writeBatch,
  type Batch, type BatchDoc, type Stale,
} from '../analyze/batches.ts';
import type { BoardPointer, Mark } from '../board/board.ts';
import { CompileError, apply, emptyState, type Cell, type GameEvent, type HostCall, type MatchRecord, type SpaceMap, type State, type Value } from '../core.ts';
import { CompiledCache, HELD } from '../engine/cache.ts';
import {
  BatchPool, CORE_COMMIT, Cancelled, InputErrors, SessionClient, StateCache, compileMetrics, decisionsOf, failed, makeRun, rulesHash, variantHash,
  type BatchHandle, type BatchRecord, type CallsAt, type Compiled, type CompiledMetrics, type DecisionInfo, type ForkSteps, type IntentAnswer, type MatchEvidence, type MetricsDoc, type Run,
} from '../engine/index.ts';
import { firstDifference, sameDecision } from '../log/compare.ts';
import { decidingAt } from '../log/cursor.ts';
import { NO_FOLDS, type Folds } from '../log/folds.ts';
import { buildTree, type LogTree } from '../log/tree.ts';
import { bindPresentation, type Presentation } from '../present/presentation.ts';
import { isAgent, isLive, seenBy, viewFor } from '../present/view.ts';
import { plain } from '../present/template.ts';
import { secretCards, secretFrom, unseenIn } from '../log/unseen.ts';
import { toldHoldsCard } from '../log/cards.ts';
import { sentenceOf, textOf, titleOf } from '../present/sentences.ts';
import type { InlineNode, PresentationDoc } from '../present/types.ts';
import { exampleFiles } from '../project/examples.ts';
import { FolderFiles, type ProjectFiles } from '../project/files.ts';
import { chainOf, listForks, regenerate, saveFork, toSteps, type ForkDoc } from '../project/forks.ts';
import { Project, type FileIssue, type Resolved, type VariantDoc } from '../project/project.ts';

export type Mode = 'build' | 'run' | 'analyze';

/** A match being watched: a finished log, and what is derived from it once. */
export interface Watched {
  hash: string;
  seed: string;
  log: GameEvent[];
  record: MatchRecord;
  cache: StateCache;
  /** A second cache for the log's rows, which are read in their own order and would otherwise pull the cursor's about. */
  rows: StateCache;
  tree: LogTree;
  /** The `seq` of every decision. */
  decisions: number[];
  /** The bindings in force, when a fork changed them. */
  binds: Record<string, string>;
  /** The fork this log is, when it is one. */
  fork?: { id?: string; at: number; steps: ForkSteps; parent?: string | null };
  /** Each row's sentence, made when first shown: by `seq`, or `<agent>:<seq>` as one agent may read it. */
  sentences: Map<number | string, InlineNode[]>;
  compiled: Compiled;
  presentation: Presentation;
  /** The variant a second match was played under, which need not be the one in hand. */
  variant?: string;
  /** What the workers are asked about a second match with: its own variant, as it resolved when it was played. */
  run?: Run;
}

/** The match the log and the inspector follow. */
export const watchedOf = ({ focus, match, branch, beside }: Pick<StudioState, 'focus' | 'match' | 'branch' | 'beside'>): Watched | null =>
  (focus === 'branch' && branch) || (focus === 'beside' && beside) || match;

/** The parts of Run's inspector that fold on their own. */
export type InspectorSection = 'decision' | 'fork' | 'overlay' | 'entity' | 'cell' | 'match';

export interface BatchProgress {
  variant: string;
  /** The folder of the run being played. */
  path: string;
  done: number;
  total: number;
  startedAt: number;
}

export interface StudioState {
  project: Project | null;
  opening: boolean;
  error: string | null;
  notice: string | null;
  /** What the look in use could not work out: shown with the errors, and not one of them. */
  notes: FileIssue[];
  theme: 'light' | 'dark';
  mode: Mode;
  /** Whether the log shows what agents are told. */
  told: boolean;
  panel: 'log' | 'inspect' | null;
  ruleset: string;
  variant: string;
  /** The presentation file in use: an id under `studio/presentation/<ruleset>/`, or `none` for the defaults. */
  look: string;
  seed: string;
  resolved: Resolved | null;
  hash: string | null;
  /** The hash of the rules `resolved` is compiled with. */
  rules: string | null;
  /** True while the page parses and compiles rules it doesn't hold. */
  loading: boolean;
  /** The last good compile: it stays on the board while a variant has errors. */
  compiled: Compiled | null;
  presentation: Presentation | null;
  issues: FileIssue[];
  metrics: CompiledMetrics | null;
  metricsHash: string;
  // Run
  match: Watched | null;
  /** A fork open beside its parent. */
  branch: Watched | null;
  /** A second match beside the first, which is no fork of it. A fork and a second match are not open together. */
  beside: Watched | null;
  /** Which of the two the log and the inspector follow. */
  focus: 'match' | 'branch' | 'beside';
  /** The cursor of the match in focus. */
  cursor: number;
  /** With a second match open, the cursor of the one not in focus. */
  otherCursor: number;
  /** Whether two matches step together, by decision. */
  together: boolean;
  playing: boolean;
  speed: number;
  /** True when the last cursor move was one event of playback: the board animates it. */
  animate: boolean;
  running: boolean;
  selection: { entity?: string; cell?: Cell } | null;
  decision: { seq: number; info: DecisionInfo | null; error?: string } | null;
  overlay: HostCall[] | null;
  /** Whose view Run shows: `all` for everything, `decider` for the one deciding, or an agent's id. */
  viewAs: string;
  /** A fork being put together at the decision the cursor stands at. */
  draft: ForkSteps;
  /** The decision whose options the tester asked to be shown in a view: `<logHash>:<seq>:<agent>`. */
  optionsShown: string;
  refereeTool: { layer: string; value: unknown } | null;
  /** What is folded and selected in each watched log, by its log. Each lasts while its log is open (`setFolds`) and is written to no file. */
  folds: ReadonlyMap<readonly GameEvent[], Folds>;
  /** The inspector's sections that are folded. */
  foldedSections: ReadonlySet<InspectorSection>;
  tilt: boolean;
  /** The level the boards are cut at, on a map with levels; null for all of them. */
  level: number | null;
  /** A map being edited, drawn in place of the compiled one: work in progress shows even when it fails a check. */
  preview: SpaceMap | null;
  marks: Mark[];
  hiddenLayers: string[];
  replayEffects: boolean;
  hover: string | null;
  // Analyze
  batches: Batch[];
  progress: BatchProgress | null;
  selectedBatches: string[];
  heat: { metric: string } | null;
  // Build
  revision: number;
}

type Listener = () => void;

/** Resolves once what the store says now is on the screen. A hidden page draws no frames. */
const painted = () => new Promise<void>((resolve) => {
  if (typeof document === 'undefined' || document.visibilityState === 'hidden') setTimeout(resolve);
  else requestAnimationFrame(() => setTimeout(resolve));
});

const initial: StudioState = {
  project: null,
  opening: true,
  error: null,
  notice: null,
  notes: [],
  theme: 'light',
  told: false,
  mode: 'run',
  panel: null,
  ruleset: '',
  variant: '',
  look: 'default',
  seed: '1',
  resolved: null,
  hash: null,
  rules: null,
  loading: false,
  compiled: null,
  presentation: null,
  issues: [],
  metrics: null,
  metricsHash: '',
  // Run
  match: null,
  branch: null,
  beside: null,
  focus: 'match',
  cursor: 0,
  otherCursor: 0,
  together: true,
  playing: false,
  speed: 8,
  animate: false,
  running: false,
  selection: null,
  decision: null,
  overlay: null,
  viewAs: 'all',
  draft: {},
  optionsShown: '',
  refereeTool: null,
  folds: new Map(),
  foldedSections: new Set(),
  tilt: false,
  level: null,
  preview: null,
  marks: [],
  hiddenLayers: [],
  replayEffects: true,
  hover: null,
  // Analyze
  batches: [],
  progress: null,
  selectedBatches: [],
  heat: null,
  // Build
  revision: 0,
};

/** A match on the page as the session client is shown it: played on this build, under the variant it was watched as. */
const evidenceFor = ({ hash, record, log }: Pick<Watched, 'hash' | 'record' | 'log'>): MatchEvidence => ({ core: CORE_COMMIT, variant: hash, record, log });

export class Studio {
  state: StudioState = initial;
  private readonly listeners = new Set<Listener>();
  private session: SessionClient | null = null;
  private pool: BatchPool | null = null;
  private batch: BatchHandle | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private compileTimer: ReturnType<typeof setTimeout> | null = null;
  private asked = 0;
  private compiles = 0;
  /** The match being played, by its variant's hash. A result that is no longer this one is dropped. */
  private flight: { hash: string } | null = null;
  /** The latest second match asked for: one that comes after another was asked for, or after the first match changed, is dropped. */
  private besides = 0;
  /** The turn of the open that holds `running`, while it is the newest: what drops it gives `running` back. */
  private opening: number | null = null;
  /** A tool that takes the board's pointer: the map editor's brush, entity placement. */
  tool: ((event: BoardPointer) => boolean) | null = null;
  /** What the page holds compiled, as each worker holds its own. */
  private readonly cache = new CompiledCache(HELD);
  private readonly compiledByHash = new Map<string, { compiled: Compiled; presentation: Presentation; start: State }>();
  /** Undo and redo, per document. */
  private readonly history = new Map<string, { undo: (string | undefined)[]; redo: (string | undefined)[] }>();

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  set(patch: Partial<StudioState>): void {
    // A hidden referee tool must never intercept the board's next click.
    const closeTool = ('panel' in patch && patch.panel !== 'inspect') || ('mode' in patch && patch.mode !== 'run');
    // The text under the pointer was read as one agent: another mustn't be left with it.
    const read = this.state.hover !== null && ('viewAs' in patch || 'cursor' in patch) ? { as: this.viewer().agent } : null;
    this.state = { ...this.state, ...patch, ...(closeTool ? { refereeTool: null } : {}) };
    if (read && this.viewer().agent !== read.as) this.state = { ...this.state, hover: null };
    // Another scenario or map may have fewer levels than the one the level was chosen on.
    const { level, compiled, preview, mode } = this.state;
    const map = (mode === 'build' && preview) || compiled?.scenario.map;
    if (level !== null && compiled && level >= (map?.levels ?? 0)) this.state = { ...this.state, level: null };
    for (const listener of this.listeners) listener();
  }

  private get sessionClient(): SessionClient {
    return (this.session ??= new SessionClient());
  }

  get batchPool(): BatchPool {
    return (this.pool ??= new BatchPool());
  }

  /** The match the log and the inspector follow. */
  get watched(): Watched | null {
    return watchedOf(this.state);
  }

  // ── Opening a project ───────────────────────────────────────────────────

  async open(files: ProjectFiles, example?: { ruleset: string; variant: string }): Promise<void> {
    this.pause();
    this.set({ opening: true, error: null });
    try {
      const project = await Project.open(files);
      const ruleset = example?.ruleset ?? (project.rulesets().includes(this.state.ruleset) ? this.state.ruleset : project.rulesets()[0]);
      this.history.clear();
      this.set({
        ...initial, theme: this.state.theme, told: this.state.told, mode: this.state.mode, project, opening: false, ruleset, variant: example?.variant ?? project.variants(ruleset)[0]?.id ?? '',
        notice: project.staleCore ? `This project was last used with core ${project.staleCore.slice(0, 7)}; this studio runs ${CORE_COMMIT.slice(0, 7)}. Its batches are stale.` : null,
      });
      await this.recompile(true);
    } catch (error) {
      this.set({ opening: false, error: (error as Error).message });
    }
  }

  openExamples(): Promise<void> {
    return this.open(exampleFiles(), { ruleset: 'pathfinder-2e-slice', variant: 'citadel' });
  }

  /** Asks for a folder with the File System Access API (S4). */
  async openFolder(): Promise<void> {
    const picker = (window as unknown as { showDirectoryPicker?: (options: { mode: string }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!picker) return this.set({ error: 'This browser cannot open a folder. The studio needs desktop Chromium for that; the examples open in memory and cannot be saved.' });
    try {
      await this.open(new FolderFiles(await picker({ mode: 'readwrite' })));
    } catch (error) {
      if ((error as Error).name !== 'AbortError') this.set({ error: (error as Error).message });
    }
  }

  get canOpenFolder(): boolean {
    return 'showDirectoryPicker' in window;
  }

  // ── The variant in hand ─────────────────────────────────────────────────

  select(ruleset: string, variant?: string): Promise<void> {
    const project = this.state.project!;
    const id = variant ?? project.variants(ruleset)[0]?.id ?? '';
    this.pause();
    this.flight = null;
    this.besides += 1;
    this.set({
      running: false, ruleset, variant: id, panel: null, hover: null, match: null, branch: null, beside: null, focus: 'match', cursor: 0, otherCursor: 0, selection: null, level: null, decision: null, overlay: null, draft: {}, refereeTool: null,
      ...(ruleset === this.state.ruleset ? {} : { compiled: null, presentation: null, notes: [], look: 'default', hiddenLayers: [], selectedBatches: [], heat: null, viewAs: 'all' }),
    });
    return this.recompile(true);
  }

  setLook(look: string): void {
    this.set({ look });
    this.rebind();
  }

  /** The presentation files of the ruleset in hand. */
  looks(): string[] {
    const { project, ruleset } = this.state;
    return project ? project.under(`studio/presentation/${ruleset}`).map((path) => path.slice(path.lastIndexOf('/') + 1, -'.yaml'.length)) : [];
  }

  presentationPath(look = this.state.look): string {
    return `studio/presentation/${this.state.ruleset}/${look}.yaml`;
  }

  /** Compiles the variant in hand on the page, and plays its seed when it is sound and differs from what is on the board. */
  async recompile(play = false): Promise<void> {
    const { project, ruleset, variant } = this.state;
    if (!project) return;
    const turn = ++this.compiles;
    // Parsing and compiling rules holds the page up, so it says so first.
    let loading = !project.rulesRead(ruleset, variant);
    if (loading) {
      this.set({ loading });
      await painted();
      if (turn !== this.compiles) return;
    }
    const resolved = project.resolve(ruleset, variant) ?? null;
    if (!resolved) return this.set({ loading: false, resolved: null, issues: [{ file: '', path: '', message: `there is no variant "${variant}"` }], revision: project.revision });
    const issues: FileIssue[] = [...resolved.issues];
    let compiled: Compiled | null = null;
    let hash: string | null = null;
    let rules: string | null = null;
    if (issues.length === 0) {
      [hash, rules] = await Promise.all([variantHash(resolved.input), rulesHash(resolved.input)]);
      if (turn !== this.compiles) return;
      if (!loading && !this.cache.hasRules(rules)) {
        this.set({ loading: loading = true });
        await painted();
        if (turn !== this.compiles) return;
      }
      try {
        compiled = this.cache.get({ hash, rules, input: resolved.input });
      } catch (error) {
        if (!(error instanceof CompileError)) throw error;
        issues.push(...project.locate(resolved, error.issues));
      }
    }
    const metricsDoc = this.metricsDoc();
    const digest = await metricsHash(metricsDoc.doc ?? null);
    if (turn !== this.compiles) return;
    issues.push(...metricsDoc.issues);
    const good = compiled ?? this.state.compiled;
    const metrics = good ? compileMetrics(good, metricsDoc.doc ?? null) : null;
    if (metrics) issues.push(...metrics.issues.map((issue) => project.place(metricsPath(ruleset), issue.path.split('.'), issue)));
    this.set({
      loading: false, resolved, hash: compiled ? hash : null, rules: compiled ? rules : null, compiled: good, issues, metrics, metricsHash: digest, revision: project.revision,
      batches: listBatches(project, ruleset),
    });
    this.rebind();
    const changed = compiled && (this.state.match?.hash !== hash || this.state.match.seed !== this.state.seed);
    if (compiled && (play || changed)) await this.play();
    else if (compiled && this.flight && this.flight.hash !== hash) {
      // The edit was taken back while it played: the match on the board is the right one already.
      this.flight = null;
      this.set({ running: false });
    }
  }

  /** Compiles again a little after the last edit: 300 ms after typing stops. */
  recompileSoon(): void {
    if (this.compileTimer) clearTimeout(this.compileTimer);
    this.compileTimer = setTimeout(() => void this.recompile(), 300);
  }

  private metricsDoc(): { doc?: MetricsDoc; issues: FileIssue[] } {
    const { project, ruleset } = this.state;
    return project!.studioDoc<MetricsDoc>('metrics', metricsPath(ruleset));
  }

  /** Reads a file a look names, from the look's own folder. */
  private assetsOf(look: string): (asset: string) => Promise<Blob | undefined> {
    const project = this.state.project!;
    return (asset) => project.asset(`${look.slice(0, look.lastIndexOf('/') + 1)}${asset}`);
  }

  /** Binds the presentation file in use to the last good compile. Its refusals join the issues; nothing of it reaches a run. */
  private rebind(): void {
    const { project, compiled, look } = this.state;
    if (!project || !compiled) return;
    const path = this.presentationPath();
    const file = look === 'none' ? { issues: [] as FileIssue[] } : project.studioDoc<PresentationDoc>('presentation', path);
    const presentation = bindPresentation(file.doc, compiled, file.doc ? look : 'default', this.assetsOf(path));
    // What the start already shows of a board key that isn't listed; a later state says so when it gets there.
    if (presentation.boards) presentation.layout(this.startState(compiled));
    presentation.onIssue = (issue) => queueMicrotask(() => {
      if (this.state.presentation === presentation) this.set({ issues: [...this.state.issues, project.place(path, issue.path.split('.'), issue)] });
    });
    presentation.onNote = (note) => queueMicrotask(() => {
      if (this.state.presentation === presentation) this.set({ notes: [...this.state.notes, project.place(path, note.path.split('.'), note)] });
    });
    const notes = presentation.notes.map((note) => project.place(path, note.path.split('.'), note));
    const issues = [
      ...this.state.issues.filter((issue) => !issue.file.startsWith('studio/presentation/')), ...file.issues,
      ...presentation.issues.map((issue) => project.place(path, issue.path.split('.'), issue)),
    ];
    // A match of the variant as it now resolves is shown under the new binding; any other stays as it was played.
    const reopen = (watched: Watched | null) => (watched && watched.hash === this.state.hash ? this.watch(watched.log, watched.record, watched, compiled, presentation) : watched);
    // A second match of another variant keeps its own compile, under the look in use.
    const { beside } = this.state;
    const rebound = !beside || beside.hash === this.state.hash ? reopen(beside)
      : this.watch(beside.log, beside.record, beside, beside.compiled, bindPresentation(file.doc, beside.compiled, file.doc ? look : 'default', this.assetsOf(path)));
    this.set({ presentation, issues, notes, match: reopen(this.state.match), branch: reopen(this.state.branch), beside: rebound });
  }

  /** What the workers are asked to play. While rules load there is nothing: what is held is another variant's. */
  get run(): Run | null {
    const { resolved, hash, rules, loading } = this.state;
    return resolved && hash && rules && !loading ? { hash, rules, input: resolved.input } : null;
  }

  // ── Run ─────────────────────────────────────────────────────────────────

  private watch(log: GameEvent[], record: MatchRecord, from: Pick<Watched, 'hash' | 'seed' | 'binds' | 'fork' | 'variant' | 'run'>, compiled = this.state.compiled!, presentation = this.state.presentation!): Watched {
    const cache = new StateCache(log);
    const stateAt = (count: number) => cache.at(count);
    const openers = presentation.sections.map((section) => ({
      on: section.on, title: (entry: GameEvent) => titleOf(section.title, entry, { registry: compiled.registry, presentation, stateAt }),
    }));
    return {
      hash: from.hash, seed: from.seed, binds: from.binds, fork: from.fork, log, record, cache, compiled, presentation,
      ...(from.variant === undefined ? {} : { variant: from.variant }), ...(from.run ? { run: from.run } : {}),
      rows: new StateCache(log), tree: buildTree(log, 1 + compiled.scenario.setup.length, openers), decisions: decisionsOf(log), sentences: new Map(),
    };
  }

  /** A row's sentence, made once: as it is, or as `agent` may read it. */
  sentence(watched: Watched, entry: GameEvent, agent?: string): InlineNode[] {
    // Past the cursor, what reads as unknown goes by the cursor, so it isn't kept.
    const secret = agent === undefined || entry.seq < this.state.cursor ? undefined : this.secretOf(watched, agent, entry.seq);
    const key = agent === undefined ? entry.seq : `${agent}:${entry.seq}${secret?.size ? `@${this.state.cursor}` : ''}`;
    let nodes = watched.sentences.get(key);
    if (!nodes) {
      try {
        nodes = sentenceOf(entry, {
          registry: watched.compiled.registry, presentation: watched.presentation, tree: watched.tree, stateAt: (count) => watched.rows.at(count),
          ...(agent === undefined ? {} : { unseen: (one: GameEvent) => this.unseen(watched, one, agent), secret }),
        });
      } catch (error) {
        nodes = [`${entry.t} (${(error as Error).message})`];
      }
      watched.sentences.set(key, nodes);
    }
    return nodes;
  }

  /** The cards `agent` doesn't know at the cursor, or those a row at `seq`, past it, may not name. */
  secretOf(watched: Watched, agent: string, seq?: number): ReadonlySet<number> {
    const truth = watched.cache.at(this.state.cursor);
    if (!isLive(watched.compiled.registry, truth, agent)) return new Set();
    const stateAt = (count: number) => watched.rows.at(count);
    return seq === undefined ? secretCards(watched.presentation, watched.compiled, watched.tree, this.state.cursor, stateAt, agent)
      : secretFrom(watched.presentation, watched.compiled, watched.tree, this.state.cursor, stateAt, agent, seq);
  }

  /**
   * A report's field as the inspector's **Told** list draws it: as cards where the
   * look words it as cards, `?` where `viewer` doesn't know a card in it, and null
   * for a value to list as it is.
   */
  toldField(watched: Watched, type: string, name: string, value: Value, viewer?: string): InlineNode | null {
    if (viewer !== undefined && toldHoldsCard(type, watched.compiled.registry.reports.get(type)?.fields, name, watched.presentation)) {
      const secret = this.secretOf(watched, viewer);
      if ([value].flat().some((card) => typeof card === 'number' && secret.has(card))) return '?';
    }
    return watched.presentation.inlineTold(type, name, value);
  }

  /** What of an entry `agent` doesn't know. */
  unseen(watched: Watched, entry: GameEvent, agent: string) {
    return unseenIn(watched.compiled, watched.tree, entry, (count) => watched.rows.at(count), agent);
  }

  // ── Seeing as one agent ─────────────────────────────────────────────────

  /**
   * Whose view the boards, the inspector and the log show: `agent`, or nobody's
   * for everything. `gone` is the one asked for who isn't live at the cursor.
   */
  viewer(): { agent?: string; gone?: string } {
    const { viewAs, mode, cursor } = this.state;
    const watched = this.watched;
    if (mode !== 'run' || viewAs === 'all' || !watched) return {};
    let wanted = viewAs;
    if (viewAs === 'decider') {
      // The one whose decision is at the cursor or next after it; past the last, whoever made that.
      const last = watched.decisions.at(-1);
      const deciding = decidingAt(watched.log, watched.decisions, cursor) ?? (last === undefined ? null : decidingAt(watched.log, watched.decisions, last));
      if (!deciding) return {};
      wanted = deciding.agent;
    }
    return isLive(watched.compiled.registry, watched.cache.at(cursor), wanted) ? { agent: wanted } : { gone: wanted };
  }

  /** The state of a watched match at a cursor as it is drawn: the one source for all that shows it. */
  seen(watched: Watched, cursor: number): State {
    const truth = watched.cache.at(cursor);
    const { agent } = this.viewer();
    return agent !== undefined && isLive(watched.compiled.registry, truth, agent) ? viewFor(watched.compiled, truth, agent) : truth;
  }

  /**
   * The agent in View as that a watched match is drawn whole for, because it isn't live there at the cursor,
   * or `null`. The agent is the focused log's (`viewer`), so this is for the board beside it, whose caption
   * says so: the one in focus gives `gone`, and the control says that.
   */
  wholeFor(watched: Watched, cursor: number): string | null {
    const { agent } = this.viewer();
    return agent !== undefined && !isLive(watched.compiled.registry, watched.cache.at(cursor), agent) ? agent : null;
  }

  /**
   * What a board's caption says of who is to decide (`docs/studio.md`): the agent
   * of the decision at the cursor or next after it, or how the match ended. Read
   * from the log, it changes nothing (INV-1). `unknown` when the view's agent
   * can't see who it is.
   */
  toDecide(watched: Watched, cursor: number): { agent: string; name: string; color?: string } | { unknown: true } | { ended: string } {
    const deciding = decidingAt(watched.log, watched.decisions, cursor);
    if (!deciding) {
      const end = watched.log.findLast((entry) => entry.t === 'end');
      const outcome = end?.t === 'end' ? Object.entries(end.outcome).map(([name, value]) => `${name} ${plain(value)}`).join(', ') : '';
      return { ended: outcome ? `Ended: ${outcome}` : 'No decision left' };
    }
    const seen = this.seen(watched, cursor);
    // One that isn't there yet is as unknown to a view as one out of sight.
    if (seenBy(seen) && !seen.entities[deciding.agent]) return { unknown: true };
    return { agent: deciding.agent, name: this.agentName(watched, deciding.agent, cursor), color: watched.presentation.seatColor(deciding.agent, watched.cache.at(cursor)) };
  }

  /** An agent's label as its token has it, and its seat; its id too where another agent has both the same. */
  agentName(watched: Watched, id: string, cursor = this.state.cursor): string {
    const state = watched.cache.at(cursor);
    const { registry } = watched.compiled;
    if (!state.entities[id]) return id;
    const named = (one: string) => {
      const label = textOf([watched.presentation.inlineEntity(one, state)]);
      const seat = String(state.entities[one].fields[registry.kinds.get(state.entities[one].kind)!.agent!.seat]);
      return label === seat ? { label, seat: undefined } : { label, seat };
    };
    const { label, seat } = named(id);
    // Over the dead as well, so that a name stands when one of its namesakes dies.
    const shared = Object.keys(state.entities).some((other) => other !== id && isAgent(registry, state, other) && named(other).label === label && named(other).seat === seat);
    const marks = [seat, shared ? id : undefined].filter((mark) => mark !== undefined);
    return marks.length > 0 ? `${label} (${marks.join(', ')})` : label;
  }

  /** Plays the seed to its end in the session worker (S5), then stands at the start of play. */
  async play(seed = this.state.seed, expect?: { logHash: string; variant?: string }): Promise<void> {
    const run = this.run;
    if (!run || !this.state.compiled) return;
    this.pause();
    this.besides += 1;
    const flight = this.flight = { hash: run.hash };
    this.set({ seed: String(seed), running: true, error: null });
    try {
      const { log, record } = await this.sessionClient.play(run, seed);
      if (this.flight !== flight) return;
      this.flight = null;
      const match = this.watch(log, record, { hash: run.hash, seed: String(seed), binds: {} });
      // A match opened from a batch record regenerates its log; when it differs, say what changed since.
      let notice = this.state.notice;
      if (expect && expect.logHash !== record.logHash) {
        notice = `Seed ${seed} no longer plays as its record says (${expect.logHash} then, ${record.logHash} now): ${expect.variant && expect.variant !== run.hash ? 'the variant has changed since' : 'the core commit has changed since'}.`;
      } else if (expect) notice = `Seed ${seed} regenerated to its record's logHash, ${record.logHash}.`;
      this.set({ match, branch: null, beside: null, otherCursor: 0, focus: 'match', running: false, cursor: Math.min(log.length, 1 + match.compiled.scenario.setup.length), decision: null, overlay: null, draft: {}, notice,
        // Build selects in the scenario, not the match, so an edit's replay leaves the selection alone.
        ...(this.state.mode === 'build' ? {} : { selection: null }),
      });
      this.atCursor();
    } catch (error) {
      if (this.flight !== flight) return;
      this.flight = null;
      if (error instanceof Cancelled) return;
      // A throw from the rules is shown in Run, not swallowed.
      if (error instanceof InputErrors) this.set({ running: false, issues: this.state.project!.locate(this.state.resolved!, error.issues) });
      else this.set({ running: false, error: (error as Error).message });
    }
  }

  setCursor(cursor: number, animate = false, inspect = !animate): void {
    const watched = this.watched;
    if (!watched) return;
    const next = Math.max(0, Math.min(watched.log.length, Math.round(cursor)));
    if (next === this.state.cursor && !animate) return;
    const showDecision = inspect && watched.decisions.includes(next);
    const other = this.other();
    this.set({ cursor: next, animate, overlay: null, ...(showDecision ? { panel: 'inspect' } : {}), ...(other && this.state.together ? { otherCursor: sameDecision(watched, other, next) } : {}) });
    this.atCursor();
  }

  /** The state at a cursor of a watched match. */
  stateOf(watched: Watched, cursor: number): State {
    return watched.cache.at(cursor);
  }

  /** Of two matches that are no fork and parent, the one not in focus. */
  private other(): Watched | null {
    const { match, beside, focus } = this.state;
    return beside ? (focus === 'beside' ? match : beside) : null;
  }

  /** Where the other board's cursor stands: a second match's own, or a fork's at the same decision index, counted from the fork point. */
  partnerCursor(): number {
    const { match, branch, focus, cursor } = this.state;
    if (this.state.beside) return this.state.otherCursor;
    if (!match || !branch) return cursor;
    const [from, to] = focus === 'branch' ? [branch, match] : [match, branch];
    const at = branch.fork!.at;
    if (cursor <= at) return cursor;
    const index = from.decisions.filter((seq) => seq < cursor).length;
    return index >= to.decisions.length ? to.log.length : cursor >= from.log.length ? to.log.length : to.decisions[index];
  }

  /** Where the first match's board stands while a fork may be open: the other board's cursor when the fork is in focus. */
  private parentCursor(): number {
    const { match, branch, focus, cursor } = this.state;
    return match && branch && focus === 'branch' ? Math.min(this.partnerCursor(), match.log.length) : cursor;
  }

  step(by: number): void {
    this.pause();
    this.setCursor(this.state.cursor + by, false, false);
  }

  /** Steps to just before the next or the previous decision: the board shows what the seat saw. */
  stepDecision(direction: 1 | -1): void {
    const watched = this.watched;
    if (!watched) return;
    this.pause();
    const { cursor } = this.state;
    const next = direction > 0 ? watched.decisions.find((seq) => seq > cursor) : [...watched.decisions].reverse().find((seq) => seq < cursor);
    this.setCursor(next ?? (direction > 0 ? watched.log.length : 0));
  }

  toggle(): void {
    if (this.state.playing) return this.pause();
    const watched = this.watched;
    if (!watched) return;
    if (this.state.cursor >= watched.log.length) this.set({ cursor: 1 + watched.compiled.scenario.setup.length });
    this.set({ playing: true });
    this.tick();
  }

  pause(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.state.playing) this.set({ playing: false });
  }

  private tick(): void {
    const watched = this.watched;
    if (!this.state.playing || !watched) return;
    if (this.state.cursor >= watched.log.length) return this.pause();
    const interval = 1000 / this.state.speed;
    // Playback pauses a moment at each decision.
    const atDecision = watched.decisions.includes(this.state.cursor);
    this.timer = setTimeout(() => {
      this.setCursor(this.state.cursor + 1, true);
      this.tick();
    }, atDecision ? Math.max(interval * 3, 220) : interval);
  }

  /** When the cursor stands at a decision, asks the session worker what the seat saw. */
  private atCursor(): void {
    const watched = this.watched;
    const { cursor } = this.state;
    const entry = watched?.log[cursor];
    if (!watched || !entry || entry.t !== 'intent' || entry.of === undefined) {
      if (this.state.decision) this.set({ decision: null, draft: {}, refereeTool: null });
      return;
    }
    if (this.state.decision?.seq === cursor && this.state.decision.info) return;
    this.set({ decision: { seq: cursor, info: null }, draft: {}, refereeTool: null });
    if (this.state.playing) return;
    const ask = ++this.asked;
    const run = watched.run ?? this.run;
    if (!run || run.hash !== watched.hash) return;
    setTimeout(() => {
      if (ask !== this.asked) return;
      this.sessionClient.decision(run, evidenceFor(watched), cursor, watched.binds).then((info) => {
        if (ask === this.asked && this.state.cursor === cursor) this.set({ decision: { seq: cursor, info } });
      }).catch((error) => {
        if (ask === this.asked && !(error instanceof Cancelled)) this.set({ decision: { seq: cursor, info: null, error: (error as Error).message } });
      });
    }, 60);
  }

  // ── A decision, asked about ─────────────────────────────────────────────

  /** The latest drawing asked for: an earlier answer that comes after it is dropped. */
  private drawing = 0;

  /** The decision in hand and what the session worker is asked about it with; null when there is none to ask about. */
  private inHand() {
    const { decision } = this.state;
    const watched = this.watched;
    const run = watched?.run ?? this.run;
    if (!decision?.info || !watched || !run || run.hash !== watched.hash) return null;
    return { info: decision.info, args: [run, evidenceFor(watched), decision.seq] as const };
  }

  /** One intent of the decision in hand: null when it isn't offered, undefined when the decision is gone meanwhile. */
  async explain(intent: string): Promise<IntentAnswer | null | undefined> {
    const held = this.inHand();
    if (!held) return undefined;
    const answer = await this.sessionClient.explain(...held.args, intent);
    return this.state.decision?.info === held.info ? answer : undefined;
  }

  /** Draws the host calls behind one domain, candidate or gate on the board. */
  async drawCalls(intent: string, at: CallsAt): Promise<void> {
    const held = this.inHand();
    if (!held) return;
    const turn = ++this.drawing;
    const calls = await this.sessionClient.calls(...held.args, intent, at);
    if (turn === this.drawing && this.state.decision?.info === held.info) this.set({ overlay: calls });
  }

  clearOverlay(): void {
    this.drawing += 1;
    this.set({ overlay: null });
  }

  selectEntity(entity: string | undefined, cell?: Cell): void {
    const selection = entity || cell ? { entity, cell } : null;
    this.set({ ...(entity && this.cutAway(entity) ? { level: null } : {}), selection, ...(selection && this.state.mode === 'run' ? { panel: 'inspect' } : {}) });
  }

  /** Whether an entity stands above the level the boards are cut at, as the state on show has it. */
  private cutAway(entity: string): boolean {
    const { level, mode, compiled, presentation, cursor } = this.state;
    if (level === null) return false;
    const watched = mode === 'run' ? this.watched : null;
    const shown = watched?.presentation ?? presentation;
    const state = watched ? this.seen(watched, cursor) : compiled && this.startState(compiled);
    return !!shown && !!state && shown.layout(state).some(({ items }) => items.some((item) => item.entity === entity && isAbove(item.point?.h, level)));
  }

  // ── Forks (spec 9.1) ────────────────────────────────────────────────────

  setDraft(draft: ForkSteps): void {
    this.set({ draft });
  }

  /** A referee's ground change at the decision the cursor stands at, added to the fork being put together. */
  paintGround(cell: Cell): void {
    const tool = this.state.refereeTool;
    const seat = this.refereeSeat();
    if (!tool || !seat) return;
    const at = cell.z === undefined ? [cell.x, cell.y] : [cell.x, cell.y, cell.z];
    const changes = [...(this.state.draft.author?.changes ?? []).filter((change) => !('ground' in change && change.ground.layer === tool.layer
      && JSON.stringify(change.ground.at) === JSON.stringify(at))), { ground: { at, layer: tool.layer, value: tool.value } }];
    this.set({ draft: { ...this.state.draft, author: { seat, changes } } });
  }

  /** The scenario's referee seat; a referee change needs one. */
  refereeSeat(): string | undefined {
    const seats = this.state.compiled?.scenario.doc.seats ?? {};
    return Object.keys(seats).find((seat) => seats[seat].referee);
  }

  /** Plays the fork being put together and opens the branch beside its parent. */
  async runFork(steps: ForkSteps = this.state.draft, seq?: number): Promise<Watched | null> {
    if (this.state.focus === 'beside') {
      this.set({ error: 'A fork leaves the first match: focus it to fork.' });
      return null;
    }
    const notice = this.makeWayForFork();
    const at = seq ?? this.state.cursor;
    const parent = this.watched;
    const run = this.run;
    if (!parent || !run) return null;
    this.pause();
    this.opening = null;
    this.set({ running: true, error: null, ...notice });
    try {
      const { log, record } = await this.sessionClient.branch(run, evidenceFor(parent), at, steps, parent.binds);
      const branch = this.watch(log, record, {
        hash: run.hash, seed: parent.seed, binds: { ...parent.binds, ...steps.bind }, fork: { at, steps, parent: parent.fork?.id ?? null },
      });
      this.set({ match: parent, branch, focus: 'branch', running: false, cursor: at, draft: {}, refereeTool: null, decision: null });
      this.atCursor();
      return branch;
    } catch (error) {
      if (!(error instanceof Cancelled)) this.set({ running: false, error: (error as Error).message });
      return null;
    }
  }

  forks(): ForkDoc[] {
    const { project, ruleset, variant } = this.state;
    return project ? listForks(project, ruleset, variant) : [];
  }

  /** Saves the open branch as a fork: what was done at its decision, and the hash of the log that gives. */
  saveBranch(id: string, title?: string): void {
    const { project, branch, ruleset, variant } = this.state;
    if (!project || !branch?.fork) return;
    saveFork(project, ruleset, {
      format: 1, fork: { id, ...(title ? { title } : {}) }, variant: { id: variant, hash: branch.hash }, seed: branch.seed,
      parent: branch.fork.parent ?? null, at: branch.fork.at, steps: toSteps(branch.fork.steps), logHash: branch.record.logHash,
    });
    branch.fork.id = id;
    this.set({ revision: project.revision, notice: `Saved the fork "${id}".` });
  }

  /** Regenerates a saved fork: the match, then each fork of its chain, and checks the result against its `logHash`. */
  async openFork(id: string): Promise<void> {
    const run = this.run;
    const { compiled } = this.state;
    if (!run || !compiled) return;
    this.pause();
    const closed = this.makeWayForFork().notice ?? '';
    this.opening = null;
    this.set({ running: true, error: null });
    try {
      const chain = chainOf(this.forks(), id);
      const fork = chain.at(-1)!;
      const binds: Record<string, string>[] = [{}];
      const { runs } = await regenerate(
        chain,
        (seed) => this.sessionClient.play(run, seed),
        (parent, seq, steps, held) => {
          binds.push({ ...held, ...steps.bind });
          return this.sessionClient.branch(run, evidenceFor({ ...parent, hash: run.hash }), seq, steps, held);
        },
      );
      const watched = runs.map((played, index) => this.watch(played.log, played.record, {
        hash: run.hash, seed: String(fork.seed), binds: binds[index],
        fork: index === 0 ? undefined : { id: chain[index - 1].fork.id, at: chain[index - 1].at, steps: {}, parent: chain[index - 1].parent ?? null },
      }));
      const branch = watched.at(-1)!;
      const matches = fork.logHash === undefined || fork.logHash === branch.record.logHash;
      this.set({
        match: watched.at(-2)!, branch, focus: 'branch', running: false, seed: String(fork.seed), cursor: fork.at, decision: null, draft: {},
        notice: `${closed && `${closed} `}${matches ? `The fork "${id}" regenerated to its logHash, ${branch.record.logHash}.`
          : `The fork "${id}" no longer regenerates to its log (${fork.logHash} then, ${branch.record.logHash} now): ${fork.variant.hash === run.hash ? 'the core commit has' : 'the variant has'} changed since.`}`,
      });
      this.atCursor();
    } catch (error) {
      if (!(error instanceof Cancelled)) this.set({ running: false, error: (error as Error).message });
    }
  }

  /** Closes the fork. The first match stays where its board stood, which with the fork in focus is not the fork's cursor. */
  closeBranch(): void {
    this.set({ branch: null, focus: 'match', cursor: this.parentCursor() });
    this.atCursor();
  }

  // ── Two matches side by side (`docs/studio.md`) ─────────────────────────

  /** Closes a second match for a fork, which takes its place, and gives the notice that says so. */
  private makeWayForFork(): { notice?: string } {
    if (!this.state.beside) return {};
    this.closeBeside();
    return { notice: 'The second match was closed: a fork takes its place beside the first.' };
  }

  /** A match by what tells it from another: its variant's title, its seed and its log hash. */
  nameOf(watched: Watched): string {
    const { project, ruleset, variant } = this.state;
    const id = watched.variant ?? variant;
    return `${project?.variant(ruleset, id)?.title ?? id} · seed ${watched.seed} · ${watched.record.logHash}`;
  }

  /**
   * Plays a seed of a variant of the ruleset in hand and opens it beside the
   * match being watched, which stays as it is, at its cursor. From a batch's
   * record, the run's variant and the regenerated log hash are checked first.
   * What can't be opened is refused with the reason, and nothing changes.
   */
  async openBeside(seed: string | number = this.state.seed, variant = this.state.variant, ruleset = this.state.ruleset, from?: { batch: Batch; record: BatchRecord }): Promise<Watched | null> {
    const refuse = (why: string): null => {
      this.set({ error: `Seed ${seed} of ${from ? `run ${runId(from.batch.path)}` : `"${variant}"`} was not opened beside the match: ${why}.` });
      return null;
    };
    const match = this.state.match;
    if (!match || this.flight) return refuse(this.flight ? 'the first match is still playing' : 'no match is being watched');
    if (ruleset !== this.state.ruleset) return refuse(`it is a match of ${ruleset}, and the one being watched is of ${this.state.ruleset}: two rulesets share no decisions to step by`);
    if (String(seed).trim() === '') return refuse('it names no seed');
    if (from && failed(from.record)) return refuse(`it failed: ${from.record.error}`);
    const turn = this.dropOpen();
    const { exists, run } = await this.runOf(variant);
    if (turn !== this.besides || this.state.match !== match) return null;
    const stale = from && run && (from.batch.doc.core !== CORE_COMMIT ? 'it was played on another core'
      : run.hash !== from.batch.doc.variant.hash || (from.record as { variant: string }).variant !== run.hash ? 'its variant has changed since it was played' : null);
    const why = !exists ? (from ? 'its variant is gone' : 'there is no such variant') : !run ? 'its variant has errors' : stale ? `${stale}, so the match can't be regenerated` : null;
    if (why || !run) return refuse(why!);
    this.pause();
    this.opening = turn;
    this.set({ running: true, error: null });
    const live = () => turn === this.besides && this.state.match?.log === match.log;
    try {
      const { log, record } = await this.sessionClient.play(run, seed);
      if (!live()) return null;
      const expected = from && !failed(from.record) ? from.record.logHash : undefined;
      if (expected !== undefined && expected !== record.logHash) {
        this.set({ running: false });
        return refuse(`it no longer plays as its record says (${expected} then, ${record.logHash} now)`);
      }
      // Its own compile and look, so its board draws its own map.
      const scene = run.hash === match.hash ? match : await this.sceneOf(variant);
      if (!live()) return null;
      if (!scene) {
        this.set({ running: false });
        return refuse('its variant has errors');
      }
      const first = this.state.match!;
      const beside = this.watch(log, record, { hash: run.hash, seed: String(seed), binds: {}, variant, run }, scene.compiled, scene.presentation);
      const forked = this.state.branch !== null;
      // The first match keeps its cursor, which is the other board's when a second match or a fork is in focus.
      const cursor = this.state.focus === 'beside' ? this.state.otherCursor : this.parentCursor();
      this.set({
        beside, branch: null, focus: 'match', mode: 'run', running: false, cursor, draft: {}, refereeTool: null, decision: null, overlay: null,
        otherCursor: this.state.together ? sameDecision(first, beside, cursor) : Math.min(log.length, 1 + beside.compiled.scenario.setup.length),
        notice: [forked ? 'The fork was closed: a second match takes its place beside the first.' : '', expected === undefined ? '' : `Seed ${seed} regenerated to its record's logHash, ${record.logHash}.`].filter(Boolean).join(' ') || this.state.notice,
      });
      this.atCursor();
      return beside;
    } catch (error) {
      if (turn !== this.besides || error instanceof Cancelled) return null;
      this.set({ running: false });
      return refuse((error as Error).message.replace(/\.$/, ''));
    } finally {
      if (this.opening === turn) this.opening = null;
    }
  }

  /**
   * Makes any open of a second match that is still pending unwanted, and gives the turn after it. The open
   * leaves without a word, so `running` is put down here if it held it: a play that takes `running` after
   * this keeps it, and so does a fork, which takes `running` from the open as it starts.
   */
  private dropOpen(): number {
    if (this.opening === this.besides) this.set({ running: false });
    return ++this.besides;
  }

  /** Opens a batch record's match beside the one being watched: that seed, under that run's variant. */
  besideRecord(batch: Batch, record: BatchRecord): Promise<Watched | null> {
    return this.openBeside(record.seed, batch.doc.variant.id, batch.doc.ruleset, { batch, record });
  }

  /** Closes the second match. The first stays at its own cursor. */
  closeBeside(): void {
    const { beside, focus, cursor, otherCursor } = this.state;
    if (!beside) return;
    this.pause();
    this.dropOpen();
    this.set({ beside: null, focus: 'match', cursor: focus === 'beside' ? otherCursor : cursor, otherCursor: 0, ...(focus === 'beside' ? { selection: null, overlay: null, decision: null, draft: {} } : {}) });
    this.atCursor();
  }

  /** Moves the log, the inspector, the transport and the keys to one of the boards. With two matches, neither board moves. */
  focusOn(focus: StudioState['focus']): void {
    if (focus === this.state.focus || (focus === 'branch' && !this.state.branch) || (focus === 'beside' && !this.state.beside)) return;
    if (!this.state.beside) return this.set({ focus });
    this.pause();
    const { cursor, otherCursor } = this.state;
    this.set({ focus, cursor: otherCursor, otherCursor: cursor, animate: false, selection: null, overlay: null, decision: null, draft: {}, refereeTool: null });
    this.atCursor();
  }

  /** Steps two matches together by decision, or leaves each its own cursor. Turning it on brings the other to the focused one's decision. */
  setTogether(together: boolean): void {
    const [watched, other] = [this.watched, this.other()];
    this.set({ together, ...(together && watched && other ? { otherCursor: sameDecision(watched, other, this.state.cursor) } : {}) });
  }

  /**
   * Puts both cursors at the first event, after the seed, at which the two
   * logs differ. Two equal logs move nothing, and the notice says so.
   */
  firstDifference(): number | null {
    const { match, beside } = this.state;
    if (!match || !beside) return null;
    const at = firstDifference(match.log, beside.log);
    if (at === null) {
      this.set({ notice: 'The two logs are the same: there is no difference to go to.' });
      return null;
    }
    this.pause();
    const ends = at === Math.min(match.log.length, beside.log.length);
    this.set({
      cursor: at, otherCursor: at, animate: false, overlay: null,
      notice: ends ? `The ${match.log.length < beside.log.length ? 'first' : 'second'} match's log is the start of the other's: both stand at its end, entry ${at}.` : `The two logs first differ at entry ${at}.`,
    });
    this.atCursor();
    return at;
  }

  /** Where the match not in focus stands, as a place on the focused log: the decision of the same number. */
  otherMark(): number | null {
    const [watched, other] = [this.watched, this.other()];
    return watched && other ? sameDecision(other, watched, this.state.otherCursor) : null;
  }

  /** What is folded and selected in a watched log. Presentation only: no record, variant hash or replay position reads it (INV-1). */
  foldsOf(watched: Watched): Folds {
    return this.state.folds.get(watched.log) ?? NO_FOLDS;
  }

  /** Keeps a watched log's folds, and drops those of logs no longer open. */
  setFolds(watched: Watched, folds: Folds): void {
    const open = [this.state.match, this.state.branch, this.state.beside].flatMap((held) => (held ? [held.log] : []));
    const kept = new Map(open.flatMap((log) => (this.state.folds.has(log) ? [[log, this.state.folds.get(log)!] as const] : [])));
    this.set({ folds: kept.set(watched.log, folds) });
  }

  toggleSection(id: InspectorSection): void {
    const folded = new Set(this.state.foldedSections);
    if (!folded.delete(id)) folded.add(id);
    // A referee tool nobody can see must not take the board's next click.
    this.set({ foldedSections: folded, ...(id === 'fork' ? { refereeTool: null } : {}) });
  }

  private readonly starts = new WeakMap<Compiled, State>();

  /**
   * The state a scenario starts in: its setup, before anything is played. One
   * object for each compiled variant, so a component that selects it settles.
   */
  startState(compiled: Compiled): State {
    let start = this.starts.get(compiled);
    if (!start) this.starts.set(compiled, start = compiled.scenario.setup.reduce<State>((state, event) => apply(state, event), emptyState()));
    return start;
  }

  /** Another variant of the ruleset, compiled on the page to draw its map: a batch's heatmap lies over its own variant's map. */
  async sceneOf(variant: string): Promise<{ compiled: Compiled; presentation: Presentation; start: State } | null> {
    const { project, ruleset, look } = this.state;
    const resolved = project?.resolve(ruleset, variant);
    if (!project || !resolved || resolved.issues.length > 0) return null;
    const [hash, rules] = await Promise.all([variantHash(resolved.input), rulesHash(resolved.input)]);
    const key = `${hash}|${look}|${project.revision}`;
    if (!this.compiledByHash.has(key)) {
      try {
        const compiled = this.cache.get({ hash, rules, input: resolved.input });
        const file = look === 'none' ? undefined : project.studioDoc<PresentationDoc>('presentation', this.presentationPath()).doc;
        if (this.compiledByHash.size > 6) this.compiledByHash.clear();
        this.compiledByHash.set(key, { compiled, presentation: bindPresentation(file, compiled, look, this.assetsOf(this.presentationPath())), start: this.startState(compiled) });
      } catch {
        return null;
      }
    }
    return this.compiledByHash.get(key)!;
  }

  // ── Analyze ─────────────────────────────────────────────────────────────

  /** The seed range a variant's batches run over: its own default, else 1 to 40. */
  seedRange(): { from: number; to: number } {
    return this.state.resolved?.variant.doc.seeds ?? { from: 1, to: 40 };
  }

  staleOf(batch: Batch): Stale[] {
    const { variant, hash, metricsHash: metrics } = this.state;
    // A batch of another variant is checked against what that variant resolves to now.
    if (batch.doc.variant.id === variant) return staleness(batch, { hash: hash ?? undefined, metrics });
    return staleness(batch, { hash: this.hashes.get(batch.doc.variant.id), metrics });
  }

  /** The hash each variant of the ruleset resolves to now, worked out when Analyze opens. */
  readonly hashes = new Map<string, string>();

  async refreshHashes(): Promise<void> {
    const { project, ruleset } = this.state;
    if (!project) return;
    this.hashes.clear();
    for (const variant of project.variants(ruleset)) {
      const resolved = project.resolve(ruleset, variant.id);
      if (resolved && resolved.issues.length === 0) this.hashes.set(variant.id, await variantHash(resolved.input));
    }
    this.set({ batches: listBatches(project, ruleset) });
  }

  /** Why a run can't be resumed, as far as the page knows without asking: `resumeBatch` looks again. */
  resumeBlocksOf(batch: Batch): string[] {
    const { project, ruleset, variant, hash, metricsHash: metrics } = this.state;
    const id = batch.doc.variant.id;
    return resumeBlocks(batch, { exists: Boolean(project?.variant(ruleset, id)), hash: id === variant ? hash ?? undefined : this.hashes.get(id), metrics });
  }

  /** What a variant resolves to now, hashed afresh: what a kept run is checked against before anything of it is played. */
  private async runOf(variant: string): Promise<{ exists: boolean; run: Run | null }> {
    const { project, ruleset } = this.state;
    const exists = Boolean(project?.variant(ruleset, variant));
    const resolved = exists ? project!.resolve(ruleset, variant) : undefined;
    if (!resolved || resolved.issues.length > 0) return { exists, run: null };
    return { exists, run: await makeRun(resolved.input) };
  }

  /**
   * Runs the variant in hand over a seed range across the pool, as a new run
   * in a folder of its own. Every seed is played: nothing is taken from
   * another run, and no other run is touched.
   */
  async runBatch(range = this.seedRange()): Promise<Batch | null> {
    const { project, ruleset, variant, metricsHash: digest } = this.state;
    const run = this.run;
    if (!project || !run || this.batch) return null;
    const doc: BatchDoc = { format: 1, variant: { id: variant, hash: run.hash }, ruleset, core: CORE_COMMIT, seeds: range, metrics: digest, ran: new Date().toISOString() };
    return this.dispatch(project, newRunPath(project, ruleset, variant), doc, [], seedsOf(range), run, this.metricsDoc().doc ?? null);
  }

  /**
   * Plays the seeds one run has no record for, into that run. The variant,
   * the core commit, the metrics and the records are checked again here, and
   * a run that fails any of them is left as it is, with the reason.
   */
  async resumeBatch(path: string): Promise<Batch | null> {
    const { project, ruleset } = this.state;
    if (!project || this.batch || this.removing === path) return null;
    const refuse = (why: string): null => {
      this.set({ error: `Run ${runId(path)} was not resumed: ${why}.` });
      return null;
    };
    const held = listBatches(project, ruleset).find((batch) => batch.path === path);
    if (!held) return refuse('it is not in this project');
    const [{ exists, run }, metricsDoc] = [await this.runOf(held.doc.variant.id), this.metricsDoc()];
    const metrics = await metricsHash(metricsDoc.doc ?? null);
    if (this.state.project !== project || this.state.ruleset !== ruleset || this.batch || this.removing === path) return null;
    // Read again after the waits: what is resumed is what the folder holds now.
    const batch = listBatches(project, ruleset).find((kept) => kept.path === path);
    if (!batch) return refuse('it is not in this project');
    const blocks = resumeBlocks(batch, { exists, hash: run?.hash, metrics });
    if (blocks.length > 0) return refuse(blocks.join(', '));
    if (!run) return refuse('its variant has errors');
    return this.dispatch(project, path, batch.doc, batch.records, missingSeeds(batch.doc.seeds, batch.records), run, metricsDoc.doc ?? null);
  }

  /** Plays `todo` across the pool and writes the run's folder: what it held, and what came in, cancelled or not. */
  private async dispatch(project: Project, path: string, doc: BatchDoc, have: BatchRecord[], todo: string[], run: Run, metrics: MetricsDoc | null): Promise<Batch | null> {
    const { ruleset } = doc;
    this.set({ progress: { variant: doc.variant.id, path, done: have.length, total: have.length + todo.length, startedAt: performance.now() }, error: null });
    const batch = this.batch = this.batchPool.run(run, todo, metrics, (_record, done) => {
      this.set({ progress: { ...this.state.progress!, done: have.length + done } });
    });
    try {
      const { records } = await batch.done;
      const written = writeBatch(project, doc, [...have, ...records], undefined, path);
      // The folder may refuse the write. The run is then held by the page alone, and says so.
      const unsaved = await project.flushed().then(() => null, (error: Error) => error.message);
      this.hashes.set(doc.variant.id, run.hash);
      const here = this.state.project === project && this.state.ruleset === ruleset;
      this.set({
        progress: null,
        error: unsaved === null ? this.state.error : `Run ${runId(path)} was not saved to the folder, and lasts only for this page: ${unsaved}`,
        ...(here ? { batches: listBatches(project, ruleset), revision: project.revision, selectedBatches: [...new Set([...this.state.selectedBatches, path])] } : {}),
      });
      return written;
    } catch (error) {
      this.set({ progress: null, error: (error as Error).message });
      return null;
    } finally {
      this.batch = null;
    }
  }

  cancelBatch(): void {
    this.batch?.cancel();
  }

  toggleBatch(path: string): void {
    const selected = this.state.selectedBatches;
    this.set({ selectedBatches: selected.includes(path) ? selected.filter((held) => held !== path) : [...selected, path] });
  }

  /** The run being deleted, which nothing may resume meanwhile. */
  private removing: string | null = null;

  /**
   * Deletes one run's folder once the tester has confirmed it by name, with
   * its selection and its heatmap. Nothing held changes unless the folder let
   * it go. A run that is playing, and a path that isn't one run's own folder,
   * are refused.
   */
  async deleteBatch(path: string, confirm: (message: string) => boolean = (message) => window.confirm(message)): Promise<boolean> {
    const { project, ruleset } = this.state;
    if (!project || this.removing) return false;
    const refusal = this.state.progress?.path === path ? 'it is running' : deleteRefusal(project, path);
    if (refusal) {
      this.set({ error: `${path} was not deleted: ${refusal}.` });
      return false;
    }
    const batch = listBatches(project, ruleset).find((held) => held.path === path)!;
    const { recorded } = tally(batch);
    const title = project.variant(ruleset, batch.doc.variant.id)?.title ?? batch.doc.variant.id;
    if (!confirm(`Delete run ${runId(path)} of ${title}: ${recorded} recorded, seeds ${batch.doc.seeds.from} to ${batch.doc.seeds.to}?\n\n${path}\n\nNo other run is touched. This can't be undone.`)) return false;
    if (this.state.progress?.path === path) return false;
    this.removing = path;
    try {
      await project.delete(path);
    } catch (error) {
      this.set({ error: `Run ${runId(path)} was not deleted, and is still in the folder: ${(error as Error).message}` });
      return false;
    } finally {
      this.removing = null;
    }
    if (this.state.project !== project) return true;
    const selected = this.state.selectedBatches.filter((held) => held !== path);
    this.set({
      revision: project.revision, selectedBatches: selected, heat: selected.length > 0 ? this.state.heat : null, error: null,
      ...(this.state.ruleset === ruleset ? { batches: listBatches(project, ruleset) } : {}),
    });
    return true;
  }

  /**
   * Opens a record's match in Run: its variant and seed, regenerated and
   * checked against its `logHash`. A record of a variant that has changed
   * since is not opened: what would play is another match.
   */
  async openRecord(batch: Batch, record: BatchRecord): Promise<void> {
    if (failed(record)) return this.set({ error: `Seed ${record.seed} failed in run ${runId(batch.path)}: ${record.error}` });
    const { exists, run } = await this.runOf(batch.doc.variant.id);
    const why = !exists ? 'its variant is gone' : !run ? 'its variant has errors'
      : batch.doc.core !== CORE_COMMIT ? 'it was played on another core'
        : run.hash !== batch.doc.variant.hash || record.variant !== run.hash ? 'its variant has changed since it was played' : null;
    if (why) return this.set({ error: `Seed ${record.seed} of run ${runId(batch.path)} was not opened: ${why}, so the match can't be regenerated.` });
    this.set({ mode: 'run' });
    if (batch.doc.variant.id !== this.state.variant) await this.select(this.state.ruleset, batch.doc.variant.id);
    await this.play(record.seed, { logHash: record.logHash, variant: record.variant });
  }

  // ── Build ───────────────────────────────────────────────────────────────

  /**
   * The variant edits are written to. Editing on a base variant first asks
   * for a new variant's name, and moves to it.
   */
  editable(): string | null {
    const { project, ruleset, variant, resolved } = this.state;
    if (!project || !resolved) return null;
    if (!resolved.variant.base) return variant;
    const name = window.prompt(`"${resolved.variant.title}" is a base variant, and the studio never writes base files.\nName a new variant to hold your changes:`, `${resolved.variant.scenario}-edit`);
    if (!name) return null;
    try {
      project.createVariant(ruleset, name, resolved.variant);
      this.set({ variant: name, revision: project.revision });
      return name;
    } catch (error) {
      this.set({ error: (error as Error).message });
      return null;
    }
  }

  private remember(path: string): void {
    const held = this.history.get(path) ?? { undo: [], redo: [] };
    held.undo.push(this.state.project!.text(path));
    held.redo = [];
    this.history.set(path, held);
  }

  /** Writes a studio file in place: a presentation file, the metrics, a variant's own file. */
  writeFile(path: string, text: string, options: { soon?: boolean } = {}): void {
    const project = this.state.project!;
    if (project.text(path) === text) return;
    this.remember(path);
    project.write(path, text);
    this.set({ revision: project.revision });
    if (options.soon) this.recompileSoon();
    else void this.recompile();
  }

  /** Writes a document of the variant in hand, as a path under the ruleset's folder: saving a base document writes a shadow. */
  writeDocument(rel: string, text: string, options: { soon?: boolean } = {}): string | null {
    const variant = this.editable();
    if (!variant) return null;
    const path = `${this.state.project!.variantDir(this.state.ruleset, variant)}/files/${rel}`;
    this.writeFile(path, text, options);
    return path;
  }

  updateVariant(change: (doc: VariantDoc) => VariantDoc): void {
    const variant = this.editable();
    const project = this.state.project!;
    if (!variant) return;
    const path = `${project.variantDir(this.state.ruleset, variant)}/variant.yaml`;
    this.remember(path);
    project.writeVariant(this.state.ruleset, variant, change(structuredClone(project.variant(this.state.ruleset, variant)!.doc)));
    this.set({ revision: project.revision });
    void this.recompile();
  }

  /** Where a document of the variant in hand is written: its undo history is kept under this path, whether or not the file exists yet. */
  shadowPath(rel: string): string {
    return `${this.state.project!.variantDir(this.state.ruleset, this.state.variant)}/files/${rel}`;
  }

  canUndo(path: string): boolean {
    return (this.history.get(path)?.undo.length ?? 0) > 0;
  }

  canRedo(path: string): boolean {
    return (this.history.get(path)?.redo.length ?? 0) > 0;
  }

  /** Undo and redo, per document. */
  undo(path: string, redo = false): void {
    const project = this.state.project!;
    const held = this.history.get(path);
    const [from, to] = redo ? [held?.redo, held?.undo] : [held?.undo, held?.redo];
    if (!from || from.length === 0) return;
    const text = from.pop();
    to!.push(project.text(path));
    if (text === undefined) project.remove(path);
    else project.write(path, text);
    this.set({ revision: project.revision });
    void this.recompile();
  }

  /** The text of a document as the variant in hand sees it, and the file it is read from. */
  document(rel: string): { path: string; text: string | undefined; shadowed: boolean } {
    const { project, ruleset, variant } = this.state;
    const path = project!.effective(ruleset, variant, rel);
    return { path, text: project!.text(path), shadowed: path.startsWith('studio/') };
  }

  parsed<T>(path: string): T | undefined {
    try {
      return parse(this.state.project!.text(path) ?? '') as T;
    } catch {
      return undefined;
    }
  }

  setTheme(theme: 'light' | 'dark'): void {
    document.documentElement.dataset.theme = theme;
    this.set({ theme });
  }

  toggleLayer(layer: string): void {
    const hidden = this.state.hiddenLayers;
    this.set({ hiddenLayers: hidden.includes(layer) ? hidden.filter((held) => held !== layer) : [...hidden, layer] });
  }
}

export const studio = new Studio();

/** Reads a part of the store, and renders again when that part changes. */
export function useStudio<T>(select: (state: StudioState) => T): T {
  return useSyncExternalStore(studio.subscribe, () => select(studio.state));
}

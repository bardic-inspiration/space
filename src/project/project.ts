// The project folder (spec 4): base files as core lays them out, and the
// studio's folder beside them. A project is read whole into memory when it
// opens; reads are then synchronous, and a write goes to memory and to the
// folder. Nothing outside `studio/` is ever written (S6).

import { LineCounter, isMap, isScalar, isSeq, parse, parseDocument, stringify, type Document, type Node } from '../yaml.ts';
import { CORE_COMMIT, authorAt, expandPatterns, listedModules, mergeLayers, type LayerInput, type Ownership } from '../core.ts';
import type { Issue, RunInput } from '../engine/index.ts';
import { settled } from '../engine/input.ts';
import { guard, type ProjectFiles } from './files.ts';
import { STUDIO_FORMAT, checkDoc, type StudioDoc } from './schemas.ts';

/** An issue placed in a file: what the editor and the errors list show. */
export interface FileIssue {
  file: string;
  /** 1-based. */
  line?: number;
  path: string;
  message: string;
  /** Where else it may have been written, when several places could have and `file` is only the first of them. */
  candidates?: { file: string; line?: number }[];
}

export interface VariantDoc {
  format: number;
  variant: { id: string; title?: string; notes?: string };
  ruleset: string;
  scenario: string;
  extensions?: string[];
  behaviors?: string[];
  bind?: Record<string, string>;
  map?: string;
  limits?: { maxDecisions?: number };
  seeds?: { from: number; to: number };
}

export interface VariantInfo {
  id: string;
  title: string;
  ruleset: string;
  scenario: string;
  /** True for the implicit variant of a scenario: the scenario as written, with every behavior set that applies. */
  base: boolean;
  doc: VariantDoc;
}

/** Which file each part of an input was read from. */
export interface Sources {
  kit: string;
  ruleset: string;
  modules: string[];
  extensions: string[];
  behaviors: string[];
  content: string[];
  scenario: string;
  maps: Record<string, string>;
  /** The variant's own file; absent for a base variant. */
  variant?: string;
}

export interface Resolved {
  variant: VariantInfo;
  input: RunInput;
  sources: Sources;
  /** What kept the input from being read at all: a missing file, YAML that does not parse. */
  issues: FileIssue[];
}

/** The id of a scenario's base variant. */
export const baseId = (scenario: string): string => `@${scenario}`;

/** The folders of a ruleset's documents beside `ruleset.yaml`. */
const FOLDERS = ['modules', 'extensions', 'behaviors', 'content', 'maps', 'scenarios'] as const;
type Folder = (typeof FOLDERS)[number];
const idOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.yaml$/, '');

export class Project {
  readonly files: ProjectFiles;
  private readonly texts = new Map<string, string>();
  private readonly parsed = new Map<string, { text: string; doc: unknown; error?: FileIssue }>();
  private pending: Promise<void> = Promise.resolve();
  /** The first write the folder refused since `flushed` last looked. */
  private refused: Error | null = null;
  /** Bumped on every write, so views know to look again. */
  revision = 0;
  /** The core commit the project was last used with, when it differs from this build's. */
  staleCore?: string;

  private constructor(files: ProjectFiles) {
    this.files = files;
  }

  static async open(files: ProjectFiles): Promise<Project> {
    const project = new Project(files);
    const paths = (await files.list(['kit', 'rulesets', 'studio'])).filter((path) => /\.(yaml|jsonl)$/.test(path));
    await Promise.all(paths.map(async (path) => {
      const text = await files.read(path);
      if (text !== undefined) project.texts.set(path, text);
    }));
    if (project.rulesets().length === 0) throw new Error('this folder has no rulesets/<id>/ruleset.yaml: it is not a project');
    const meta = project.doc<{ core?: string }>('studio/project.yaml');
    if (meta?.core !== undefined && String(meta.core) !== CORE_COMMIT) project.staleCore = String(meta.core);
    return project;
  }

  get name(): string {
    return this.files.name;
  }

  /** Notes the core commit in use. Called before the first write of a session, not on open: opening changes nothing. */
  private stamp(): void {
    const path = 'studio/project.yaml';
    const meta = this.doc<{ title?: string; core?: string }>(path);
    if (meta?.core === CORE_COMMIT) return;
    this.put(path, `format: ${STUDIO_FORMAT}\ntitle: ${JSON.stringify(meta?.title ?? this.name)}\ncore: ${CORE_COMMIT}\n`);
  }

  // ── Files ───────────────────────────────────────────────────────────────

  text(path: string): string | undefined {
    return this.texts.get(path);
  }

  has(path: string): boolean {
    return this.texts.has(path);
  }

  /** A file that isn't text, read from the folder now: an image of a look's art. */
  asset(path: string): Promise<Blob | undefined> {
    return this.files.asset(path);
  }

  /** Every held path under a folder. */
  under(folder: string): string[] {
    const prefix = folder.endsWith('/') ? folder : `${folder}/`;
    return [...this.texts.keys()].filter((path) => path.startsWith(prefix)).sort();
  }

  private put(path: string, text: string): void {
    guard(path);
    this.texts.set(path, text);
    this.revision += 1;
    this.pending = this.pending.then(() => this.files.write(path, text)).catch((error) => this.refuse(error));
  }

  private refuse(error: unknown): void {
    console.error(error);
    this.refused ??= error instanceof Error ? error : new Error(String(error));
  }

  write(path: string, text: string): void {
    guard(path);
    if (path !== 'studio/project.yaml') this.stamp();
    this.put(path, text);
  }

  remove(path: string): void {
    guard(path);
    for (const held of [...this.texts.keys()]) if (held === path || held.startsWith(`${path}/`)) this.texts.delete(held);
    this.revision += 1;
    this.pending = this.pending.then(() => this.files.remove(path)).catch((error) => this.refuse(error));
  }

  /**
   * Removes a file or a folder from the project's files first, and from what
   * is held only once they have let it go. When they refuse it rejects, and
   * the project holds what it held.
   */
  async delete(path: string): Promise<void> {
    guard(path);
    const gone = this.pending.then(() => this.files.remove(path));
    this.pending = gone.catch(() => undefined);
    await gone;
    for (const held of [...this.texts.keys()]) if (held === path || held.startsWith(`${path}/`)) this.texts.delete(held);
    this.revision += 1;
  }

  /** Resolves once every write so far has reached the folder. */
  saved(): Promise<void> {
    return this.pending;
  }

  /** As `saved`, and rejects with the first write since it was last called that the folder refused. */
  async flushed(): Promise<void> {
    await this.pending;
    const refused = this.refused;
    this.refused = null;
    if (refused) throw refused;
  }

  /** What the files hold for a path already parsed, when it is the value of the text that now stands. */
  private given(path: string, text: string): { value: unknown } | undefined {
    const known = this.files.parsed?.(path);
    return known && known.text === text ? known : undefined;
  }

  /**
   * A file parsed as YAML. A file that does not parse is `undefined`, and
   * `parseIssue` says why. A text the files hold a value for is not read again.
   */
  doc<T = unknown>(path: string): T | undefined {
    const text = this.texts.get(path);
    if (text === undefined) return undefined;
    let held = this.parsed.get(path);
    if (!held || held.text !== text) {
      held = { text, doc: undefined };
      const known = this.given(path, text);
      if (known) held.doc = settled(known.value);
      else {
        try {
          held.doc = settled(parse(text));
        } catch (error) {
          const found = error as { message: string; linePos?: { line: number }[] };
          held.error = { file: path, line: found.linePos?.[0]?.line, path: '', message: found.message.split('\n')[0] };
        }
      }
      this.parsed.set(path, held);
    }
    return held.doc as T | undefined;
  }

  parseIssue(path: string): FileIssue | undefined {
    this.doc(path);
    return this.parsed.get(path)?.error;
  }

  /** A studio document, schema-checked. */
  studioDoc<T>(kind: StudioDoc, path: string): { doc?: T; issues: FileIssue[] } {
    if (!this.has(path)) return { issues: [] };
    const doc = this.doc<T>(path);
    const broken = this.parseIssue(path);
    if (broken) return { issues: [broken] };
    const issues = checkDoc(kind, doc).map((issue) => this.place(path, issue.path.split('.').slice(1), issue));
    return issues.length > 0 ? { issues } : { doc, issues };
  }

  // ── The layout ──────────────────────────────────────────────────────────

  rulesets(): string[] {
    return [...this.texts.keys()].flatMap((path) => /^rulesets\/([^/]+)\/ruleset\.yaml$/.exec(path)?.[1] ?? []).sort();
  }

  rulesetTitle(ruleset: string): string {
    return this.doc<{ ruleset?: { title?: string } }>(`rulesets/${ruleset}/ruleset.yaml`)?.ruleset?.title ?? ruleset;
  }

  variantDir(ruleset: string, variant: string): string {
    return `studio/variants/${ruleset}/${variant}`;
  }

  /** The file that stands for `rel` (a path under the ruleset's folder) in a variant: its shadow when it has one (S7). */
  effective(ruleset: string, variant: string | undefined, rel: string): string {
    const shadow = variant && !variant.startsWith('@') ? `${this.variantDir(ruleset, variant)}/files/${rel}` : undefined;
    return shadow && this.has(shadow) ? shadow : `rulesets/${ruleset}/${rel}`;
  }

  /** The ids of the documents in one of a ruleset's folders, as a variant sees them: the base's and its own, in the order of their file names. */
  ids(ruleset: string, variant: string | undefined, folder: Folder): string[] {
    const own = variant && !variant.startsWith('@') ? this.under(`${this.variantDir(ruleset, variant)}/files/${folder}`) : [];
    return [...new Set([...this.under(`rulesets/${ruleset}/${folder}`), ...own].filter((path) => path.endsWith('.yaml')).map((path) => path.slice(path.lastIndexOf('/') + 1)))].sort().map(idOf);
  }

  /** A ruleset's behavior sets in the order they are merged when a variant lists none: `default`, then the rest by name. */
  behaviorSets(ruleset: string, variant: string | undefined): string[] {
    const sets = this.ids(ruleset, variant, 'behaviors');
    return [...sets.filter((set) => set === 'default'), ...sets.filter((set) => set !== 'default')];
  }

  /** Every document a variant is made of, as paths under the ruleset's folder. */
  documents(ruleset: string, variant: string | undefined): string[] {
    return ['ruleset.yaml', ...FOLDERS.flatMap((folder) => this.ids(ruleset, variant, folder).map((id) => `${folder}/${id}.yaml`))];
  }

  variants(ruleset: string): VariantInfo[] {
    const bases = this.ids(ruleset, undefined, 'scenarios').map((scenario): VariantInfo => {
      const title = this.doc<{ scenario?: { title?: string } }>(`rulesets/${ruleset}/scenarios/${scenario}.yaml`)?.scenario?.title ?? scenario;
      return { id: baseId(scenario), title, ruleset, scenario, base: true, doc: { format: STUDIO_FORMAT, variant: { id: baseId(scenario) }, ruleset, scenario } };
    });
    const own = this.under(`studio/variants/${ruleset}`).filter((path) => path.endsWith('/variant.yaml')).flatMap((path): VariantInfo[] => {
      const { doc } = this.studioDoc<VariantDoc>('variant', path);
      const folder = path.split('/')[3];
      return doc && doc.ruleset === ruleset ? [{ id: folder, title: doc.variant.title ?? folder, ruleset, scenario: doc.scenario, base: false, doc }] : [];
    });
    return [...bases, ...own];
  }

  variant(ruleset: string, id: string): VariantInfo | undefined {
    return this.variants(ruleset).find((variant) => variant.id === id);
  }

  /** The issues of a variant's own file: YAML that does not parse, or a key the format does not have. */
  variantIssues(ruleset: string, id: string): FileIssue[] {
    return id.startsWith('@') ? [] : this.studioDoc('variant', `${this.variantDir(ruleset, id)}/variant.yaml`).issues;
  }

  // ── From a variant to a run (spec 4.2) ──────────────────────────────────

  resolve(ruleset: string, id: string): Resolved | undefined {
    const variant = this.variant(ruleset, id);
    if (!variant) return undefined;
    const issues: FileIssue[] = [...this.variantIssues(ruleset, id)];
    const variantFile = variant.base ? undefined : `${this.variantDir(ruleset, id)}/variant.yaml`;
    const read = (rel: string, what: string): { path: string; doc: unknown } => {
      const path = rel === 'kit' ? 'kit/patterns.yaml' : this.effective(ruleset, id, rel);
      if (!this.has(path)) issues.push({ file: variantFile ?? path, path: '', message: `${what} is missing: there is no ${path}` });
      const broken = this.parseIssue(path);
      if (broken) issues.push(broken);
      return { path, doc: this.doc(path) };
    };
    const doc = variant.doc;
    const kit = read('kit', 'the pattern kit');
    const rules = read('ruleset.yaml', 'the ruleset');
    // Only the modules the ruleset lists: core says of one it lists and the folder lacks that it was not given.
    const held = Object.fromEntries(this.ids(ruleset, id, 'modules').map((module) => [module, module]));
    const modules = (listedModules(rules.doc, held) as string[]).map((module) => read(`modules/${module}.yaml`, `the module "${module}"`));
    const extensions = (doc.extensions ?? []).map((extension) => read(`extensions/${extension}.yaml`, `the extension "${extension}"`));
    const loaded = new Set(extensions.map((file) => (file.doc as { extension?: { id?: string } } | undefined)?.extension?.id));
    // A document that needs an extension is used when the variant has all it needs.
    const applies = (file: { doc: unknown }) => {
      const needs = (file.doc as { extensions?: unknown } | null | undefined)?.extensions;
      return !Array.isArray(needs) || needs.every((extension) => loaded.has(extension));
    };
    const behaviors = doc.behaviors
      ? doc.behaviors.map((set) => read(`behaviors/${set}.yaml`, `the behavior set "${set}"`))
      : this.behaviorSets(ruleset, id).map((set) => read(`behaviors/${set}.yaml`, `the behavior set "${set}"`)).filter(applies);
    const content = this.ids(ruleset, id, 'content').map((file) => read(`content/${file}.yaml`, `the content "${file}"`)).filter(applies);
    const scenarioFile = read(`scenarios/${doc.scenario}.yaml`, `the scenario "${doc.scenario}"`);
    const maps: Record<string, unknown> = {};
    const mapFiles: Record<string, string> = {};
    for (const mapId of this.ids(ruleset, id, 'maps')) {
      const file = read(`maps/${mapId}.yaml`, `the map "${mapId}"`);
      const named = (file.doc as { map?: { id?: string } } | undefined)?.map?.id ?? mapId;
      maps[named] = file.doc;
      mapFiles[named] = file.path;
    }
    // The variant's map and limits are laid on the scenario before it is loaded.
    const scenario = laidOn(scenarioFile.doc, doc);
    return {
      variant,
      input: {
        kit: kit.doc, ruleset: rules.doc, modules: modules.map((file) => file.doc), extensions: extensions.map((file) => file.doc),
        behaviors: behaviors.map((file) => file.doc), content: content.map((file) => file.doc),
        scenario, maps, bind: { ...doc.bind },
      },
      sources: {
        kit: kit.path, ruleset: rules.path, modules: modules.map((file) => file.path), extensions: extensions.map((file) => file.path),
        behaviors: behaviors.map((file) => file.path), content: content.map((file) => file.path),
        scenario: scenarioFile.path, maps: mapFiles, variant: variantFile,
      },
      issues,
    };
  }

  /**
   * Whether the documents a variant's rules are compiled from have been parsed
   * from the text that now stands, so that resolving it parses none of them.
   */
  rulesRead(ruleset: string, id: string): boolean {
    const variant = this.variant(ruleset, id);
    if (!variant) return true;
    const read = (path: string) => !this.has(path) || this.parsed.get(path)?.text === this.texts.get(path) || this.given(path, this.texts.get(path)!) !== undefined;
    const at = (rel: string) => this.effective(ruleset, id, rel);
    if (!read('kit/patterns.yaml') || !read(at('ruleset.yaml'))) return false;
    const held = Object.fromEntries(this.ids(ruleset, id, 'modules').map((module) => [module, module]));
    return [
      ...(listedModules(this.doc(at('ruleset.yaml')), held) as string[]).map((module) => `modules/${module}`),
      ...(variant.doc.extensions ?? []).map((extension) => `extensions/${extension}`),
      ...(variant.doc.behaviors ?? this.ids(ruleset, id, 'behaviors')).map((set) => `behaviors/${set}`),
      ...this.ids(ruleset, id, 'content').map((file) => `content/${file}`),
    ].every((name) => read(at(`${name}.yaml`)));
  }

  // ── Errors (spec 4.3) ───────────────────────────────────────────────────

  /** An issue against a path inside one file, with the line of the YAML node it names. */
  place(file: string, segments: string[], issue: Issue): FileIssue {
    const text = this.texts.get(file);
    if (text === undefined) return { file, path: issue.path, message: issue.message };
    return { file, line: lineOf(text, segments), path: issue.path, message: issue.message };
  }

  /** Maps each of core's issue paths to a file and a line: `scenario.entities.3.fields.pos` to the scenario's file, and so on. */
  locate(resolved: Resolved, found: Issue[]): FileIssue[] {
    const { sources, variant } = resolved;
    /** The last of some files to hold a path: the one that wrote what is there. */
    const writer = (files: string[], path: string[]) => [...files].reverse().find((file) => hasNode(this.texts.get(file) ?? '', path));
    let merged: Layered | null | undefined;
    const layered = () => (merged === undefined ? merged = layeredOf(resolved) : merged);
    const ownership = () => layered()?.ownership ?? null;
    const fileOf = (said: Said) => (said.from === 'ruleset' ? sources.ruleset : sources[said.from][said.index]);
    return found.map((issue) => {
      const [head, ...rest] = issue.path.split('.');
      switch (head) {
        case 'kit': return this.place(sources.kit, rest, issue);
        case 'ruleset': {
          // Core names a menu's bad entry by the menu, or by the prompt that offers the menu. The entry it quotes says who wrote it.
          const entries = menuEntries(resolved, layered()?.doc, rest, issue.message);
          if (entries.length === 1) return this.place(fileOf(entries[0]), entries[0].path, issue);
          if (entries.length > 1) {
            // Several wrote it, and which one core means is unknown: the menu of the first, and all of them by name.
            const candidates = entries.map((entry) => {
              const { file, line } = this.place(fileOf(entry), entry.path, issue);
              return { file, ...(line === undefined ? {} : { line }) };
            });
            return { ...this.place(fileOf(entries[0]), entries[0].path.slice(0, 2), issue), candidates };
          }
          // Core names what is wrong in the rules as merged. Any of the documents may have written it.
          const said = authorOf(resolved, ownership(), rest);
          if (said) return this.place(fileOf(said), said.path, issue);
          return this.place(hasNode(this.texts.get(sources.ruleset) ?? '', rest) ? sources.ruleset : writer(sources.extensions, rest) ?? sources.ruleset, rest, issue);
        }
        case 'modules': {
          // Its structure is refused by index (`modules.0...`), and anything later by the module's id.
          const index = /^\d+$/.test(rest[0] ?? '') ? Number(rest[0]) : idsOf(resolved).indexOf(rest[0]);
          return this.place(sources.modules[index] ?? sources.ruleset, rest.slice(1), issue);
        }
        case 'content': return this.place(sources.content[Number(rest[0])] ?? sources.scenario, rest.slice(1), issue);
        // What the behavior sets share: the last set to write it is the one in use.
        case 'helpers': case 'considerations': case 'precedents': case 'actors':
          return this.place(writer(sources.behaviors, [head, ...rest]) ?? writer(sources.behaviors, [head, ...rest.slice(0, 1)]) ?? sources.behaviors[0] ?? sources.ruleset, [head, ...rest], issue);
        case 'extensions': {
          const file = sources.extensions[Number(rest[0])];
          if (file === undefined) return this.place(sources.ruleset, rest.slice(1), issue);
          // Core refuses what an extension adds by its path with its patterns expanded.
          const doc = resolved.input.extensions[Number(rest[0])];
          const path = rest.slice(1);
          const added = !hasNode(this.texts.get(file) ?? '', path) && asWritten(doc, expanded(doc, resolved.input.kit), path) === null;
          return this.place(file, added ? ['uses'] : path, issue);
        }
        case 'behaviors': {
          // Structure is refused by set (`behaviors.0...`); a score or goal by name, and the last set that wrote it is the one to show.
          if (/^\d+$/.test(rest[0] ?? '')) return this.place(sources.behaviors[Number(rest[0])] ?? sources.ruleset, rest.slice(1), issue);
          const path = ['behaviors', ...rest];
          const wrote = writer(sources.behaviors, path) ?? writer(sources.behaviors, path.slice(0, 2));
          return this.place(wrote ?? sources.behaviors[0] ?? sources.ruleset, path, issue);
        }
        case 'scenario': {
          if (rest[0] === 'map' && variant.doc.map !== undefined && sources.variant) return this.place(sources.variant, ['map'], issue);
          // An entry the scenario reaches, refused where it is placed.
          if (rest[0] === 'content') {
            const entry = ['entries', ...rest.slice(1)];
            const file = writer(sources.content, entry.slice(0, 2));
            if (file) return this.place(file, entry, issue);
          }
          // A failed kind check names the entity by id, not by its place in the list.
          if (rest[0] === 'entities' && rest[1] !== undefined && !/^\d+$/.test(rest[1])) {
            const entities = (this.doc<{ entities?: { id?: string }[] }>(sources.scenario)?.entities ?? []);
            const index = entities.findIndex((entity) => entity.id === rest.slice(1).join('.'));
            return this.place(sources.scenario, index < 0 ? ['entities'] : ['entities', String(index)], issue);
          }
          return this.place(sources.scenario, rest, issue);
        }
        case 'map': {
          const named = variant.doc.map ?? (resolved.input.scenario as { map?: string } | undefined)?.map
            ?? (resolved.input.ruleset as { space?: { map?: { standard?: string } } } | undefined)?.space?.map?.standard;
          const file = named === undefined ? undefined : sources.maps[named];
          return file ? this.place(file, rest, issue) : this.place(sources.scenario, ['map'], issue);
        }
        case 'bind':
          return sources.variant ? this.place(sources.variant, ['bind', ...rest], issue) : this.place(sources.scenario, ['seats', ...rest], issue);
        default: return { file: sources.variant ?? sources.scenario, path: issue.path, message: issue.message };
      }
    });
  }

  // ── Variants (spec 4.1, 11) ─────────────────────────────────────────────

  createVariant(ruleset: string, id: string, from: VariantInfo, title?: string): VariantInfo {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) throw new Error('a variant id is letters, digits, - and _');
    if (this.has(`${this.variantDir(ruleset, id)}/variant.yaml`)) throw new Error(`there is already a variant "${id}"`);
    if (!from.base) {
      const source = `${this.variantDir(ruleset, from.id)}/files/`;
      for (const path of this.under(source)) this.write(`${this.variantDir(ruleset, id)}/files/${path.slice(source.length)}`, this.texts.get(path)!);
    }
    const { variant: _was, format: _format, ...rest } = from.doc;
    this.writeVariant(ruleset, id, { format: STUDIO_FORMAT, variant: { id, ...(title ? { title } : {}) }, ...rest });
    return this.variant(ruleset, id)!;
  }

  /** Rewrites a variant's file, keeping its comments. */
  writeVariant(ruleset: string, id: string, doc: VariantDoc): void {
    const path = `${this.variantDir(ruleset, id)}/variant.yaml`;
    this.write(path, rewrite(this.texts.get(path), doc as unknown as Record<string, unknown>));
  }

  renameVariant(ruleset: string, id: string, to: string): void {
    const from = this.variant(ruleset, id);
    if (!from || from.base) throw new Error('only a saved variant can be renamed');
    this.createVariant(ruleset, to, from, from.doc.variant.title);
    this.deleteVariant(ruleset, id);
  }

  deleteVariant(ruleset: string, id: string): void {
    if (id.startsWith('@')) throw new Error('a base variant cannot be deleted');
    this.remove(this.variantDir(ruleset, id));
  }

  /** The shadowed files of a variant, as paths under the ruleset's folder. */
  shadows(ruleset: string, id: string): string[] {
    const prefix = `${this.variantDir(ruleset, id)}/files/`;
    return id.startsWith('@') ? [] : this.under(prefix).map((path) => path.slice(prefix.length));
  }

  /** Writes a document of the variant: a shadow of the base file at the same path, or a file the base does not have. */
  writeShadow(ruleset: string, id: string, rel: string, text: string): void {
    if (id.startsWith('@')) throw new Error('a base variant is read-only: make a variant first');
    this.write(`${this.variantDir(ruleset, id)}/files/${rel}`, text);
  }
}

// ── Scenarios ─────────────────────────────────────────────────────────────

const laid = new WeakMap<object, Map<string, unknown>>();

/** A scenario with a variant's map and limits on it: one settled object for as long as both stand, so that it is hashed once. */
function laidOn(scenario: unknown, { map, limits }: VariantDoc): unknown {
  if (!scenario || typeof scenario !== 'object' || (map === undefined && !limits)) return scenario;
  let held = laid.get(scenario);
  if (!held) laid.set(scenario, held = new Map());
  const key = JSON.stringify([map, limits]);
  if (!held.has(key)) {
    const { space, ...rest } = scenario as Record<string, unknown>;
    held.set(key, settled({
      ...(map === undefined ? { ...rest, ...(space === undefined ? {} : { space }) } : { ...rest, map }),
      ...(limits ? { limits: { ...(rest.limits as object | undefined), ...limits } } : {}),
    }));
  }
  return held.get(key);
}

// ── Modules ───────────────────────────────────────────────────────────────

const idsOf = (resolved: Resolved): (string | undefined)[] =>
  resolved.input.modules.map((doc) => (doc as { module?: { id?: string } } | null | undefined)?.module?.id);

type Layered = NonNullable<ReturnType<typeof mergeLayers>>;

/**
 * The rules as merged, and who wrote what in them; null when they do not
 * merge. Core records who wrote what only for a ruleset with modules, so one
 * without is merged with a module that says nothing.
 */
function layeredOf({ input }: Resolved): Layered | null {
  let { ruleset: base, modules } = input;
  if (modules.length === 0 && base && typeof base === 'object') {
    const { format, ruleset } = base as { format?: unknown; ruleset?: { id?: unknown; version?: unknown } };
    // A module names its ruleset by these two alone.
    modules = [{ format, module: { id: 'none' }, ruleset: { id: ruleset?.id, version: ruleset?.version } }];
    base = { ...base, modules: ['none'] };
  }
  return mergeLayers({ kit: input.kit, base, modules, extensions: input.extensions } as LayerInput, []) ?? null;
}

/** A document that wrote some of the rules, and a path in it. The ruleset document is alone of its kind, at `index` 0. */
interface Said {
  from: 'ruleset' | 'modules' | 'extensions';
  index: number;
  path: string[];
}

/**
 * The key of a map that a path names from `from`, and where the path goes on. A
 * key may itself hold dots (`turn.start`), so the longest that matches wins.
 */
function keyAt(has: (key: string) => boolean, path: string[], from: number): { key: string; next: number } | undefined {
  for (let next = path.length; next > from; next--) {
    const key = path.slice(from, next).join('.');
    if (has(key)) return { key, next };
  }
  return undefined;
}

const isMapping = (node: unknown): node is Record<string, unknown> => node !== null && typeof node === 'object' && !Array.isArray(node);

/** What a document holds at a path. */
function at(doc: unknown, path: string[]): unknown {
  let node = doc;
  for (let i = 0; i < path.length;) {
    if (Array.isArray(node)) node = node[Number(path[i++])];
    else if (isMapping(node)) {
      const map = node;
      const found = keyAt((key) => Object.hasOwn(map, key), path, i);
      if (!found) return undefined;
      node = map[found.key];
      i = found.next;
    } else return undefined;
  }
  return node;
}

/**
 * A path in a document with its patterns expanded, as a path in the document as
 * written; null when a pattern added what it names. A document's own items
 * follow those its patterns add.
 */
function asWritten(written: unknown, expanded: unknown, path: string[]): string[] | null {
  const own = [...path];
  for (let i = 0; i < path.length;) {
    if (Array.isArray(expanded)) {
      const index = Number(path[i]);
      if (expanded[index] === undefined) break;
      if (!Array.isArray(written)) return null;
      const before = index - Math.max(0, expanded.length - written.length);
      if (before < 0) return null;
      own[i++] = String(before);
      written = written[before];
      expanded = expanded[index];
    } else if (isMapping(expanded) && isMapping(written)) {
      const full = expanded;
      const found = keyAt((key) => Object.hasOwn(full, key), path, i);
      if (!found) {
        // Core leaves `prompt` out of the path to what is done when nothing is on offer.
        if (path[i] !== 'ifNone' || !isMapping(full.prompt)) break;
        [written, expanded] = [written.prompt, full.prompt];
        continue;
      }
      if (!Object.hasOwn(written, found.key)) return null;
      [written, expanded] = [written[found.key], full[found.key]];
      i = found.next;
    } else break;
  }
  return own;
}

/** A document with what its patterns add, which leaves no `uses` in it. */
function expanded(doc: unknown, kit: unknown): unknown {
  if (!isMapping(doc) || !doc.uses) return doc;
  return expandPatterns(doc as Parameters<typeof expandPatterns>[0], kit as Parameters<typeof expandPatterns>[1], '', []);
}

/**
 * Where the entry of a menu that core calls an unknown intent is written: in
 * each document whose list for that menu holds it, the place in the list, or
 * the `uses` whose pattern added it. Core names the menu (`menus.turn`), or the
 * prompt that offers it, and quotes the entry. Empty when it quotes none, when
 * the prompt offers the name itself, or when no document's menu holds it.
 */
function menuEntries(resolved: Resolved, merged: unknown, path: string[], message: string): Said[] {
  const intent = /^unknown intent "(.*)"$/.exec(message)?.[1];
  if (intent === undefined) return [];
  let menus: string[];
  if (path[0] === 'menus' && path.length > 1) menus = [path.slice(1).join('.')];
  else if (path.at(-1) === 'offer') {
    const offered = at(merged, path);
    const all = isMapping(merged) && isMapping(merged.menus) ? merged.menus : {};
    if (!Array.isArray(offered) || offered.includes(intent)) return [];
    menus = offered.filter((name): name is string => typeof name === 'string' && Object.hasOwn(all, name));
  } else return [];
  const { kit, ruleset, modules, extensions } = resolved.input;
  const documents: { from: Said['from']; index: number; doc: unknown }[] = [
    { from: 'ruleset', index: 0, doc: ruleset },
    ...modules.map((doc, index) => ({ from: 'modules' as const, index, doc })),
    ...extensions.map((doc, index) => ({ from: 'extensions' as const, index, doc })),
  ];
  return documents.flatMap(({ from, index, doc }) => menus.flatMap((menu): Said[] => {
    const listed = (held: unknown) => (isMapping(held) && isMapping(held.menus) && Array.isArray(held.menus[menu]) ? held.menus[menu] as unknown[] : []);
    const own = listed(doc).flatMap((entry, place) => (entry === intent ? [{ from, index, path: ['menus', menu, String(place)] }] : []));
    // What the document doesn't write and holds once its patterns are expanded, a pattern added.
    return own.length > 0 || !listed(expanded(doc, kit)).includes(intent) ? own : [{ from, index, path: ['uses'] }];
  }));
}

/**
 * The document that wrote what is at a path of the merged rules, and the path
 * in it. Core joins the lists that several documents add to, and puts what a
 * document's patterns add before its own, so an item's place in such a list is
 * counted from the end of what its author wrote. Core names neither the ruleset
 * document nor an extension as an author, so theirs are told apart by what each
 * holds once its patterns are expanded: the extensions, the last first, and
 * then the ruleset. What a pattern added has no line of its own: the `uses`
 * that brought it in is the nearest there is.
 */
function authorOf(resolved: Resolved, ownership: Ownership | null, path: string[]): Said | null {
  if (!ownership) return null;
  const { kit, ruleset, modules, extensions } = resolved.input;
  const author = authorAt(ownership, path.join('.'));
  const module = author === '' ? -1 : idsOf(resolved).indexOf(author);
  // Core names an entry of a menu by its list alone. Which document wrote it
  // is then unknown, and the ruleset's list is the one to show.
  if (idsOf(resolved).length === 0 && Array.isArray(at(ruleset, path))) return null;
  // The nearest thing above the path that has an author of its own.
  let depth = path.length;
  while (depth > 0 && !ownership.authors.has(path.slice(0, depth).join('.'))) depth -= 1;
  const own: Said = { from: 'ruleset', index: 0, path };
  const added = extensions.map((_doc, index): Said => ({ from: 'extensions', index, path })).reverse();
  const writers: Said[] = module >= 0 ? [{ from: 'modules', index: module, path }] : [...added, own];
  const documentOf = ({ from, index }: Said) => (from === 'ruleset' ? ruleset : from === 'modules' ? modules[index] : extensions[index]);
  const later = extensions.map((doc) => expanded(doc, kit));
  for (const writer of writers) {
    const doc = documentOf(writer);
    // The ruleset's own `uses` can be named; an extension's are named as its own.
    const merged = writer.from === 'extensions' ? later[writer.index] : expanded(doc, kit);
    const full = writer.from === 'ruleset' && isMapping(doc) && doc.uses ? { ...(merged as object), uses: doc.uses } : merged;
    const there = [...path];
    for (let i = 1; i < depth; i++) {
      const list = path.slice(0, i).join('.');
      const said = ownership.authors.get(`${list}.${path[i]}`);
      if (!/^\d+$/.test(path[i]) || said === undefined) continue;
      let after = 0;
      for (let next = Number(path[i]) + 1; ownership.authors.has(`${list}.${next}`); next++) if (ownership.authors.get(`${list}.${next}`) === said) after += 1;
      // Of those after it, some are a later extension's.
      const sizes = (docs: unknown[]) => docs.reduce<number>((sum, other) => sum + ((at(other, path.slice(0, i)) as unknown[] | undefined)?.length ?? 0), 0);
      if (writer.from !== 'modules') after -= sizes(writer.from === 'ruleset' ? later : later.slice(writer.index + 1));
      const items = at(full, path.slice(0, i));
      there[i] = String((Array.isArray(items) ? items.length : 0) - 1 - after);
    }
    // What has no author at all, as an entry of `open`, is held only by a document that holds the whole path.
    if (at(full, there.slice(0, depth || there.length)) === undefined) continue;
    const found = asWritten(doc, full, there);
    return { ...writer, path: found ?? ['uses'] };
  }
  return module >= 0 ? { from: 'modules', index: module, path: ['uses'] } : null;
}

// ── YAML nodes ────────────────────────────────────────────────────────────

/** The deepest node a dotted path reaches. */
function walk(doc: Document, segments: string[]): { node: Node | null; reached: number } {
  let node = doc.contents as Node | null;
  let last = node;
  let i = 0;
  while (i < segments.length && node) {
    if (isMap(node)) {
      const pairs = node.items;
      const pairOf = (key: string) => pairs.find((item) => isScalar(item.key) && String(item.key.value) === key);
      const found = keyAt((key) => pairOf(key) !== undefined, segments, i);
      if (!found) {
        // Core leaves `prompt` out of the path to what is done when nothing is on offer.
        const prompt = segments[i] === 'ifNone' ? pairOf('prompt') : undefined;
        if (!prompt) break;
        node = prompt.value as Node | null;
        continue;
      }
      const pair = pairOf(found.key)!;
      last = pair.key as Node;
      node = pair.value as Node | null;
      i = found.next;
    } else if (isSeq(node) && /^\d+$/.test(segments[i]) && node.items[Number(segments[i])]) {
      node = node.items[Number(segments[i])] as Node;
      last = node;
      i += 1;
    } else break;
  }
  return { node: last, reached: i };
}

/** The 1-based line of the node a dotted path names, or of the deepest part of it the text has. */
export function lineOf(text: string, segments: string[]): number | undefined {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter });
  const { node } = walk(doc, segments);
  return node?.range ? counter.linePos(node.range[0]).line : undefined;
}

export function hasNode(text: string, segments: string[]): boolean {
  if (!text) return false;
  return walk(parseDocument(text), segments).reached === segments.length;
}

/** A document's text with its top-level keys set to `values`; keys absent from `values` are dropped. Comments are kept. */
export function rewrite(text: string | undefined, values: Record<string, unknown>): string {
  const clean = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
  if (text === undefined) return stringify(clean, { lineWidth: 110 });
  const doc = parseDocument(text);
  if (!isMap(doc.contents)) return stringify(clean, { lineWidth: 110 });
  const map = doc.contents as unknown as { items: { key: unknown }[] };
  for (const item of [...map.items]) {
    const key = isScalar(item.key) ? String(item.key.value) : '';
    if (!(key in values) || values[key] === undefined) doc.delete(key);
  }
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && JSON.stringify(doc.get(key, false) && (doc.toJS() as Record<string, unknown>)[key]) !== JSON.stringify(value)) doc.set(key, value);
  }
  return doc.toString({ lineWidth: 110, flowCollectionPadding: true });
}

/** A line-by-line difference of two texts: the lines of each, marked kept, removed or added. */
export function diffLines(before: string, after: string): { op: ' ' | '-' | '+'; line: string }[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const longest = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) longest[i][j] = a[i] === b[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
  }
  const out: { op: ' ' | '-' | '+'; line: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) out.push({ op: ' ', line: a[i++] }), j++;
    else if (j < b.length && (i >= a.length || longest[i][j + 1] >= longest[i + 1][j])) out.push({ op: '+', line: b[j++] });
    else out.push({ op: '-', line: a[i++] });
  }
  return out;
}

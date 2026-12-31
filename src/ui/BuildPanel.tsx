// Build (spec 11). Everything it changes is written to the variant in hand;
// editing on a base variant first asks for a new variant's name. Painting the
// ground in play is not Build: that is a referee change in a fork.

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { parse as parseYaml } from '../yaml.ts';
import { contentEntries, fieldsOf, findEntries, freeId, listed, mustGive, refusalsOf, sameValue, type Entry, type Listed } from '../build/content.ts';
import { addEntity, addFrom, addLink, deleteEntity, entityIndex, linksOf, removeField, removeLink, setField } from '../build/entities.ts';
import {
  blankMap, checkModel, cloneModel, fill, paintRect, readMap, requiredPlace, resize, setCell, valueAt, writeMap, type Edge, type MapModel,
} from '../build/mapedit.ts';
import { isAbove } from '../board/level.ts';
import { movedTo, refusedCell } from '../build/footing.ts';
import { CompileError, FORMAT_VERSION, isVertical, loadContent, showCell, showType, type Cell, type FieldSpec, type SpaceMap, type MapDoc, type Registry, type ScenarioDoc, type State, type Value } from '../core.ts';
import { loadInput } from '../engine/input.ts';
import type { TokenItem } from '../forms/token.ts';
import { bindPresentation, type Presentation } from '../present/presentation.ts';
import type { PresentationDoc } from '../present/types.ts';
import { diffLines, type VariantDoc } from '../project/project.ts';
import { flow } from '../project/yamledit.ts';
import { Editor } from './Editor.tsx';
import { show } from './Inline.tsx';
import { studio, useStudio } from './studio.ts';

const TABS = ['Variant', 'Map', 'Entities', 'Files'] as const;
type Tab = (typeof TABS)[number];

// ── Variants and run settings ───────────────────────────────────────────────

function Ordered({ label, all, chosen, onChange }: { label: string; all: string[]; chosen: string[]; onChange(next: string[]): void }) {
  const move = (id: string, by: number) => {
    const at = chosen.indexOf(id);
    const next = [...chosen];
    next.splice(at, 1);
    next.splice(Math.max(0, at + by), 0, id);
    onChange(next);
  };
  return (
    <label><span>{label}</span>
      <span>
        {[...chosen, ...all.filter((id) => !chosen.includes(id))].map((id) => (
          <span key={id} style={{ marginRight: 8, whiteSpace: 'nowrap' }}>
            <input type="checkbox" aria-label={`${label} ${id}`} checked={chosen.includes(id)} onChange={() => onChange(chosen.includes(id) ? chosen.filter((held) => held !== id) : [...chosen, id])} /> {id}
            {chosen.includes(id) && chosen.length > 1 && <> <button onClick={() => move(id, -1)} title="Earlier">↑</button><button onClick={() => move(id, 1)} title="Later">↓</button></>}
          </span>
        ))}
        {all.length === 0 && <span className="hint">none</span>}
      </span>
    </label>
  );
}

function VariantTab() {
  const project = useStudio((state) => state.project)!;
  const ruleset = useStudio((state) => state.ruleset);
  const variant = useStudio((state) => state.variant);
  const resolved = useStudio((state) => state.resolved);
  const compiled = useStudio((state) => state.compiled);
  useStudio((state) => state.revision);
  const [diff, setDiff] = useState<string | null>(null);
  if (!resolved) return null;
  const info = resolved.variant;
  const doc = info.doc;
  const change = (patch: Partial<VariantDoc>) => studio.updateVariant((held) => {
    const next = { ...held, ...patch } as Record<string, unknown>;
    for (const [key, value] of Object.entries(next)) if (value === undefined || (Array.isArray(value) && value.length === 0 && key === 'extensions') || (key === 'bind' && Object.keys(value as object).length === 0)) delete next[key];
    return next as unknown as VariantDoc;
  });
  const ask = (text: string, initial: string) => window.prompt(text, initial)?.trim().replace(/[^A-Za-z0-9_-]+/g, '-');
  const seats = Object.entries((project.doc<ScenarioDoc>(resolved.sources.scenario)?.seats) ?? {});
  const behaviors = compiled ? [...compiled.behaviors.byName.keys()] : [];
  const shadows = project.shadows(ruleset, variant);
  const variantPath = `${project.variantDir(ruleset, variant)}/variant.yaml`;
  return (
    <div>
      <div className="row">
        <b>{info.title}</b><span className="hint">{info.base ? 'a scenario as written: read-only' : `studio/variants/${ruleset}/${variant}`}</span>
      </div>
      <div className="row">
        <button onClick={() => { const id = ask('A new variant of this one. Its id:', `${info.scenario}-variant`); if (id) try { project.createVariant(ruleset, id, info); void studio.select(ruleset, id); } catch (error) { studio.set({ error: (error as Error).message }); } }}>{info.base ? 'New variant' : 'Duplicate'}</button>
        {!info.base && <button onClick={() => { const id = ask('Rename this variant to:', variant); if (id && id !== variant) try { project.renameVariant(ruleset, variant, id); void studio.select(ruleset, id); } catch (error) { studio.set({ error: (error as Error).message }); } }}>Rename</button>}
        {!info.base && <button onClick={() => { if (window.confirm(`Delete the variant "${variant}" and its files?`)) { project.deleteVariant(ruleset, variant); void studio.select(ruleset); } }}>Delete</button>}
        {!info.base && <><button disabled={!studio.canUndo(variantPath)} onClick={() => studio.undo(variantPath)}>Undo</button><button disabled={!studio.canRedo(variantPath)} onClick={() => studio.undo(variantPath, true)}>Redo</button></>}
      </div>
      <h4>Run settings</h4>
      <div className="form">
        {!info.base && <label><span>Title</span><input aria-label="Title" defaultValue={doc.variant.title ?? ''} key={variant} onBlur={(event) => event.target.value !== (doc.variant.title ?? '') && change({ variant: { ...doc.variant, title: event.target.value || undefined } })} /></label>}
        <label><span>Scenario</span>
          <select aria-label="Scenario" value={doc.scenario} onChange={(event) => change({ scenario: event.target.value, bind: undefined })}>
            {project.ids(ruleset, variant, 'scenarios').map((id) => <option key={id}>{id}</option>)}
          </select>
        </label>
        <label><span>Map</span>
          <select aria-label="Map" value={doc.map ?? ''} onChange={(event) => change({ map: event.target.value || undefined })}>
            <option value="">the scenario’s own</option>
            {project.ids(ruleset, variant, 'maps').map((id) => <option key={id}>{id}</option>)}
          </select>
        </label>
        <Ordered label="Extensions" all={project.ids(ruleset, variant, 'extensions')} chosen={doc.extensions ?? []} onChange={(extensions) => change({ extensions })} />
        <Ordered label="Behavior sets" all={project.ids(ruleset, variant, 'behaviors')} chosen={doc.behaviors ?? resolved.sources.behaviors.map((path) => path.slice(path.lastIndexOf('/') + 1, -'.yaml'.length))} onChange={(sets) => sets.length > 0 && change({ behaviors: sets })} />
        {seats.filter(([, seat]) => !seat.referee).map(([seat, spec]) => (
          <label key={seat}><span>Seat {seat}</span>
            <select aria-label={`Seat ${seat}`} value={doc.bind?.[seat] ?? ''} onChange={(event) => {
              const bind = { ...doc.bind };
              if (event.target.value) bind[seat] = event.target.value;
              else delete bind[seat];
              change({ bind });
            }}>
              <option value="">{spec.behavior ? `the scenario’s: ${spec.behavior}` : 'the scenario’s: random'}</option>
              <option value="random">random</option>
              {behaviors.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
        ))}
        <label><span>Decision limit</span><input aria-label="Decision limit" type="number" min={1} placeholder="the scenario’s" defaultValue={doc.limits?.maxDecisions ?? ''} key={`${variant}-limit`}
          onBlur={(event) => change({ limits: event.target.value ? { maxDecisions: Number(event.target.value) } : undefined })} /></label>
        <label><span>Seeds</span><span>
          <input aria-label="Seeds from" type="number" defaultValue={doc.seeds?.from ?? 1} key={`${variant}-from`} style={{ width: 70 }} onBlur={(event) => change({ seeds: { from: Number(event.target.value), to: doc.seeds?.to ?? 40 } })} /> to{' '}
          <input aria-label="Seeds to" type="number" defaultValue={doc.seeds?.to ?? 40} key={`${variant}-to`} style={{ width: 70 }} onBlur={(event) => change({ seeds: { from: doc.seeds?.from ?? 1, to: Number(event.target.value) } })} />
        </span></label>
      </div>
      {!info.base && (
        <>
          <h4>Shadowed files</h4>
          {shadows.length === 0 && <p className="hint">None. A behavior change is an overlay set, and a map swap is the `map` line; a whole-file shadow is for what those cannot say.</p>}
          {shadows.map((rel) => (
            <div key={rel}><button onClick={() => setDiff(diff === rel ? null : rel)}>{diff === rel ? '▾' : '▸'} {rel}</button> <span className="hint">{project.has(`rulesets/${ruleset}/${rel}`) ? 'shadows the base file' : 'added: the base has no such file'}</span>
              {diff === rel && (
                <div className="diff" data-testid="diff">
                  {diffLines(project.text(`rulesets/${ruleset}/${rel}`) ?? '', project.text(`${project.variantDir(ruleset, variant)}/files/${rel}`) ?? '').filter((line, index, all) => line.op !== ' ' || all.slice(Math.max(0, index - 2), index + 3).some((near) => near.op !== ' '))
                    .map((line, index) => <div key={index} className={line.op === '+' ? 'add' : line.op === '-' ? 'del' : ''}>{line.op} {line.line}</div>)}
                </div>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

// ── The map editor ──────────────────────────────────────────────────────────

type Tool = 'brush' | 'rectangle' | 'fill' | 'eyedropper' | 'point' | 'area' | 'move';

function MapTab() {
  const project = useStudio((state) => state.project)!;
  const ruleset = useStudio((state) => state.ruleset);
  const variant = useStudio((state) => state.variant);
  const resolved = useStudio((state) => state.resolved);
  const compiled = useStudio((state) => state.compiled);
  const revision = useStudio((state) => state.revision);
  const registry = compiled?.registry;
  const scenarioDoc = resolved ? (resolved.input.scenario as ScenarioDoc) : undefined;
  const mapId = resolved?.variant.doc.map ?? scenarioDoc?.map ?? (scenarioDoc?.space ? undefined : registry?.space.map?.standard);
  const rel = mapId === undefined ? undefined : `maps/${mapId}.yaml`;
  const file = rel === undefined ? undefined : studio.document(rel);
  const [tool, setTool] = useState<Tool>('brush');
  const layers = registry ? [...registry.cellLayers.values()] : [];
  const [layerName, setLayer] = useState('');
  const layer = layers.find((held) => held.name === layerName) ?? layers[0];
  const [value, setValue] = useState<Value>(null);
  const [place, setPlace] = useState('');
  const model = useRef<MapModel | null>(null);
  const [, redraw] = useState(0);
  const only = registry?.space.map?.only === true;
  const gridded = registry?.space.grid === 'square';
  // A map with levels is shown, and edited as text: nothing here reads its picture or writes it.
  const vertical = registry !== undefined && isVertical(registry);

  // The model follows the file: a save, an undo, another variant.
  useEffect(() => {
    const doc = file?.text === undefined || vertical ? undefined : studio.parsed<MapDoc>(file.path);
    model.current = doc && registry ? readMap(doc, registry) : null;
    preview();
    redraw((count) => count + 1);
    return () => studio.set({ preview: null, marks: [] });
  }, [file?.path, file?.text, registry, revision]);

  const values: Value[] = !layer || !registry ? [] : layer.type.k === 'enum' ? registry.enums.get(layer.type.name)! : layer.type.k === 'bool' ? [false, true] : [];
  useEffect(() => { if (layer) setValue(values.find((held) => held !== layer.default) ?? (layer.default as Value)); }, [layer?.name, registry?.id]);

  const checked = model.current && registry ? checkModel(model.current, registry) : null;
  function preview() {
    if (!model.current || !registry) return studio.set({ preview: null, marks: [] });
    const made = checkModel(model.current, registry);
    studio.set({ preview: made.map, marks: made.marks });
  }
  /** Every edit is checked and saved either way, so work in progress is not lost. */
  const save = () => {
    if (!model.current || !registry || rel === undefined) return;
    studio.writeDocument(rel, writeMap(file?.text, model.current, registry));
  };

  useEffect(() => {
    if (only || vertical || !registry) return undefined;
    let start: { x: number; y: number } | null = null;
    let before: MapModel | null = null;
    let moving: string | null = null;
    studio.tool = (event) => {
      const held = model.current;
      if (!held) return false;
      const at = gridded ? event.cell : { x: Math.round(event.point.x * 4) / 4, y: Math.round(event.point.y * 4) / 4 };
      if (!at) return event.type !== 'down';
      if (tool === 'point' || tool === 'area' || tool === 'move') {
        const name = place.trim();
        if (event.type === 'down') {
          start = at;
          moving = tool === 'move' ? Object.keys(held.places).find((id) => {
            const [x, y] = held.places[id].at;
            const [w, h] = held.places[id].size ?? (gridded ? [1, 1] : [0.5, 0.5]);
            return at.x >= x - (gridded ? 0 : 0.25) && at.y >= y - (gridded ? 0 : 0.25) && at.x < x + w && at.y < y + h;
          }) ?? null : null;
          return true;
        }
        if (!start) return true;
        if (tool === 'move' && moving) held.places[moving] = { ...held.places[moving], at: [at.x, at.y] };
        else if (tool === 'point' && name && event.type === 'up') held.places[name] = { at: [at.x, at.y] };
        else if (tool === 'area' && name) {
          const [x0, y0, x1, y1] = [Math.min(start.x, at.x), Math.min(start.y, at.y), Math.max(start.x, at.x), Math.max(start.y, at.y)];
          held.places[name] = { at: [x0, y0], size: [x1 - x0 + (gridded ? 1 : 0), y1 - y0 + (gridded ? 1 : 0)] };
        }
        preview();
        if (event.type === 'up') { start = null; save(); }
        return true;
      }
      if (!layer || !gridded) return false;
      if (tool === 'eyedropper') {
        if (event.type === 'down') setValue(valueAt(held, registry, at.x, at.y, layer.name));
        return true;
      }
      if (event.type === 'down') { start = at; before = cloneModel(held); }
      if (!start) return true;
      if (tool === 'brush') setCell(held, registry, at.x, at.y, layer.name, value);
      else if (tool === 'fill' && event.type === 'down') fill(held, registry, at.x, at.y, layer.name, value);
      else if (tool === 'rectangle' && before) {
        held.cells = cloneModel(before).cells;
        paintRect(held, registry, start, at, layer.name, value);
      }
      preview();
      if (event.type === 'up') { start = null; before = null; save(); }
      return true;
    };
    return () => { studio.tool = null; };
  }, [tool, layer?.name, value, place, registry, only, vertical, gridded, rel, file?.text]);

  if (!registry || !resolved) return null;
  if (!registry.hasSpace) return <p className="hint">This ruleset declares no space, so it has no map.</p>;
  if (vertical) {
    const map = compiled!.scenario.map;
    return (
      <div>
        {map && <div className="row"><b>{map.id ?? 'The scenario’s own map'}</b><span className="hint">{file ? `${file.path} · ` : ''}{map.width} by {map.height}, {map.levels} {map.levels === 1 ? 'level' : 'levels'}</span></div>}
        <div className="readonly" data-testid="map-readonly">Read-only: the map editor paints a single picture, and a map with levels has one for each level. It is edited as text, in the Files tab.</div>
        <div className="row"><button onClick={() => window.dispatchEvent(new CustomEvent('studio:goto', { detail: { file: file?.path ?? studio.document(`scenarios/${resolved.variant.scenario}.yaml`).path } }))}>Edit {file ? 'the map' : 'the scenario'} as text</button></div>
        {map && Object.keys(map.places).length > 0 && <><h4>Places</h4><ul className="plain places">{Object.entries(map.places).map(([name, spot]) => <li key={name}><b>{name}</b> <span className="hint">at ({spot.x}, {spot.y}, {spot.z})</span></li>)}</ul></>}
      </div>
    );
  }
  const newMap = (from?: MapModel) => {
    const id = window.prompt('A new map document. Its id:', `${resolved.variant.scenario}-map`)?.trim().replace(/[^a-z0-9-]+/g, '-');
    if (!id) return;
    const made = from ? { ...cloneModel(from), id, title: undefined } : blankMap(registry, id);
    if (studio.writeDocument(`maps/${id}.yaml`, writeMap(undefined, made, registry))) studio.updateVariant((doc) => ({ ...doc, map: id }));
  };
  const inline = scenarioDoc?.space;
  if (rel === undefined || !model.current) {
    return (
      <div>
        <p className="hint">{inline ? 'This scenario writes its map inline. The editor works on a map document: make one from it, and the variant plays on that instead.' : 'This scenario names no map.'}</p>
        {!only && <button onClick={() => newMap(inline && compiled?.scenario.map ? readMap({ format: FORMAT_VERSION, map: { id: 'inline' }, ruleset: { id: registry.id, version: registry.version }, width: inline.width, height: inline.height, cells: inline.cells, places: inline.places } as MapDoc, registry) : undefined)}>{inline ? 'Make a map document from it' : 'New map'}</button>}
      </div>
    );
  }
  const held = model.current;
  const grow = (edge: Edge, by: number) => {
    const refusal = resize(held, registry, edge, by);
    if (refusal) return studio.set({ error: refusal });
    preview();
    save();
  };
  const saved = studio.shadowPath(rel);
  return (
    <div>
      <div className="row"><b>{held.title ?? held.id}</b><span className="hint">{file!.path} · {held.width} by {held.height}</span></div>
      {only && <div className="readonly" data-testid="map-readonly">Read-only: {registry.id} is played on its standard map, “{registry.space.map!.standard}”, and no other, so there is nothing here to edit.</div>}
      {!only && (
        <>
          <div className="row">
            <button disabled={!studio.canUndo(saved)} onClick={() => studio.undo(saved)}>Undo</button>
            <button disabled={!studio.canRedo(saved)} onClick={() => studio.undo(saved, true)}>Redo</button>
            <button onClick={() => newMap()}>New map</button><button onClick={() => newMap(held)}>Copy as a new map</button>
          </div>
          {gridded ? (
            <>
              <h4>Paint</h4>
              <div className="row palette">
                {(['brush', 'rectangle', 'fill', 'eyedropper'] as Tool[]).map((id) => <button key={id} className={tool === id ? 'on' : ''} onClick={() => setTool(id)}>{id}</button>)}
              </div>
              {layers.length === 0 ? <p className="hint">This ruleset declares no cell layers: its cells hold nothing to paint.</p> : (
                <div className="row palette">
                  <select aria-label="Layer" value={layer?.name} onChange={(event) => setLayer(event.target.value)}>{layers.map((spec) => <option key={spec.name} value={spec.name}>{spec.name}</option>)}</select>
                  {values.length > 0
                    ? values.map((option) => <button key={String(option)} className={value === option ? 'on' : ''} onClick={() => setValue(option)}>{String(option)}{option === layer?.default ? ' (default)' : ''}</button>)
                    : layer?.type.k === 'string' ? <input aria-label="Value" value={String(value ?? '')} onChange={(event) => setValue(event.target.value)} />
                      : <input aria-label="Value" type="number" value={Number(value ?? 0)} onChange={(event) => setValue(Number(event.target.value))} />}
                </div>
              )}
            </>
          ) : <p className="hint">A plane without a grid has places and a size, and no paint tools.</p>}
          <h4>Size</h4>
          <div className="row">
            {(['left', 'right', 'top', 'bottom'] as Edge[]).map((edge) => <span key={edge}>{edge} <button aria-label={`Grow ${edge}`} onClick={() => grow(edge, 1)}>+</button><button aria-label={`Shrink ${edge}`} onClick={() => grow(edge, -1)}>−</button></span>)}
          </div>
          <h4>Places</h4>
          <div className="row palette">
            <input aria-label="Place name" placeholder="name" value={place} onChange={(event) => setPlace(event.target.value.replace(/[^A-Za-z0-9_]/g, ''))} size={10} />
            {(['point', 'area', 'move'] as Tool[]).map((id) => <button key={id} className={tool === id ? 'on' : ''} onClick={() => setTool(id)} title={id === 'point' ? 'Click to put the named place at a point' : id === 'area' ? 'Drag out the named place as an area' : 'Drag a place to move it'}>{id === 'point' ? 'add a point' : id === 'area' ? 'drag out an area' : 'move'}</button>)}
          </div>
          <ul className="plain places">
            {Object.entries(held.places).map(([name, spot]) => (
              <li key={name}><b>{name}</b> <span className="hint">at ({spot.at.join(', ')}){spot.size ? `, ${spot.size.join(' by ')}` : ''}</span>
                {requiredPlace(registry, name) ? <span className="hint">required by the ruleset</span> : <button onClick={() => { delete held.places[name]; preview(); save(); }}>Delete</button>}
                <button onClick={() => { const to = window.prompt('Rename the place to:', name)?.replace(/[^A-Za-z0-9_]/g, ''); if (to && to !== name && !requiredPlace(registry, name)) { held.places[to] = held.places[name]; delete held.places[name]; preview(); save(); } }} disabled={requiredPlace(registry, name)}>Rename</button>
              </li>
            ))}
            {(registry.space.places ?? []).filter((name) => !(name in held.places)).map((name) => <li key={name} className="stale">{name}: missing, and the ruleset needs every map to have it</li>)}
          </ul>
        </>
      )}
      {checked && checked.issues.length > 0 && (
        <div data-testid="map-issues">
          <h4>What core refuses</h4>
          <ul className="plain">{checked.issues.map((issue, index) => <li key={index} className="stale">{issue.path.replace(/^cell\.(\d+),(\d+)/, '($1, $2)')}: {issue.message}</li>)}</ul>
          <p className="hint">The map is saved either way, so work in progress is not lost; a variant whose map fails cannot be run.</p>
        </div>
      )}
    </div>
  );
}

// ── Content and fields ──────────────────────────────────────────────────────

const shownAs = (value: unknown): string => (value === undefined ? '' : typeof value === 'string' ? value : flow(value));

/** One field's value in a control of its type. `onSet` gets `undefined` for a control left empty. */
function FieldValue({ field, label, value, registry, seats, onSet }: { field: FieldSpec; label: string; value: unknown; registry: Registry; seats: string[]; onSet(value: unknown): void }) {
  const type = field.type;
  const cell = type.k === 'cell' && typeof value !== 'string';
  const parts = isVertical(registry) ? ['x', 'y', 'level'] : ['x', 'y'];
  const held = () => {
    const at = value as unknown[] | { x: number; y: number; z?: number } | undefined;
    return at === undefined ? parts.map(() => '') : (Array.isArray(at) ? at : [at.x, at.y, at.z]).slice(0, parts.length).map(String);
  };
  const [typed, setTyped] = useState(() => (cell ? held() : [shownAs(value)]));
  const options = type.k === 'enum' ? registry.enums.get(type.name)!.map(String) : type.k === 'seat' ? seats : type.k === 'bool' ? ['true', 'false'] : null;
  if (options) {
    return (
      <select aria-label={label} value={shownAs(value)} onChange={(event) => onSet(event.target.value === '' ? undefined : type.k === 'bool' ? event.target.value === 'true' : event.target.value)}>
        <option value="">…</option>{options.map((option) => <option key={option}>{option}</option>)}
      </select>
    );
  }
  const commit = () => {
    if (cell) {
      // A cell is written only whole.
      if (typed.every((part) => part.trim() !== '' && Number.isInteger(Number(part))) && typed.join() !== held().join()) onSet(typed.map(Number));
      return;
    }
    const text = typed[0];
    if (text === shownAs(value)) return;
    if (text === '') return onSet(undefined);
    try {
      onSet(type.k === 'int' || type.k === 'number' ? Number(text) : type.k === 'list' || type.k === 'map' ? parseYaml(text) : text);
    } catch (error) {
      studio.set({ error: `That value does not parse: ${(error as Error).message}` });
    }
  };
  const onKeyDown = (event: KeyboardEvent) => event.key === 'Enter' && commit();
  if (cell) {
    return (
      <span className="cell-value">
        {parts.map((part, at) => (
          <Fragment key={part}>
            <small>{part}</small>
            <input aria-label={`${label} ${part}`} type="number" value={typed[at]}
              onChange={(event) => setTyped(typed.map((old, index) => (index === at ? event.target.value : old)))} onBlur={commit} onKeyDown={onKeyDown} />
          </Fragment>
        ))}
      </span>
    );
  }
  return <input aria-label={label} type={type.k === 'int' || type.k === 'number' ? 'number' : 'text'} value={typed[0]} placeholder={showType(type)}
    onChange={(event) => setTyped([event.target.value])} onBlur={commit} onKeyDown={onKeyDown} />;
}

/** A typed cell, or one clicked, as core's. */
const asCell = ([x, y, z]: number[]): Cell => (z === undefined ? { x, y } : { x, y, z });

/** The cells on a side that the board draws an entity over. */
function sizeOn(presentation: Presentation | null, state: State, id: string): number {
  const items = presentation?.layout(state).flatMap((laid) => laid.items) ?? [];
  return (items.find((item) => item.entity === id && 'foot' in item) as TokenItem | undefined)?.foot?.size ?? 1;
}

/**
 * The size the entity last in the list will have once the scenario reads as
 * `text`, or null when it can't be worked out. It is found by its place there:
 * one added with no id is given one only as it loads.
 */
function sizeWritten(text: string): number | null {
  const { compiled, resolved, presentation } = studio.state;
  if (!compiled || !resolved) return null;
  const { registry, behaviors } = compiled;
  const { entities = [], links, seats } = parseYaml(text) as ScenarioDoc;
  let content: ReturnType<typeof loadContent>;
  try {
    content = loadContent(registry, resolved.input.content);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return null;
  }
  const last = entities.length - 1;
  const added = entities[last];
  const entry = added.from === undefined ? undefined : content.entries.get(added.from);
  const kind = registry.kinds.get(entry?.kind ?? added.kind ?? '');
  if (!kind) return null;
  // Its size doesn't wait for a seat or a side still to be chosen: it loads with a stand-in for each.
  const stand = kind.shared ? [] : mustGive(kind, entry).filter((name) => !(name in (added.fields ?? {}))).flatMap((name) => {
    const { type } = kind.fields.get(name)!;
    return type.k === 'seat' ? [[name, Object.keys(seats)[0]]] : type.k === 'string' ? [[name, 'unnamed']] : [];
  });
  const loaded = stand.length === 0 ? entities : entities.with(last, { ...added, fields: { ...added.fields, ...Object.fromEntries(stand) } });
  try {
    const input = { ...resolved.input, scenario: { ...(resolved.input.scenario as ScenarioDoc), entities: loaded, links } };
    const made = loadInput({ registry, behaviors, content }, input);
    const id = made.scenario.setup.flatMap((event) => (event.t === 'create' ? [event.id] : [])).find((one) => entityIndex(made.scenario, one) === last);
    return id === undefined ? null : sizeOn(presentation, studio.startState(made), id);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
  }
  // A scenario that still doesn't load, as with a check it fails: the entity alone is measured, beside those that stand.
  const given = { ...Object.fromEntries([...kind.fields.values()].map((field) => [field.name, field.default])), ...entry?.fields, ...added.fields };
  const fields = Object.fromEntries(Object.entries(given).flatMap(([name, value]) => (value === undefined ? []
    : [[name, kind.fields.get(name)?.type.k === 'cell' && Array.isArray(value) ? asCell(value as number[]) : value]])));
  const state = studio.startState(compiled);
  // A binding of its own, whose failures are nobody's to read.
  const look = bindPresentation(studio.state.project!.doc<PresentationDoc>(studio.presentationPath()), compiled);
  let failed = false;
  look.onNote = () => { failed = true; };
  const size = sizeOn(look, { ...state, entities: { ...state.entities, [MEASURED]: { kind: kind.name, fields: fields as State['entities'][string]['fields'] } } }, MEASURED);
  return failed ? null : size;
}

/** No entity's id: they are letters, digits and a few marks. */
const MEASURED = '$measured';

/** Why an entity added to `text` can't stand at a cell. */
const refusedAdded = (at: Cell, map: SpaceMap | undefined, size: number | null): string | null => refusedCell(at, map, size ?? 1);

/** Said when an entity is added and only the one cell it was put at could be checked. */
const unsized = (at: Cell): string => `Its size can’t be worked out, so only the cell ${showCell(at)} was checked for solid ground.`;

/** What was just put above the level the boards are cut at is shown: the cut goes. */
function uncut(at: Cell): void {
  if (isAbove(at.z, studio.state.level)) studio.set({ level: null });
}

/** An entry chosen from the content, before the board is clicked for where it goes. */
function Placing({ entry, registry, map, seats, sides, taken, rel, onDone }: { entry: Entry; registry: Registry; map: SpaceMap | undefined; seats: string[]; sides: string[]; taken: Set<string>; rel: string; onDone(): void }) {
  const [given, setGiven] = useState<Record<string, unknown>>({});
  const [typed, setTyped] = useState<string[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);
  const parts = isVertical(registry) ? ['x', 'y', 'level'] : ['x', 'y'];
  /** Adds it at the cell typed, when it can stand there. */
  const putTyped = () => {
    const at = parts.map((_, index) => ((typed[index] ?? '').trim() === '' ? NaN : Number(typed[index])));
    if (!at.every(Number.isInteger)) return setRefusal(`A cell needs a whole number for ${parts.join(', ')}.`);
    put(at);
  };
  const kind = registry.kinds.get(entry.kind)!;
  const needed = kind.shared ? [] : mustGive(kind, entry).map((name) => kind.fields.get(name)!);
  const cell = needed.find((field) => field.type.k === 'cell');
  const put = (at?: number[]) => {
    const text = studio.document(rel).text!;
    const id = kind.shared ? entry.id : freeId(entry.id, taken);
    const fields = Object.fromEntries(needed.flatMap((field) => {
      const value = field === cell ? at : given[field.name];
      return value === undefined ? [] : [[field.name, value]];
    }));
    const next = addFrom(text, kind.shared ? { from: entry.id } : { id, from: entry.id, fields });
    const size = at ? sizeWritten(next) : 1;
    const why = at ? refusedAdded(asCell(at), map, size) : null;
    setRefusal(why);
    if (why) return;
    if (studio.writeDocument(rel, next)) {
      if (at) uncut(asCell(at));
      if (at && size === null) studio.set({ notice: unsized(asCell(at)) });
      studio.selectEntity(id);
    }
    onDone();
  };
  // The next click on the board says where it goes.
  useEffect(() => {
    if (!cell) return undefined;
    const tool: NonNullable<typeof studio.tool> = (event) => {
      if (event.type === 'up' && event.cell) put([event.cell.x, event.cell.y, ...(event.cell.z === undefined ? [] : [event.cell.z])]);
      return true;
    };
    studio.tool = tool;
    return () => { if (studio.tool === tool) studio.tool = null; };
  });
  return (
    <div className="placing" data-testid="placing">
      <h4>{entry.name} <span className="hint">{entry.id} · {entry.kind}</span></h4>
      <div className="form">
        {needed.filter((field) => field !== cell).map((field) => (
          <label key={field.name}><span>{field.name}</span>
            {field.name === 'side'
              ? <><input aria-label={`Place ${field.name}`} list="placing-sides" value={String(given[field.name] ?? '')} onChange={(event) => setGiven({ ...given, [field.name]: event.target.value || undefined })} />
                <datalist id="placing-sides">{sides.map((side) => <option key={side} value={side} />)}</datalist></>
              : <FieldValue field={field} label={`Place ${field.name}`} value={given[field.name]} registry={registry} seats={seats} onSet={(value) => setGiven((old) => ({ ...old, [field.name]: value }))} />}
          </label>
        ))}
      </div>
      {cell && (
        <form className="row cell-value" noValidate onSubmit={(event) => { event.preventDefault(); putTyped(); }}>
          {parts.map((part, index) => (
            <Fragment key={part}>
              <small>{part}</small>
              <input aria-label={`Place ${cell.name} ${part}`} type="number" value={typed[index] ?? ''}
                onChange={(event) => { setRefusal(null); setTyped(parts.map((_, at) => (at === index ? event.target.value : typed[at] ?? ''))); }} />
            </Fragment>
          ))}
          <button type="submit" className="primary">Add it</button>
        </form>
      )}
      {refusal && <p className="stale" role="alert">{refusal}</p>}
      <div className="row">
        {cell ? <span className="hint">Or click the board to place it.</span> : <button className="primary" onClick={() => put()}>Add it</button>}
        <button onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

/** The entries of the loaded content, by kind. */
function ContentList({ entries, chosen, onChoose }: { entries: Entry[]; chosen: string | null; onChoose(id: string): void }) {
  const [open, setOpen] = useState(false);
  const [sought, setSought] = useState('');
  const [opened, setOpened] = useState<string[]>([]);
  const groups = useMemo(() => (open ? findEntries(entries, sought) : []), [entries, sought, open]);
  return (
    <details className="content" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Add from content</summary>
      <input aria-label="Find content" placeholder="name or id" value={sought} onChange={(event) => setSought(event.target.value)} />
      <div className="files">
        {groups.map(([kind, found]) => {
          const shown = sought.trim() !== '' || opened.includes(kind);
          return (
            <div key={kind} data-kind={kind}>
              <button className="group" aria-expanded={shown} onClick={() => setOpened(opened.includes(kind) ? opened.filter((held) => held !== kind) : [...opened, kind])}>{kind} ({found.length})</button>
              {shown && found.map((entry) => <button key={entry.id} data-entry={entry.id} className={chosen === entry.id ? 'on' : ''} onClick={() => onChoose(entry.id)}>{entry.name} <span className="hint">{entry.id}</span></button>)}
            </div>
          );
        })}
        {open && groups.length === 0 && <p className="hint">No entry has that name or id.</p>}
      </div>
    </details>
  );
}

/** An entity's fields as its scenario writes them, apart from what its content entry gives. */
function EntityFields({ row, entry, registry, seats, rel, map, size }: { row: Listed; entry: Entry | undefined; registry: Registry; seats: string[]; rel: string; map: SpaceMap | undefined; size: number }) {
  const kind = registry.kinds.get(entry?.kind ?? row.entity.kind ?? '');
  if (!kind || kind.shared) return null;
  const own = row.entity.fields ?? {};
  const sorted = fieldsOf(kind, entry, own);
  const set = (name: string, value: unknown) => {
    // A place's name is a string: only coordinates are looked up on the map.
    if (kind.fields.get(name)?.type.k === 'cell' && Array.isArray(value)) {
      const why = refusedCell(asCell(value as number[]), map, size);
      if (why) return studio.set({ error: why });
      uncut(asCell(value as number[]));
    }
    const text = studio.document(rel).text!;
    // The entry's own value is no override.
    const back = value === undefined || (entry && name in entry.fields && sameValue(value, entry.fields[name]));
    studio.writeDocument(rel, back ? removeField(text, row.index, name) : setField(text, row.index, name, value));
  };
  const group = (title: string, names: string[], id: 'given' | 'overridden' | 'inherited') => names.length > 0 && (
    <div className="form" data-testid={`fields-${id}`}>
      <h4>{title}</h4>
      {names.map((name) => {
        const field = kind.fields.get(name);
        const value = name in own ? own[name] : entry?.fields[name];
        return (
          <label key={name} title={field && showType(field.type)}><span>{name}</span>
            <span className="field-value">
              {field ? <FieldValue key={`${row.index}:${JSON.stringify(value)}`} field={field} label={`${row.id} ${name}`} value={value} registry={registry} seats={seats} onSet={(next) => set(name, next)} /> : shownAs(value)}
              {id === 'overridden' && <button aria-label={`Take back ${name}`} title={entry && name in entry.fields ? `The entry gives ${shownAs(entry.fields[name])}` : 'Leave it at its default'} onClick={(event) => { event.preventDefault(); set(name, undefined); }}>Take back</button>}
            </span>
          </label>
        );
      })}
    </div>
  );
  return (
    <>
      {group('Given by the scenario', sorted.given, 'given')}
      {group('Overridden', sorted.overridden, 'overridden')}
      {group('Inherited', sorted.inherited, 'inherited')}
    </>
  );
}

// ── Entities ────────────────────────────────────────────────────────────────

function EntitiesTab() {
  const project = useStudio((state) => state.project)!;
  const resolved = useStudio((state) => state.resolved);
  const compiled = useStudio((state) => state.compiled);
  const selection = useStudio((state) => state.selection);
  const issues = useStudio((state) => state.issues);
  useStudio((state) => state.revision);
  const [kind, setKind] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [id, setId] = useState('');
  const [link, setLink] = useState({ rel: '', other: '' });
  const rel = resolved ? `scenarios/${resolved.variant.scenario}.yaml` : '';
  const file = resolved ? studio.document(rel) : undefined;
  const registry = compiled?.registry;
  const scenario = compiled?.scenario;
  const doc = file ? project.doc<ScenarioDoc>(file.path) : undefined;
  const start = useMemo(() => (compiled ? studio.startState(compiled) : null), [compiled]);
  const content = resolved?.input.content;
  // By document, so an edit to the scenario does not build the list anew.
  const entries = useMemo(() => contentEntries(content ?? []), [content]);
  const [placing, setPlacing] = useState<string | null>(null);
  const chosenEntry = entries.find((entry) => entry.id === placing && registry?.kinds.has(entry.kind));
  const written = useMemo(() => {
    if (!scenario || !start || !doc) return [];
    const made = new Map(Object.keys(start.entities).map((made) => [entityIndex({ ...scenario, doc }, made), made]));
    return listed(doc.entities ?? [], made);
  }, [scenario, start, doc]);
  const tokens = useMemo(() => new Map((registry ? [...registry.kinds.values()] : []).flatMap((spec) => {
    const cells = [...spec.fields.values()].filter((field) => field.type.k === 'cell');
    return cells.length === 1 ? [[spec.name, cells[0].name] as const] : [];
  })), [registry]);

  // Drag a token to move it: its cell field is rewritten with the cell it is dropped on, or with a place's name when Alt is held over a point place.
  useEffect(() => {
    if (!scenario || !start || !file?.text || chosenEntry) return undefined;
    let dragging: string | null = null;
    let from: Cell | null = null;
    const tool: NonNullable<typeof studio.tool> = (event) => {
      if (event.type === 'down') {
        dragging = event.pick?.entity ?? null;
        from = event.cell;
        if (dragging) studio.selectEntity(dragging);
        return dragging !== null;
      }
      const cell = event.cell;
      if (event.type === 'up' && dragging && cell) {
        const entity = start.entities[dragging];
        const field = entity && tokens.get(entity.kind);
        const row = written.find((held) => held.id === dragging);
        const place = Object.entries(scenario.map?.places ?? {}).find(([, spot]) => spot.width === undefined && spot.x === cell.x && spot.y === cell.y && spot.z === cell.z)?.[0];
        // A click that stays in its cell only selects: it must not bring a creature that is aloft down to the ground.
        if (field && row && (event.alt || JSON.stringify(cell) !== JSON.stringify(from))) {
          const stood = entity.fields[field] as unknown as Cell;
          const size = sizeOn(studio.state.presentation, start, dragging);
          const named = event.alt && place ? place : null;
          const to = named ? cell : movedTo(stood, from ?? stood, cell, scenario.map, size);
          const why = !to ? 'It can’t stand there: that is solid or off the map.' : named ? refusedCell(to, scenario.map, size) : null;
          if (why || !to) studio.set({ error: why });
          else studio.writeDocument(rel, setField(file.text!, row.index, field, named ?? [to.x, to.y, ...(to.z === undefined ? [] : [to.z])]));
        }
        dragging = null;
      }
      return true;
    };
    studio.tool = tool;
    return () => { if (studio.tool === tool) studio.tool = null; };
  }, [scenario, start, file?.text, rel, tokens, written, chosenEntry?.id]);

  if (!registry || !scenario || !file?.text || !start || !doc) return null;
  const spec = registry.kinds.get(kind) ?? [...registry.kinds.values()][0];
  const entryOf = (row: Listed | undefined) => (row?.entity.from === undefined ? undefined : entries.find((entry) => entry.id === row.entity.from));
  const kindOf = (id: string): string | undefined => {
    const row = written.find((held) => held.id === id);
    return start.entities[id]?.kind ?? entryOf(row)?.kind ?? row?.entity.kind;
  };
  const selected = selection?.entity && kindOf(selection.entity) ? selection.entity : undefined;
  const row = written.find((held) => held.id === selected);
  const entry = entryOf(row);
  const seats = Object.keys(doc.seats);
  const everyId = new Set([...Object.keys(start.entities), ...written.map((held) => held.id)]);
  const sides = [...new Set(Object.values(start.entities).map((held) => held.fields.side).filter((side): side is string => typeof side === 'string'))];
  const parse = (type: { k: string }, text: string): unknown => {
    if (type.k === 'int' || type.k === 'number') return Number(text);
    if (type.k === 'bool') return text === 'true';
    if (type.k === 'cell') return text.split(',').map((part) => Number(part.trim()));
    if (type.k === 'list' || type.k === 'map') return JSON.parse(text);
    return text;
  };
  const add = () => {
    try {
      const given = Object.fromEntries([...spec.fields.values()].filter((field) => (fields[field.name] ?? '') !== '').map((field) => [field.name, parse(field.type, fields[field.name])]));
      const next = addEntity(file.text!, { id: id || undefined, kind: spec.name, fields: given });
      const cells = [...spec.fields.values()].flatMap((field) => (field.type.k === 'cell' && given[field.name] !== undefined ? [asCell(given[field.name] as number[])] : []));
      const size = cells.length > 0 ? sizeWritten(next) : 1;
      const why = cells.map((at) => refusedAdded(at, scenario.map, size)).find(Boolean);
      if (why) return studio.set({ error: why });
      if (studio.writeDocument(rel, next)) {
        cells.forEach(uncut);
        if (size === null && cells.length > 0) studio.set({ notice: unsized(cells[0]) });
      }
      setId('');
    } catch (error) {
      studio.set({ error: `That value does not parse: ${(error as Error).message}` });
    }
  };
  const relations = [...registry.relations].filter(([, relation]) => selected && (relation.from === kindOf(selected) || relation.to === kindOf(selected)));
  const chosen = relations.find(([name]) => name === link.rel) ?? relations[0];
  const forward = chosen && selected ? chosen[1].from === kindOf(selected) : true;
  const others = chosen ? [...everyId].filter((other) => kindOf(other) === (forward ? chosen[1].to : chosen[1].from)) : [];
  const refused = issues.filter((issue) => issue.file === file.path);
  return (
    <div>
      <p className="hint">{file.path} · Drag a token on the board to move it. Hold Alt and drop it on a point place to stand it there by name.</p>
      <div className="row"><button disabled={!studio.canUndo(studio.shadowPath(rel))} onClick={() => studio.undo(studio.shadowPath(rel))}>Undo</button><button disabled={!studio.canRedo(studio.shadowPath(rel))} onClick={() => studio.undo(studio.shadowPath(rel), true)}>Redo</button></div>
      {refused.length > 0 && <ul className="plain" data-testid="entity-issues">{refused.map((issue, index) => <li key={index} className="stale">{issue.path}: {issue.message}</li>)}</ul>}
      {entries.length > 0 && <ContentList entries={entries} chosen={placing} onChoose={setPlacing} />}
      {chosenEntry && <Placing key={chosenEntry.id} entry={chosenEntry} registry={registry} map={scenario.map} seats={seats} sides={sides} taken={everyId} rel={rel} onDone={() => setPlacing(null)} />}
      <h4>In this scenario</h4>
      <ul className="plain entities" data-testid="entity-list">
        {written.map((held) => {
          const wrong = refusalsOf(refused, held).length;
          const name = entryOf(held)?.name;
          return <li key={held.index}><button className={held.id === selected ? 'on' : ''} data-entity={held.id} onClick={() => studio.selectEntity(held.id)}>{held.id}{name && <span className="hint"> {name}</span>}{wrong > 0 && <span className="stale"> refused</span>}</button></li>;
        })}
      </ul>
      {selected && (
        <div data-testid="entity">
          <h4>{selected} <span className="hint">{kindOf(selected)}</span></h4>
          {entry && <p><b>{entry.name}</b> <span className="hint">from the content entry {entry.id}</span></p>}
          {row && refusalsOf(refused, row).length > 0 && <ul className="plain" data-testid="entity-refusals">{refusalsOf(refused, row).map((issue, index) => <li key={index} className="stale">{issue.message}</li>)}</ul>}
          {row && <EntityFields row={row} entry={entry} registry={registry} seats={seats} rel={rel} map={scenario.map} size={sizeOn(studio.state.presentation, start, selected)} />}
          {row && <div className="row"><button onClick={() => { studio.writeDocument(rel, deleteEntity(file.text!, row.index, selected)); studio.selectEntity(undefined); }}>Delete this entity</button></div>}
          <ul className="plain">
            {linksOf(doc).filter((held) => held.from === selected || held.to === selected).map((held, index) => (
              <li key={index}>{held.rel}: {held.from} → {held.to} <button onClick={() => studio.writeDocument(rel, removeLink(file.text!, held))}>Remove</button></li>
            ))}
          </ul>
          {chosen && (
            <div className="row">
              <select aria-label="Relation" value={chosen[0]} onChange={(event) => setLink({ rel: event.target.value, other: '' })}>{relations.map(([name]) => <option key={name}>{name}</option>)}</select>
              <span>{forward ? 'to' : 'from'}</span>
              <select aria-label="Other entity" value={link.other} onChange={(event) => setLink({ rel: chosen[0], other: event.target.value })}><option value="">…</option>{others.map((other) => <option key={other}>{other}</option>)}</select>
              <button disabled={!link.other} onClick={() => studio.writeDocument(rel, addLink(file.text!, { rel: chosen[0], from: forward ? selected : link.other, to: forward ? link.other : selected }))}>Add the link</button>
            </div>
          )}
        </div>
      )}
      <h4>Add an entity</h4>
      <div className="form">
        <label><span>Kind</span><select aria-label="Kind" value={spec.name} onChange={(event) => { setKind(event.target.value); setFields({}); }}>{[...registry.kinds.keys()].map((name) => <option key={name}>{name}</option>)}</select></label>
        <label><span>Id</span><input aria-label="Entity id" placeholder="given one when empty" value={id} onChange={(event) => setId(event.target.value.replace(/[^A-Za-z0-9_-]/g, ''))} /></label>
        {[...spec.fields.values()].map((field) => {
          const type = field.type;
          const required = field.default === undefined && field.init === undefined;
          const set = (text: string) => setFields({ ...fields, [field.name]: text });
          const options = type.k === 'enum' ? registry.enums.get(type.name)! : type.k === 'seat' ? Object.keys(doc.seats) : type.k === 'bool' ? ['true', 'false']
            : type.k === 'ref' ? Object.keys(start.entities).filter((other) => start.entities[other].kind === type.kind) : null;
          return (
            <label key={field.name} title={showType(type)}><span>{field.name}{required ? ' *' : ''}</span>
              {options
                ? <select aria-label={field.name} value={fields[field.name] ?? ''} onChange={(event) => set(event.target.value)}><option value="">{required ? '…' : `default: ${show(field.default) || 'computed'}`}</option>{options.map((option) => <option key={option}>{option}</option>)}</select>
                : <input aria-label={field.name} type={type.k === 'int' || type.k === 'number' ? 'number' : 'text'} value={fields[field.name] ?? ''} onChange={(event) => set(event.target.value)}
                    placeholder={type.k === 'cell' ? (isVertical(registry) ? 'x, y, level' : 'x, y') : type.k === 'list' || type.k === 'map' ? `${showType(type)} as JSON` : required ? showType(type) : `default: ${field.init ? 'computed' : show(field.default)}`} />}
            </label>
          );
        })}
      </div>
      {spec.checks.length > 0 && <p className="hint">Every {spec.name} must pass: {spec.checks.map((check) => check.message).join('; ')}.</p>}
      <button className="primary" onClick={add}>Add the {spec.name}</button>
    </div>
  );
}

// ── YAML editors ────────────────────────────────────────────────────────────

function FilesTab({ open, line }: { open: string | null; line?: number }) {
  const project = useStudio((state) => state.project)!;
  const ruleset = useStudio((state) => state.ruleset);
  const variant = useStudio((state) => state.variant);
  const issues = useStudio((state) => state.issues);
  useStudio((state) => state.revision);
  const [chosen, setChosen] = useState<string>('ruleset.yaml');
  const base = variant.startsWith('@');
  const studioFiles = [
    ...(base ? [] : [`${project.variantDir(ruleset, variant)}/variant.yaml`]),
    ...project.under(`studio/presentation/${ruleset}`), ...(project.has(`studio/metrics/${ruleset}.yaml`) ? [`studio/metrics/${ruleset}.yaml`] : []),
  ];
  // A path from the errors list is a file; find the document or the studio file it is.
  useEffect(() => {
    if (!open) return;
    const prefix = `${project.variantDir(ruleset, variant)}/files/`;
    setChosen(open.startsWith(prefix) ? open.slice(prefix.length) : open.startsWith(`rulesets/${ruleset}/`) ? open.slice(`rulesets/${ruleset}/`.length) : open);
  }, [open, line]);
  const isStudio = chosen.startsWith('studio/') || chosen.startsWith('kit/');
  const file = isStudio ? { path: chosen, text: project.text(chosen), shadowed: true } : studio.document(chosen);
  const readOnly = chosen.startsWith('kit/');
  return (
    <div>
      <div className="files">
        <div className="group">The ruleset’s documents{base ? '' : ' · bold: shadowed or added by this variant'}</div>
        {project.documents(ruleset, variant).map((rel) => <button key={rel} className={`${chosen === rel ? 'on' : ''}${studio.document(rel).shadowed ? ' shadow' : ''}`} onClick={() => setChosen(rel)}>{rel}</button>)}
        <div className="group">The studio’s files, edited in place</div>
        {studioFiles.map((path) => <button key={path} className={chosen === path ? 'on' : ''} onClick={() => setChosen(path)}>{path}</button>)}
        {!project.has(studio.presentationPath('default')) && <button onClick={() => { const path = studio.presentationPath('default'); studio.writeFile(path, `format: 1\npresentation: { ruleset: ${studio.state.compiled?.registry.id ?? ruleset} }\n`); setChosen(path); }}>+ write a presentation file</button>}
        {!project.has(`studio/metrics/${ruleset}.yaml`) && <button onClick={() => { const path = `studio/metrics/${ruleset}.yaml`; studio.writeFile(path, 'format: 1\nmetrics: {}\n'); setChosen(path); }}>+ write a metrics file</button>}
      </div>
      <p className="hint" data-testid="editing">{file.path}{isStudio ? '' : file.shadowed ? ' · this variant’s own' : ' · a base file: saving writes a shadow in the variant'}{readOnly ? ' · read-only' : ''}</p>
      <Editor name={`${variant}:${chosen}`} text={file.text ?? ''} issues={issues.filter((issue) => issue.file === file.path)} line={open && line ? line : undefined} readOnly={readOnly}
        onChange={(text) => (isStudio ? studio.writeFile(chosen, text, { soon: true }) : studio.writeDocument(chosen, text, { soon: true }))} />
    </div>
  );
}

export function BuildPanel() {
  const ruleset = useStudio((state) => state.ruleset);
  const [tab, setTab] = useState<Tab>('Variant');
  const [goto, setGoto] = useState<{ file: string; line?: number; at: number } | null>(null);
  useEffect(() => {
    const onGoto = (event: Event) => {
      const issue = (event as CustomEvent<{ file: string; line?: number }>).detail;
      if (!issue.file) return;
      setTab('Files');
      setGoto({ ...issue, at: Date.now() });
    };
    window.addEventListener('studio:goto', onGoto);
    return () => window.removeEventListener('studio:goto', onGoto);
  }, []);
  return (
    <div className="panel build">
      <div className="tabs">{TABS.map((name) => <button key={name} className={tab === name ? 'on' : ''} onClick={() => setTab(name)}>{name}</button>)}</div>
      {tab === 'Variant' && <VariantTab />}
      {tab === 'Map' && <MapTab />}
      {tab === 'Entities' && <EntitiesTab key={ruleset} />}
      {tab === 'Files' && <FilesTab open={goto?.file ?? null} line={goto?.line} />}
    </div>
  );
}

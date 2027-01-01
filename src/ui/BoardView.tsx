// A board in the page. The main board follows the match in focus; a second
// one stands beside it for a fork's parent, a second match, or a second
// batch's heatmap. Of two matches, each keeps its board and a click focuses it.

import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { Board, type Heat } from '../board/board.ts';
import { cutAt } from '../forms/relief.ts';
import type { SpaceMap, State } from '../core.ts';
import type { Presentation } from '../present/presentation.ts';
import type { StateCache } from '../engine/index.ts';
import { Replay } from './Replay.tsx';
import { studio, useStudio } from './studio.ts';

export interface Scene {
  presentation: Presentation;
  state: State;
  map?: SpaceMap | null;
  animate?: boolean;
  replay?: { cache: StateCache; cursor: number };
}

const boards = new Map<string, Board>();
(window as unknown as { boards: typeof boards }).boards = boards;

export function BoardView({ name, scene, heat, interactive, caption, focused, onFocus }: {
  name: string; scene: Scene | null; heat?: Heat | null; interactive?: boolean; caption?: ReactNode;
  /** Of two matches, whether this board's is the one in focus. */
  focused?: boolean;
  /** Focuses this board's match, when it isn't. */
  onFocus?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [, reproject] = useReducer((n) => n + 1, 0);
  const [hover, setHover] = useState<string>();
  useLayoutEffect(() => setHover(undefined), [scene?.replay?.cache]);
  const theme = useStudio((state) => state.theme);
  const tilt = useStudio((state) => state.tilt);
  const level = useStudio((state) => state.level);
  const hidden = useStudio((state) => state.hiddenLayers);
  const overlay = useStudio((state) => state.overlay);
  const decider = useStudio((state) => state.decision?.info?.agent);
  const inspecting = useStudio((state) => state.panel === 'inspect');
  const selection = useStudio((state) => state.selection);
  const marks = useStudio((state) => state.marks);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let made: Board;
    try {
      made = new Board(host.current!);
    } catch (error) {
      setFailed((error as Error).message);
      return undefined;
    }
    made.onViewChange = reproject;
    boards.set(name, made);
    setBoard(made);
    return () => {
      boards.delete(name);
      made.dispose();
    };
  }, [name]);

  useEffect(() => {
    if (!board) return;
    board.onPointer = interactive ? (event) => studio.tool?.(event) ?? false : null;
    board.onPick = interactive ? (pick, cell) => studio.selectEntity(pick?.entity, pick?.entity ? undefined : cell ?? undefined) : null;
    board.onHover = (label, entity) => {
      if (studio.state.hover !== label) studio.set({ hover: label });
      setHover(entity);
    };
  }, [board, interactive]);

  const presentation = scene?.presentation ?? null;
  // The map as the board draws it: cut at the level chosen.
  const map = useMemo(() => {
    const whole = scene && (scene.map ?? scene.presentation.scenario.mapAt(scene.state));
    return whole ? cutAt(whole, level) : undefined;
  }, [presentation, scene?.state, scene?.map, level]);
  const layout = useMemo(() => scene?.presentation.layout(scene.state, map), [presentation, scene?.state, map]);
  useLayoutEffect(() => board?.setPresentation(presentation), [board, presentation]);
  useEffect(() => board?.refreshTheme(), [board, theme]);
  useEffect(() => board?.setTilt(tilt), [board, tilt]);
  useEffect(() => {
    if (!board || !presentation) return;
    for (const layer of presentation.registry.cellLayers.keys()) board.setLayerHidden(layer, hidden.includes(layer));
  }, [board, presentation, hidden]);
  // Before the browser paints, so the board and the panels move in the same frame.
  useLayoutEffect(() => {
    if (board && scene) board.show(scene.state, { animate: scene.animate, map, layout });
  }, [board, scene?.state, map, presentation, theme]);
  useEffect(() => board?.setOverlay(interactive ? overlay : null, decider), [board, overlay, decider, interactive, scene?.state, map]);
  useEffect(() => board?.setSelection(interactive ? selection : null), [board, selection, interactive, scene?.state]);
  useEffect(() => board?.setHeatmap(heat ?? null), [board, heat, scene?.state, map]);
  useEffect(() => board?.setMarks(interactive ? marks : []), [board, marks, interactive, scene?.state, map]);

  const tray = board && scene ? board.tray() : [];
  return (
    <div className="board" data-board={name} data-focused={focused} onPointerDownCapture={onFocus}>
      <div className="board-host" ref={host} />
      {board && scene?.replay && layout && <Replay board={board} scene={scene} layout={layout} interactive={interactive}
        active={hover ?? (interactive && inspecting ? selection?.entity : undefined)} />}
      {caption && <div className="board-caption">{caption}</div>}
      {failed && <div className="board-failed">The board needs WebGL, and this browser gave none: {failed}</div>}
      {tray.length > 0 && (
        <div className="tray" title="Components the map has no place for">
          <b>Tray</b>
          {tray.map((item) => <button key={item.key} onClick={() => item.entity && studio.selectEntity(item.entity)}>{item.label}</button>)}
        </div>
      )}
    </div>
  );
}

export const boardNamed = (name: string): Board | undefined => boards.get(name);

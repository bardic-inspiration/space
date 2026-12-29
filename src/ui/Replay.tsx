// Board-local, non-picking layers. The camera projects the same layout used by
// the WebGL forms. Only advancing the replay can start another animation.
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import type { Board } from '../board/board.ts';
import { effectOn, isAbove } from '../board/level.ts';
import { effectsAt, type Effect } from '../present/effects.ts';
import { seenBy } from '../present/view.ts';
import type { BoardPoint, ItemBase } from '../present/types.ts';
import type { Presentation } from '../present/presentation.ts';
import type { Scene } from './BoardView.tsx';
import { studio, useStudio } from './studio.ts';

type Project = (point: BoardPoint) => BoardPoint;

function Drawing({ effect, project }: { effect: Effect; project: Project }) {
  const path = (points: BoardPoint[]) => points.map(project).map(({ x, y }) => `${x},${y}`).join(' ');
  if ('point' in effect) {
    const { point, delta } = effect;
    const { x, y } = project(point);
    const radius = Math.max(8, project({ ...point, x: point.x + 0.56 }).x - x);
    const text = delta && `${delta > 0 ? '+' : ''}${+delta.toFixed(4)} ${effect.label}`;
    return <g transform={`translate(${x} ${y})`}>
      <circle r={effect.kind === 'point' ? 6 : radius} fillOpacity=".18" strokeWidth="3" />
      {text && <g transform={`translate(0 ${radius + 16})`} stroke="none">
        <rect x={-5 * text.length - 6} y="-12" width={10 * text.length + 12} height="24" rx="6" fill="var(--ink)" />
        <text textAnchor="middle" y="5" fill="var(--panel)">{text}</text>
      </g>}
    </g>;
  }
  const { points } = effect;
  if (effect.kind === 'cells') return points.map(({ x, y }, i) =>
    <polygon key={i} fillOpacity=".32" points={path([[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]
      .map(([dx, dy]) => ({ ...points[i], x: x + dx, y: y + dy })))} />);
  if (effect.kind === 'area') return <polygon points={path(points)} fillOpacity=".24" strokeWidth="2" />;
  const route = path(points);
  const start = project(points[0]);
  const end = project(points.at(-1)!);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const arrow = effect.kind === 'line' && Math.hypot(dx, dy) > 40;
  return <>
    <polyline points={route} stroke="var(--plane)" strokeWidth="6" fill="none" />
    <polyline points={route} strokeWidth="3" fill="none" />
    {arrow && <path d="M-6,-5 L2,0 L-6,5" fill="none" strokeWidth="3"
      transform={`translate(${start.x + dx * .65} ${start.y + dy * .65}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI})`} />}
    {effect.kind === 'projectile' && <circle r="6" stroke="var(--plane)" strokeWidth="2">
      <animateMotion dur="0.85s" fill="freeze" path={`M${route}`} />
    </circle>}
  </>;
}

function Token({ item, scene, project, active, interactive }: {
  item: ItemBase; scene: Scene; project: Project; active: boolean; interactive?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const rows = scene.presentation.tracked(scene.state, item.entity!);
  if (!rows.length) return null;
  const shown = rows.filter((row) => focused || active || row.always);
  const { x, y } = project(item.point!);
  const size = Math.max(14, project({ ...item.point!, x: item.point!.x + 1 }).x - x);
  return (
    <button className="tracked-token" data-token={item.entity} style={{ '--x': `${x}px`, top: y, width: size, height: size } as CSSProperties}
      aria-label={`${item.label} (${item.entity}), ${rows.map((row) => row.label + ' ' + row.text).join(', ')}`}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onClick={() => interactive && studio.selectEntity(item.entity)}>
      {shown.length > 0 && <span className={`readout${y < size / 2 + 42 + shown.length * 26 ? ' below' : ''}`}>
        <strong>{item.label}</strong>
        {shown.map(({ label, text, fraction }, i) => <span key={i}>
          <span className="reading"><span>{label}</span><b>{text}</b></span>
          {fraction !== undefined && <span className="meter"><i style={{ width: `${fraction * 100}%` }} /></span>}
        </span>)}
      </span>}
    </button>
  );
}

export function Replay({ board, scene, layout, active, interactive }: {
  board: Board; scene: Scene; layout: ReturnType<Presentation['layout']>; active?: string; interactive?: boolean;
}) {
  const enabled = useStudio((state) => state.replayEffects);
  const level = useStudio((state) => state.level);
  const { cache, cursor } = scene.replay!;
  const last = useRef<Scene['replay']>(undefined);
  const sequence = useRef(0);
  const [frame, setFrame] = useState<{ id: number; effects: Effect[] } | null>(null);
  useLayoutEffect(() => {
    const previous = last.current;
    last.current = scene.replay;
    // An entry the agent doesn't know of plays no effect.
    const agent = seenBy(scene.state)?.agent;
    const entry = cache.log[cursor - 1];
    const watched = studio.watched;
    const unknown = agent !== undefined && !!entry && !!watched && studio.unseen(watched, entry, agent).beyond;
    const next = enabled && !unknown ? effectsAt(scene.presentation, cache, cursor, (id) => {
      for (const { items } of layout) {
        const item = items.find((one) => one.entity === id && one.point);
        if (item) return board.along(item.point!, item.board);
      }
      return null;
    }) : [];
    // Let a flash finish across non-spatial ticks of continuous playback.
    // A seek, a different match or a disabled layer always clears it.
    if (next.length) setFrame({ id: ++sequence.current, effects: next });
    else if (!enabled || !scene.animate || previous?.cache !== cache || previous.cursor + 1 !== cursor) setFrame(null);
  }, [cache, cursor, enabled, scene.presentation, seenBy(scene.state)?.agent]);

  if (!frame && !scene.presentation.hasTracked) return null;
  const project = board.projector();
  return <div className="replay">
    {frame && <svg className="replay-effects" key={frame.id} aria-hidden="true" onAnimationEnd={() => setFrame(null)}>
      {frame.effects.map((effect) => effectOn(effect, level)).map((effect, i) => effect && (
        <g key={i} data-effect={effect.kind} color={effect.color ?? 'var(--accent)'} fill="currentColor" stroke="currentColor">
          <Drawing effect={effect} project={project} />
        </g>
      ))}
    </svg>}
    {scene.presentation.hasTracked && layout.map(({ instrument, items }) => instrument.form.id === 'token' && items.map((item) => item.entity && item.point && !isAbove(item.point.h, level) &&
      <Token key={item.key} item={{ ...item, point: board.along(item.point, item.board) }} scene={scene} project={project} active={item.entity === active} interactive={interactive} />))}
  </div>;
}

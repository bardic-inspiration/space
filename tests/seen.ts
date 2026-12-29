// What an agent has seen of a card match up to a cursor, worked out apart from
// the code under test: every card its view has shown since the last shuffle.
import type { GameEvent, State } from '../src/core.ts';
import type { Compiled } from '../src/engine/input.ts';
import { viewFor } from '../src/present/view.ts';

const HOLDERS = ['cards', 'card', 'hand', 'down', 'up', 'hole', 'board', 'passing', 'played', 'top', 'barred'];

/** The cards a view shows: in an entity, in a global or in a report it holds. Stud's `top` is a bet. */
function shownIn(view: State, agent: string, bet: boolean): Set<number> {
  const found: unknown[] = [];
  const read = (fields: Record<string, unknown>, skip?: string) => {
    for (const [name, value] of Object.entries(fields)) // `hand` is also the count of hands dealt.
      if (HOLDERS.includes(name) && name !== skip && !(name === 'hand' && !Array.isArray(value))) found.push(value);
  };
  for (const entity of Object.values(view.entities)) read(entity.fields);
  read(view.game, bet ? 'top' : undefined);
  for (const reports of Object.values(view.experience[agent] ?? {})) for (const { current } of Object.values(reports)) read(current?.fields ?? {});
  return new Set(found.flat().filter((card): card is number => typeof card === 'number' && card >= 0));
}

/** Seen by each cursor asked for, in rising order. */
export function seenAt(compiled: Compiled, log: GameEvent[], stateAt: (count: number) => State, agent: string, cursors: number[], bet: boolean): Map<number, Set<number>> {
  const found = new Map<number, Set<number>>();
  const seen = new Set<number>();
  // What a view still showed when the deck was made full again: no longer where it was.
  let stale = new Set<number>();
  let shown = new Set<number>();
  let count = 0;
  for (const cursor of cursors) {
    for (; count < cursor; count++) {
      const entry = log[count];
      if (!['set', 'global', 'create', 'destroy', 'observe', 'withdraw', 'memory'].includes(entry.t)) continue;
      const state = stateAt(count + 1);
      if (!Object.hasOwn(state.entities, agent)) continue;
      if (entry.t === 'global' && (entry.field === 'deck' || entry.field === 'stock') && (entry.value as number[]).length > (stateAt(count).game[entry.field] as number[] ?? []).length) {
        stale = new Set(shown);
        seen.clear();
      }
      shown = shownIn(viewFor(compiled, state, agent), agent, bet);
      stale = new Set([...stale].filter((card) => shown.has(card)));
      for (const card of shown) if (!stale.has(card)) seen.add(card);
    }
    found.set(cursor, new Set(seen));
  }
  return found;
}

/** Cursors to stop at, most of them between decisions. */
export function cursorsOf(log: GameEvent[], stateAt: (count: number) => State): number[] {
  const deck = (entry: GameEvent) => entry.t === 'global' && (entry.field === 'deck' || entry.field === 'stock');
  const size = (state: State) => ((state.game.deck ?? state.game.stock ?? []) as number[]).length;
  const writes = log.flatMap((entry) => (deck(entry) ? [entry.seq] : []));
  const shuffles = writes.filter((seq) => size(stateAt(seq + 1)) > size(stateAt(seq)));
  const draws = writes.filter((seq) => !shuffles.includes(seq));
  const HANDS = ['cards', 'hand', 'down', 'hole', 'up'];
  const left = log.flatMap((entry) => {
    if (entry.t !== 'set' || !HANDS.includes(entry.field)) return [];
    const held = stateAt(entry.seq).entities[entry.id]?.fields[entry.field] as number[] | undefined;
    return held?.some((card) => !(entry.value as number[]).includes(card)) ? [entry.seq] : [];
  });
  const some = (seqs: number[]) => [seqs[0], seqs[Math.floor(seqs.length / 2)], seqs.at(-1)!].filter((seq) => seq !== undefined);
  if (shuffles.length < 2 || draws.length === 0 || left.length === 0) throw new Error('the match has no such cursor');
  const cursors = [
    // Before the first shuffle.
    shuffles[0],
    // After a deck write, and after a card has left a hand.
    ...some(draws).map((seq) => seq + 1), ...some(left).map((seq) => seq + 1),
    // Between two hands: before and after the next shuffle.
    shuffles[1], shuffles[1] + 1,
  ];
  return [...new Set(cursors)].sort((a, b) => a - b);
}

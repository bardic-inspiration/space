// Spades with its deck written another way than the kit's `deck` pattern, and
// with a pile that is no deck. No shipped ruleset has these, and a tester's own
// may. Each is the shipped ruleset with a few lines changed.

import type { GameEvent, State } from '../src/core.ts';

const PATH = 'rulesets/spades/ruleset.yaml';

function change(files: Record<string, string>, edits: [string, string][]): Record<string, string> {
  let text = files[PATH];
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`the spades ruleset has no "${from.trim()}"`);
    text = text.replace(from, to);
  }
  return { ...files, [PATH]: text };
}

const NO_PATTERN: [string, string] = ['  - { pattern: deck }\n', ''];
const global = (visible: string): [string, string] => ['\nglobals:\n', `\nglobals:\n  deck: { type: list<int>, default: [], visible: ${visible} }\n`];
const DRAW = `  draw:
    returns: { card: int }
    do:
      - roll: { as: pick, d: "game.deck.size()" }
      - let: { card: "game.deck[pick - 1]" }
      - set: { game.deck: "game.deck.filter(c, c != card)" }
`;
const procedures = (text: string): [string, string] => ['\nprocedures:\n', `\nprocedures:\n${text}`];

/** Where a variant keeps its deck. */
export interface Deck {
  /** Whether an entry writes the deck. */
  holds(entry: GameEvent): boolean;
  /** The cards in it. */
  cards(state: State): number[];
}

/** The kit's: a global named `deck`, or `stock` in gin rummy. */
export const KIT_DECK: Deck = {
  holds: (entry) => entry.t === 'global' && (entry.field === 'deck' || entry.field === 'stock'),
  cards: (state) => (state.game.deck ?? state.game.stock ?? []) as number[],
};

const IN_SIDE: Deck = {
  holds: (entry) => entry.t === 'set' && entry.field === 'deck',
  cards: (state) => Object.values(state.entities).flatMap((entity) => (entity.fields.deck ?? []) as number[]),
};

export const DECK_VARIANTS: { name: string; deck: Deck; holder: string; files(files: Record<string, string>): Record<string, string> }[] = [
  {
    // No player has a chair below 0, so the expression is false for every one.
    name: 'a deck hidden by an expression', deck: KIT_DECK, holder: 'game.deck',
    files: (files) => change(files, [NO_PATTERN, global('"viewer.chair < 0"'), procedures(`  shuffle:\n    do:\n      - set: { game.deck: "range(52)" }\n${DRAW}`)]),
  },
  {
    name: 'a deck refilled card by card', deck: KIT_DECK, holder: 'game.deck',
    files: (files) => change(files, [NO_PATTERN, global('false'), procedures(`  shuffle:
    do:
      - set: { game.deck: "range(0)" }
      - each: c
        in: range(52)
        do:
          - set: { game.deck: "game.deck + [c]" }
${DRAW}`)]),
  },
  {
    name: 'a deck kept in an entity’s field', deck: IN_SIDE, holder: 'ns.deck',
    files: (files) => change(files, [
      NO_PATTERN,
      ['      bags: { type: int, default: 0, public: true }\n', '      bags: { type: int, default: 0, public: true }\n      deck: { type: list<int>, default: [], visible: false }\n'],
      procedures(`  shuffle:
    do:
      - let: { keeper: "all.side[0]" }
      - set: { keeper.deck: "range(52)" }
  draw:
    returns: { card: int }
    do:
      - let: { keeper: "all.side[0]" }
      - roll: { as: pick, d: "keeper.deck.size()" }
      - let: { card: "keeper.deck[pick - 1]" }
      - set: { keeper.deck: "keeper.deck.filter(c, c != card)" }
`),
    ]),
  },
  {
    // The signal comes between the roll and the write that takes the card out.
    name: 'a draw that says so before it writes', deck: KIT_DECK, holder: 'game.deck',
    files: (files) => change(files, [NO_PATTERN, global('false'), ['\nsignals:\n', '\nsignals:\n  card.drawn: { params: {} }\n'], procedures(`  shuffle:
    do:
      - set: { game.deck: "range(52)" }
  draw:
    returns: { card: int }
    do:
      - roll: { as: pick, d: "game.deck.size()" }
      - let: { card: "game.deck[pick - 1]" }
      - emit: card.drawn
      - set: { game.deck: "game.deck.filter(c, c != card)" }
`)]),
  },
];

/** Spades with a hidden global that takes each finished trick whole. Nothing is dealt from it. */
export const trickPile = (files: Record<string, string>): Record<string, string> => change(files, [
  ['\nglobals:\n', '\nglobals:\n  pile: { type: list<int>, default: [], visible: false }\n'],
  ['          - emit: trick.won\n', '          - set: { game.pile: "game.pile + cards" }\n          - emit: trick.won\n'],
]);

/** Spades whose players keep what they were told of a hand's tricks into the next hand. */
export const keepTricks = (files: Record<string, string>): Record<string, string> => change(files, [
  ['          - withdraw: { to: player, report: trick }\n          - forget: { to: player, report: trick }\n', ''],
]);

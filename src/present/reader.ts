// Readers: an instrument's bindings (`count`, `cards`, `at`, `dim`) are CEL,
// checked with `compileExpression` like any rule and evaluated on the state
// at the cursor (S18). They read facts and give an instrument no rules. One
// that can't be worked out for a state reads as null, which is unknown, and is
// noted: a look never takes the page down (`docs/board.md`).

import { CompileError, RuleError, compileExpression, type State, type Value } from '../core.ts';
import type { CheckContext, Expr, Reader } from './types.ts';
import { hiddenField, hiddenGlobal, seenBy } from './view.ts';

interface Options {
  /** The kind the instrument is `of`: the expression sees one entity of it as `self`. */
  of?: string;
  /** The type the value must have, in the format's notation. */
  expect?: string | string[];
  /** Further variables, by type. */
  vars?: Record<string, string>;
}

/**
 * Compiles a binding, or reports why not and returns undefined. A plain read
 * of a stored field (`self.pos`, `game.board`) skips CEL when it is
 * evaluated, which is most of what a board draws at every cursor move.
 */
export function reader(ctx: CheckContext, source: Expr, path: string, options: Options = {}): { read: Reader; type: string } | undefined {
  const vars = { ...(options.of ? { self: options.of } : {}), ...options.vars };
  const wanted = options.expect === undefined ? [undefined] : Array.isArray(options.expect) ? options.expect : [options.expect];
  let expression;
  let refusal: CompileError | undefined;
  for (const expect of wanted) {
    try {
      expression = compileExpression(ctx.registry, source, { vars, expect });
      break;
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      refusal ??= error;
    }
  }
  if (!expression) {
    for (const issue of refusal!.issues) ctx.issue(path, issue.message);
    return undefined;
  }
  const { scenario } = ctx;
  const text = String(source).trim();
  const own = /^(!?)self\.([A-Za-z_]\w*)$/.exec(text);
  if (own && options.of && ctx.registry.kinds.get(options.of)?.fields.has(own[2])) {
    const [, not, field] = own;
    const read: Reader = (state, id) => {
      const value = state.entities[id!]?.fields[field] ?? null;
      // Unknown stays unknown: its negation is not true.
      return not && value !== null ? !value : value;
    };
    read.hidden = (state, id) => hiddenField(state, id!, field);
    return { type: expression.type, read };
  }
  const global = /^game\.([A-Za-z_]\w*)$/.exec(text);
  if (global && ctx.registry.globals.has(global[1])) {
    const read: Reader = (state) => state.game[global[1]] ?? null;
    read.hidden = (state) => hiddenGlobal(state, global[1]);
    return { type: expression.type, read };
  }

  // Anything else is evaluated, once per state and entity. For a view, core
  // evaluates it on the truth as the agent would, and refuses what it can't see.
  let seen: State | undefined;
  let held = new Map<string, { value: Value; hidden?: true }>();
  const evaluate = (state: State, id: string | undefined, given: Record<string, unknown> | undefined) => {
    if (seen !== state) {
      seen = state;
      held = new Map();
    }
    const key = given ? `${id}|${JSON.stringify(given)}` : id ?? '';
    let found = held.get(key);
    if (!found) {
      const view = seenBy(state);
      found = { value: null };
      try {
        found.value = expression.evaluate(view?.truth ?? state, scenario, { vars: { ...(options.of ? { self: id } : {}), ...given }, ...(view ? { viewer: view.agent } : {}) });
      } catch (error) {
        if (view && error instanceof RuleError && error.code === 'hidden') found.hidden = true;
        // It may be the state's doing or the expression's; an entity that is gone is neither.
        // A look at what one agent knows says nothing about the look, and notes nothing.
        else if (!view && (id === undefined || state.entities[id])) ctx.failed?.(path, (error as Error).message, state);
      }
      held.set(key, found);
    }
    return found;
  };
  const read: Reader = (state, id, given) => evaluate(state, id, given).value;
  read.hidden = (state, id, given) => evaluate(state, id, given).hidden === true;
  return { type: expression.type, read };
}

/** The stored field or global a binding reads directly, when it is one: `self.hole` is `{ field: 'hole' }`. */
export function boundField(source: Expr | undefined): { field: string } | { global: string } | undefined {
  const text = String(source ?? '').trim();
  const own = /^self\.([A-Za-z_]\w*)$/.exec(text);
  if (own) return { field: own[1] };
  const global = /^game\.([A-Za-z_]\w*)$/.exec(text);
  return global ? { global: global[1] } : undefined;
}

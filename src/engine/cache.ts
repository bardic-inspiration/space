// What a thread holds compiled: the rules of the last few rulesets, by their
// hash, and the last few variants loaded against them, by variant hash. A
// variant goes when its rules do, so no more registries are kept here than
// the thread asks for: two on the page and in the session worker, and one in
// a batch worker, where a large registry slows the matches of a small one.

import { compileRules, loadInput, type Compiled, type Rules, type RunInput } from './input.ts';

/** How many loaded variants a thread keeps. */
export const HELD = 4;
/** How many compiled rules the page and the session worker keep. */
export const RULES = 2;

export interface Run {
  /** The variant hash. */
  hash: string;
  /** The hash of the documents its rules are compiled from. */
  rules: string;
  input: RunInput;
}

export class CompiledCache {
  private readonly rules = new Map<string, Rules>();
  private readonly held = new Map<string, { rules: string; compiled: Compiled }>();
  private readonly keep: number;
  private readonly keepsRules: number;
  /** Keeps the last `keep` variants, of the last `rules` rulesets. */
  constructor(keep: number, rules: number = RULES) {
    this.keep = keep;
    this.keepsRules = rules;
  }

  has(hash: string): boolean {
    return this.held.has(hash);
  }

  hasRules(rules: string): boolean {
    return this.rules.has(rules);
  }

  /** The compiled input for a hash; compiles what of `input` is not held. Throws core's `CompileError`. */
  get({ hash, rules: named, input }: Pick<Run, 'hash' | 'rules'> & { input?: RunInput }): Compiled {
    let entry = this.held.get(hash);
    if (entry) this.held.delete(hash);
    else {
      if (!input) throw new Error(`no input was given for variant ${hash}`);
      const rules = this.rules.get(named) ?? compileRules(input);
      this.keepRules(named, rules);
      entry = { rules: named, compiled: loadInput(rules, input) };
    }
    this.keepRules(entry.rules, this.rules.get(entry.rules)!);
    this.held.set(hash, entry);
    while (this.held.size > this.keep) this.held.delete(this.held.keys().next().value!);
    return entry.compiled;
  }

  /** Marks rules as the latest used, and drops the oldest past what is kept, with the variants loaded against them. */
  private keepRules(named: string, rules: Rules): void {
    this.rules.delete(named);
    this.rules.set(named, rules);
    while (this.rules.size > this.keepsRules) {
      const oldest = this.rules.keys().next().value!;
      this.rules.delete(oldest);
      for (const [hash, entry] of this.held) if (entry.rules === oldest) this.held.delete(hash);
    }
  }
}

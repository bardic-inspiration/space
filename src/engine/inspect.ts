// What is told of a decision when it is asked about (`docs/inspecting.md`):
// one intent's explanation without its host calls, the calls behind one thing
// drawn, how a score comes of its parts, and why an amount is refused. Plain
// functions, shared by the session worker and the page.

import { isStepAligned, type Candidate, type Explanation, type GateResult, type HostCall, type RangeSpec, type ScoreParts, type Value } from '../core.ts';

/** The most candidates one answer lists. */
export const LISTED = 200;

export interface GateAnswer {
  source: string;
  result: 'pass' | 'fail' | 'error';
  error?: string;
  /** How many host calls the gate made. */
  calls: number;
}

export interface CandidateAnswer {
  params: Record<string, Value>;
  ranges?: Record<string, RangeSpec>;
  legal: boolean;
  gates: GateAnswer[];
}

export interface DomainAnswer {
  param: string;
  given: Record<string, Value>;
  size: number;
  /** How many host calls the domain made. */
  calls: number;
}

export interface IntentAnswer {
  intent: string;
  domains: DomainAnswer[];
  /** The first `LISTED`, legal ones first. */
  candidates: CandidateAnswer[];
  /** How many candidates are legal, and how many are not, listed or not. */
  legal: number;
  illegal: number;
}

/** What to draw of an intent: a domain, or a candidate as `IntentAnswer` lists it, or one of its gates. */
export type CallsAt = { domain: number } | { candidate: number; gate?: number };

/** The order candidates are listed in: legal ones first, each half as core gives it. */
export const legalFirst = <T extends { legal: boolean }>(candidates: T[]): T[] =>
  [...candidates.filter((candidate) => candidate.legal), ...candidates.filter((candidate) => !candidate.legal)];

const gateAnswer = ({ source, result, error, calls }: GateResult): GateAnswer =>
  ({ source, result: result as GateAnswer['result'], ...(error === undefined ? {} : { error }), calls: calls.length });

const candidateAnswer = ({ params, ranges, legal, gates }: Candidate): CandidateAnswer =>
  ({ params, ...(ranges ? { ranges } : {}), legal, gates: gates.map(gateAnswer) });

/** One intent of an explanation, without its host calls; null when the decision doesn't offer the intent. */
export function answerOf(explanation: Explanation, intent: string): IntentAnswer | null {
  const found = explanation.intents.find((held) => held.intent === intent);
  if (!found) return null;
  const legal = found.candidates.filter((candidate) => candidate.legal).length;
  return {
    intent,
    domains: found.domains.map(({ param, given, size, calls }) => ({ param, given, size, calls: calls.length })),
    candidates: legalFirst(found.candidates).slice(0, LISTED).map(candidateAnswer),
    legal,
    illegal: found.candidates.length - legal,
  };
}

/** The host calls behind one domain, candidate or gate of an intent. */
export function callsAt(explanation: Explanation, intent: string, at: CallsAt): HostCall[] {
  const found = explanation.intents.find((held) => held.intent === intent);
  if (!found) return [];
  if ('domain' in at) return found.domains[at.domain]?.calls ?? [];
  const gates = legalFirst(found.candidates)[at.candidate]?.gates ?? [];
  return at.gate === undefined ? gates.flatMap((gate) => gate.calls) : gates[at.gate]?.calls ?? [];
}

/** The score an option's parts give. */
export function scoreOf({ combine, terms, goals }: Pick<ScoreParts, 'combine' | 'terms' | 'goals'>): number {
  let value: number;
  if (combine === 'product') {
    const total = terms.reduce((sum, term) => sum + term.weight, 0);
    // A term at nothing vetoes. Its contribution is counted from 1e-6, so the value is worked from the curve.
    value = total === 0 || terms.some((term) => term.curved === 0 && term.weight > 0) ? 0
      : terms.reduce((product, term) => product * term.curved ** (term.weight / total), 1);
  } else value = terms.reduce((sum, term) => sum + term.contribution, 0);
  return goals.reduce((score, goal) => (goal.active ? score * goal.factor : score), value);
}

/** Why a value can't be chosen in a range, or null when it can, as core has it. */
export function refusalOf(value: number, range: RangeSpec): string | null {
  if (!Number.isFinite(value)) return 'needs a number';
  if (value < range.min) return `is below ${range.min}`;
  if (value > range.max) return `is above ${range.max}`;
  if (range.type === 'int' && !Number.isInteger(value)) return 'must be a whole number';
  if (!isStepAligned(value, range)) return `goes in steps of ${range.step} from ${range.min}`;
  return null;
}

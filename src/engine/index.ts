// The engine: all a host imports to play, inspect and measure. The Studio
// takes these from here, and so does the installed package, where this file
// is `@bardic-inspiration/space/engine` (`docs/package.md`). Every other
// module of the engine, and the messages to its workers, are private.
//
// Nothing reachable from here is React, Three.js, an editor, an example or a
// ruleset's data, and nothing reads a file.

export { makeRun, rulesHash, variantHash, compileRules, loadInput, compileInput } from './input.ts';
export type { RunInput, Run, Rules, Compiled } from './input.ts';
export { SessionClient, BatchPool, InputErrors, Cancelled, Incompatible } from './client.ts';
export type { BatchHandle, BatchResult, EngineWorker } from './client.ts';
export type { MatchEvidence } from './evidence.ts';
export { choiceOf } from './session.ts';
export type { Choice, DecisionInfo, ForkSteps } from './session.ts';
export type { CallsAt, CandidateAnswer, DomainAnswer, GateAnswer, IntentAnswer } from './inspect.ts';
export type { Issue } from './protocol.ts';
export { StateCache, decisionsOf } from '../log/cursor.ts';
export { compileMetrics, measure, runJob, failed } from '../analyze/metrics.ts';
export type { BatchRecord, CompiledMetrics, FailedRecord, Measured, MetricDoc, MetricValue, MetricsDoc } from '../analyze/metrics.ts';
export { hashLog, CORE_COMMIT } from '../core.ts';
export type {
  Authored, Behaviors, ContentLibrary, ExportDoc, GameEvent, HostCall, MatchRecord, Option, RangeSpec, Registry, Scenario, ScoreParts, Seat, State, Value,
} from '../core.ts';

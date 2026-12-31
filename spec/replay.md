# Preparing and checking a session

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · `src/engine/` and `src/log/cursor.ts` · extend [Inspecting a match](../docs/inspecting.md) and `docs/workers.md`.

## From input to a decision

The host selects documents in Core load order and passes the kit, ruleset, modules, extensions, behaviors, content, scenario, maps and bindings as [RunInput](../src/engine/input.ts). The seed travels separately. `SessionClient.prepare(run)` compiles rules, loads the scenario and checks seat bindings in the worker. It returns `Promise<{ initial: State, setupCount: number }>`. The state is the fold of the scenario's setup writes and the count is their length. No decision has been made. Only structured-cloneable data crosses the worker boundary. A registry, seat driver or live match stays in the thread that owns it.

`play(run, seed)` returns a completed match. The shared public client uses these types for both play and branch results.

```ts
type MatchEvidence = {
  core: string
  variant: string
  record: MatchRecord
  log: GameEvent[]
}
type SessionResult = Promise<MatchEvidence>
```

`core` is the full pinned commit and `variant` is the run hash. The metadata is outside the Core record. The UI can show the state after exactly `n` events with `new StateCache(log).at(n)`. The setup boundary includes the leading seed, so it is `1 + setupCount`. `decisionsOf(log)` supplies zero-based event indices. Inspect the state immediately before a decision at its index.

## What a host can trust

The public session operations take `(run, evidence)` followed by the arguments below. They verify the Core commit, variant, ruleset/version, scenario, seed and actual `hashLog(log)` against the evidence before using snapshots or explanations. Verify an imported log through Core before accepting it. Keep verified evidence immutable and memoize only for that exact input. Core's log hash omits the Core revision and cannot on its own establish compatibility.

| Operation | Additional arguments | Answer |
|---|---|---|
| `replay` | none | `{ok: true}` or `{ok: false, error: string}` with the first incompatibility or replay refusal |
| `decision` | `seq`, optional seat bindings | `DecisionInfo` with legal choices, ranges and scores |
| `explain` | `seq, intent` | `IntentAnswer` or null for an unknown intent |
| `calls` | `seq, intent, at: CallsAt` | `HostCall[]` for that part of the explanation |
| `branch` | `seq, steps: ForkSteps`, optional seat bindings | A separate result. The parent stays unchanged. |

Each answer is asynchronous. Inspection and branching reject incompatible evidence and a non-decision index with an actionable error. A repeated choice with the recorded range values reproduces the log. A legal alternative preserves the prefix and has its own verifiable result. Retain the parent and steps for a fork. Never relabel a rerun as the old match. Include a case where two variants happen to yield the same log.

## Results and failures

`BatchPool.run(run, seeds, metrics, onRecord?)` evaluates metrics in the worker. Each successful `BatchRecord` extends the Core record with the variant, metrics, cells and any metric errors. Compare the underlying Core record bytes with a fresh session for the same seed. A per-seed failure carries its error and no fabricated outcome. Opening a successful row reruns its captured inputs and seed, then compares the resulting hash. A missing input or mismatch leaves the row readable with replay unavailable.

A compilation or loading refusal rejects with `InputErrors.issues`, retaining each Core path, message and code when supplied. Library translates those paths to its source fields. Keep invalid metrics distinct from rejected input, cancellation and worker transport failures. Hidden state in a raw log is for the local tester. The host keeps it out of telemetry and driver inputs. Studio's **View as** continues to use the selected agent's view.

**Design choice.** Keep the worker messages internal. Studio consumes the checked operations, and an independent host needs neither Studio state nor knowledge of request IDs.

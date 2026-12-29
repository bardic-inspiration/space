# Stopping worker requests

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · `src/engine/client.ts` · document in `docs/workers.md`.

A host can leave a page, switch profile or change its draft while Core is running. Each request belongs to one client and one generation of its worker. A late reply, error or request for an evicted input can affect only its own pending request. A transport failure rejects affected promises once, clears the worker's known hashes and lets the next request start cleanly.

- **Session.** `SessionClient.cancelPlay(): void` stops the current play without exposing a message ID. A newer play supersedes it. The old promise rejects with `Cancelled`. If the worker is busy in synchronous code, termination interrupts it. Any other request lost with that worker also settles explicitly. A subsequent play succeeds.
- **Batch.** `new BatchPool(1)` supports Library's initial one-worker budget. The existing configurable pool dispatches at most one job per worker. Accept distinct string seeds, reject duplicates before dispatch, and finish an empty list immediately. A busy pool refuses a concurrent batch. Progress counts each completed seed once. `BatchHandle.cancel()` stops dispatch and active work. Its `done` resolves once with `{ cancelled: true, records }` in requested order, only for results already delivered. A fresh batch can start as soon as it settles.
- **Disposal.** `dispose()` is idempotent. It terminates workers, detaches handlers, clears cached inputs and settles pending work as cancelled. A disposed client rejects new work. A new instance shares no state with it.

**Design choice.** Stop active work because a queued cancel message cannot interrupt synchronous simulation. Keep a worker factory for recreation and testing. Deterministic tests deliver late successes, failures and `need-input` messages deliberately. No timing assumption decides the winner.

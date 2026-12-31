# Studio batch history

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · [plan #25, phase 1](https://github.com/bardic-inspiration/space/issues/25) · extend Analyze in [The studio](../docs/studio.md).

**Run** always starts a new batch. Even two runs of the same range and variant remain independently selectable after reopening a folder. The list distinguishes them by variant, short run ID, UTC start time (`ran`), inclusive range, recorded count, failures and status. A partial run has fewer distinct recorded seeds than requested. Selecting runs compares their summaries and heatmaps by path. A successful row opens that seed only after checking its variant and regenerated log hash. A failed row exposes its error.

## Files and identity

A new run uses `studio/batches/<ruleset>/<variant>/run-<uuid>/`. The path is the run ID. Allocate it once using `crypto.randomUUID()`, retry a collision and never overwrite an existing directory for a new run. Its siblings include any legacy `<hash>/` directory. Each holds the same format-1 `batch.yaml` and seed-ordered `records.jsonl` described in [batches.ts](../src/analyze/batches.ts). The clock and UUID stay out of records and simulation hashes. A missing legacy time reads as unknown.

**Design choice.** Separate the directory name from the variant hash because changing metrics or the seed range must never destroy earlier evidence. Keep the file schemas and existing read path. The in-memory examples still last only for the page. Library manages its own local history.

## Resume and delete

- Cancel keeps completed records and the original range, including a cancelled run with zero results. **Resume** targets one partial run, even with an identical sibling. Recheck the variant, Core commit, metrics digest and range at the time of the action. Submit only missing seeds. A recorded failure counts as a result. Keep earlier lines and merge in seed order without duplicates.
- Stale, malformed or duplicate records, a missing variant or mismatched provenance disable resume and give a reason. Keep readable results and identify stale comparisons. Never attach old evidence to current inputs or draw a stale heatmap over another map. An explicit fresh run leaves every sibling untouched.
- **Delete** names the run and asks for confirmation. Declining changes nothing. Confirming removes only the selected run directory, clears its selection and heatmap and survives reload. Refuse a busy run, an unrecognized path or any ancestor of another run. Show write failures and never report an unsaved change as durable.

Tests reopen a project after running the same range twice and another range once, after cancelling and resuming one run, and after deleting one of a mix of legacy and new runs. Verify the untouched siblings byte for byte.

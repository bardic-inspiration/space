# Run identity

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · `src/engine/input.ts` · extend [Compiled once](../docs/inspecting.md#compiled-once).

`makeRun(input: RunInput): Promise<Run>` constructs the immutable run shared by the clients. `Run` carries `{ input, rules, hash }`. The host supplies plain data, keeps it unchanged for the lifetime of the run and replaces edited documents. Space computes both keys. Hosts do not supply trusted cache keys.

| Key | What it identifies |
|---|---|
| `rulesHash(input)` | Kit, ruleset and ordered modules, extensions, behaviors and content. For each content document include both its canonical digest and the ordered IDs from `Object.keys(doc.entries)` when present. |
| `variantHash(input)` | The same rules inputs plus Core commit, scenario (including limits), maps keyed by ID, seat bindings and any character exports. |
| `record.logHash` | Core's value for the actual event sequence of one match. |
| Metrics digest | Definitions used to interpret a batch. Changing them invalidates comparisons and resume independently of play. |

**Design choice.** Core loads shared content in entry order. Sorting every object key for a digest alone can make two different inputs reuse one compiled registry. Preserve ordered IDs alongside the canonical content hash. A missing or invalid entries map still reaches Core for validation. Keep the existing digest algorithm, immutable document cache and array order. Cloned inputs agree with a cold calculation. Changing map dictionary insertion order alone is immaterial.

A scenario, map or binding edit reloads the variant but reuses rules. A content edit or meaningful reorder invalidates both keys. Seeds, run IDs, times, metrics, presentation and source locations enter neither. Existing records whose variant digest differs remain readable and marked stale. Do not silently rewrite old hashes. Distinguish this identity change from pre-parsing the same YAML, which by itself changes no hashes.

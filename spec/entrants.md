# Character entrants

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · [Space #88](https://github.com/bardic-inspiration/space/issues/88) · update [The project](../docs/project.md) and [Compiled once](../docs/inspecting.md#compiled-once).

A character enters a scenario through a named Core slot. The engine entry exports Core's `ExportDoc` type. `RunInput` has one optional field, `entrants?: Record<string, ExportDoc>`. Each value is the complete result of [Core's exportEntities](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/src/runtime/export.ts), including export metadata, entities, links and build steps. The host passes plain documents. Space never reconstructs a character from a sheet.

`loadInput` supplies `{ maps: input.maps, content, entrants: input.entrants }` to `loadScenario` in every context. Core replays the build and checks the slot before seat binding. Preserve its diagnostic paths for missing or extra slots, unavailable rules, an incompatible export or forged fields and links. No invalid input may reuse a successful result or start a batch as an ordinary loss.

**Design choice.** Keep entrants out of `rulesHash` because only loading the scenario uses them. In the variant digest, include all supplied slot names in Core's default string sort order paired with the canonical digest of each complete export. Preserve arrays in order, including steps and entity lists. Omit the component for absent or empty entrants. Object insertion order alone cannot change the variant. Changing a proof, an entity or a slot assignment changes it. Never drop unknown slots before checking the cache.

The page, session and batch workers receive the same run on an initial load and on a cache miss. An entrant change invalidates loaded variants, cached decisions, explanations, snapshots and resume eligibility for the changed input. An old match remains inspectable with its original inputs. Core may replay a self-contained log without its export, so Space separately checks the evidence against the requested variant.

Use a legal build from the pinned Core fixtures with its gear. Compare the setup state, session and one-seed batch records, rewind, inspect and branch in a fresh worker. Repeat after eviction. Reject a changed field with unchanged proof even after a valid run. [Library #1040](https://github.com/bardic-inspiration/ttrpg-library/issues/1040) owns Ilyana's choices, building the export and checking the sheet.

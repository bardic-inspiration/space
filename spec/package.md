# The installable engine

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · [Space #86](https://github.com/bardic-inspiration/space/issues/86) · document in `docs/package.md` and [The project](../docs/project.md#core).

## One implementation, two hosts

Studio and the independent test host import the same boundary. `npm run pack:space` builds a versioned, private ESM tarball under `dist/package/` from a clean checkout. It contains portable declarations, JavaScript, module workers, their chunks, license files and a manifest. Keep Studio's own private package and site build intact. A clean consumer installs the tarball by path and lockfile integrity. No registry publication, remote script or source checkout is required.

| Import | Public surface |
|---|---|
| `@bardic-inspiration/space/engine` | `makeRun`, `rulesHash`, `variantHash`, `compileRules`, `loadInput`, `compileInput`, `SessionClient`, `BatchPool`, `InputErrors`, `Cancelled`, `StateCache`, `decisionsOf`, `choiceOf`, `compileMetrics`, `measure`, `runJob`, `failed`, `hashLog`, `CORE_COMMIT` |
| Types from `/engine` | `RunInput`, `Run`, `Rules`, `Compiled`, `MatchEvidence`, `State`, `GameEvent`, `MatchRecord`, `DecisionInfo`, `ForkSteps`, `IntentAnswer`, `CallsAt`, `HostCall`, `MetricsDoc`, `BatchRecord`, `BatchHandle`, `Issue` and referenced public types |
| `@bardic-inspiration/space/manifest` | `manifest: { version: string, spaceCommit: string, coreCommit: string, coreFormat: number }` with the package version and full source SHAs |
| `@bardic-inspiration/space/board` | Optional lazy board entry, separately specified. Loading the engine never imports it. |

Keep the engine imports explicit. The Studio uses this same source entry for the public operations. Implementation modules and worker protocol stay private. Resolve `core/*`, the commit constant and worker asset URLs in the package build. Consumers need no Vite alias, global define, source transpilation or file API. Node 22 can import, compile and run a seed without a DOM. Worker creation happens on client use in the browser. Share one Core runtime per realm, including when the board opens. The engine import graph excludes React, Three.js, editors, Studio examples and ruleset data.

**Design choice.** A tarball tests what the host actually installs and allows a pin without publishing. The host checks the manifest against its own pinned ruleset version and ordered asset digests before starting. A mismatch is visible and stops play. The package carries Space and bundled dependency licenses. The site keeps Core's notices. A consumer shipping 5e material includes the applicable [SRD 5.2.1 notice](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/NOTICE.md).

## A second consumer

`npm run test:consumer` installs the packed artifact into a separate Vite fixture outside the checkout, typechecks imports, builds for `/library/playtest/` and serves that path in Chromium. It supplies only the required 5e data as plain values, following [Library #1031](https://github.com/bardic-inspiration/ttrpg-library/issues/1031). Its controls load the engine on demand. Assert no worker or data fetch before opt-in, no requests escaping the base, no React or Studio files and no board chunk on the simulation path. Verify both workers load in production.

Use seed 1 of `worg-vs-scout` and vertical `gatehouse`. Compare Node, session, batch and replay with Core's records. Verify setup, decision, end, rewind, same-choice branch and an alternate legal choice. Cancel and reuse the pool. Surface a bad binding and a missing worker asset without leaving pending promises. A second run with changed content cannot receive the old registry. Document install, base path, worker and security-policy requirements for [Library #1032](https://github.com/bardic-inspiration/ttrpg-library/issues/1032).

# The engine as a package

How a site that is not the Studio installs the engine, what it imports, and what it has to serve. The clients themselves are in [Workers](workers.md), and what names a run is in [Compiled once](inspecting.md#compiled-once).

## One implementation, two hosts

[`src/engine/index.ts`](../src/engine/index.ts) is the engine's entry. The Studio takes the engine's operations from it, and the package is that same file built. Every other module of the engine, and the messages to its workers, are private: `tests/entry.test.ts` fails when a file of the Studio reaches behind the entry for something the entry offers.

| Import | What it gives |
|---|---|
| `@bardic-inspiration/space/engine` | `makeRun`, `rulesHash`, `variantHash`, `compileRules`, `loadInput`, `compileInput`, `SessionClient`, `BatchPool`, `InputErrors`, `Cancelled`, `Incompatible`, `StateCache`, `decisionsOf`, `choiceOf`, `compileMetrics`, `measure`, `runJob`, `failed`, `hashLog`, `CORE_COMMIT`, and the types they take and give, `EngineWorker` among them |
| `@bardic-inspiration/space/manifest` | `manifest: { version, spaceCommit, coreCommit, coreFormat }`: the package's version, the full Space and core commits, and the format of the documents core reads. The module imports nothing. |
| `@bardic-inspiration/space/board` | Kept for the lazy board, which is not built. The packaging refuses the name to anything else. |

The engine reaches no React, Three.js, editor, YAML, example or ruleset data, and reads no file. A host hands it documents as plain values. Core and the two packages core needs are bundled, once, in a chunk the entries and both workers share, so the package has no dependencies and a host needs no alias, no global and no build step for it.

## Packing

`npm run pack:space` builds `dist/package/space/` and packs it to `dist/package/bardic-inspiration-space-<version>.tgz`. Nothing is published, and the package is marked private so that it can't be. `dist/package/release.json` says what was built: the version, both commits, the tarball's integrity, the Studio modules that went in and the packages bundled. None of it is committed.

The version is the Studio's, from `package.json`. `spaceCommit` is the commit checked out, with `-dirty` after it when the checkout holds changes no commit has. The same commit packs to the same integrity.

The tarball holds JavaScript modules, the two module workers as files of their own, their declarations, Space's license and the license of each bundled package under `licenses/`. Core's notices are not in it: they go with the rulesets, which a host brings itself.

## Installing

```sh
npm install ./bardic-inspiration-space-0.1.0.tgz
```

The lockfile then holds the tarball's path and its integrity, and `npm ci` refuses any other file. A host keeps the tarball where its lockfile says.

```ts
import { manifest } from '@bardic-inspiration/space/manifest';

// The pair this site pinned. A package that differs is refused where the tester sees it, and nothing is played.
const pinned = { coreCommit: 'd9de106239b048b525c7217ceea5d114017ab8b7', coreFormat: 4 };

async function start() {
  const differs = (['coreCommit', 'coreFormat'] as const).filter((field) => manifest[field] !== pinned[field]);
  if (differs.length > 0) throw new Error(`the engine is not the one pinned: ${differs.join(', ')}`);

  const { makeRun, SessionClient, decisionsOf } = await import('@bardic-inspiration/space/engine');
  const run = await makeRun(input);            // the host's documents, in the order core loads them
  const session = new SessionClient();         // no worker yet: one is made at the first request
  const evidence = await session.play(run, 1);
  console.log(evidence.record.logHash, decisionsOf(evidence.log).length);
}
```

The manifest is four values and imports nothing, so a page that imports it at the top carries none of the engine and none of core for it. The engine arrives with the `import()`, when the tester starts.

The host also checks its own data before it starts: the ruleset version it pinned against the one each ruleset document holds, and a digest of each document in order. The manifest says nothing of the data, which is the host's.

Node 22 imports the engine with no DOM. `compileInput(run.input)` and `runJob(compiled, run.hash, seed, null)` play a seed there. The declarations name nothing of the DOM, so a host typechecks them with `"lib": ["ES2023"]` alone. The two clients make a `Worker` unless they are given a function that makes an `EngineWorker`, so as they stand they are for a browser.

## What a host serves

- **A bundler that follows `new URL('./file.js', import.meta.url)`.** That is how the clients name their workers, and Vite needs no setting for it. Each worker is built as a file of the host's own, beside its other assets, so a site under a base path such as `/library/playtest/` serves them from under that base. The engine asks for nothing outside it.
- **Module workers from the page's own origin.** A content security policy needs `script-src 'self'` and `worker-src 'self'`. Nothing is evaluated from a string, so it needs no `unsafe-eval`, and no `blob:`.
- **Loading on demand.** Importing the entry starts no worker and fetches nothing. A host that imports it with `import()` loads none of it, core included, until then. A worker is fetched when its client is first asked for something.
- **One core for each realm.** The page has one copy and each worker has one, since a worker shares no module with its page.
- **A worker that can't be loaded** rejects what was asked of it with "the session worker failed" or "the batch worker failed", and the next request makes another.
- **The notices of the rulesets it ships.** A site that ships 5e material shows the [SRD 5.2.1 notice](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/NOTICE.md).

## The second host

`npm run test:consumer` proves the tarball in a host that is not the Studio. It needs `npm run pack:space` first, and `npm run validate` runs both.

[`tests/consumer/fixture/`](../tests/consumer/fixture) is a small Vite site with no framework. The test copies it to a folder outside the checkout and installs the tarball there by path, then from the lockfile alone. Its page is the example above: the manifest imported at the top, and the engine on starting. The test typechecks the site with no alias, with the package's declarations checked too, typechecks a Node script of it with no DOM library, and builds it for `/library/playtest/`. Its data is core's own 5e documents as plain values: the inputs of `worg-vs-scout` and `gatehouse`, with a digest of each, and the ruleset version, in the site's pin.

It then plays seed 1 of both in Node, and drives the built page in Chromium under a policy of `script-src 'self'; worker-src 'self'`:

- Before the tester starts, the page has fetched one small script, which holds the manifest and nothing of core, and no engine, data or worker. Nothing is asked for outside the base.
- Core's record of each match is the same bytes from core's own file, Node, the session worker and a batch worker: 584 entries, 29 decisions and `4082cf84` for Worg vs Scout, and 2,149, 84 and `2f705e33` for the Gatehouse.
- The log folds at setup, at a decision and at its end. The same choice made again gives the parent's log, another gives a match of its own, and the parent is unchanged and still replays.
- An altered log and a match of another variant are refused by name. A bad binding arrives as core's issue. A cancelled batch and a cancelled play settle once and the clients play again. Changed content plays under rules of its own, and the first run still under its.
- A missing worker file, a package that is not the pinned one, data of another ruleset version and a data file that was changed are each said on the page, and nothing is played.
- A seed asked as `1` and as `'1'` is refused as asked twice, and a batch whose `onRecord` throws rejects and leaves the pool free.

`SPACE_CONSUMER_KEEP=1 npm run test:consumer` leaves the built host in place and prints where.

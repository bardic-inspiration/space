# The project

What Space reads, where core comes from, and what a variant of a ruleset is given to play.

## Core

Core is an npm dependency on GitHub's tarball of one commit, named in full in `package.json`. `npm ci` alone installs it, with its source, rulesets, pattern kit and recorded matches. The npm package leaves those out, and so would a git dependency.

`core/*` means the package's own folder, past its closed `exports`: `paths` in `tsconfig.json` and `resolve.alias` in `vite.config.ts` say so. `src/core.ts` is the one door to it for `src/`, core's internals included. Tests may import core directly.

The commit in the dependency's URL is part of every variant hash, so a new core marks batches stale. If GitHub ever repacks the tarball, `npm ci` fails on the lockfile's `integrity`, and reinstalling core mends it.

Core reads one format of its documents, 4. It refuses each document in an older one by name, and Space shows that. Nothing is migrated.

## What a ruleset's folder holds

`ruleset.yaml`, and beside it `modules/`, `extensions/`, `behaviors/`, `content/`, `maps/` and `scenarios/`. A variant under `studio/variants/<ruleset>/<id>/` may shadow any of them with a file at the same path under its `files/`. The Files tab lists them all.

A variant is given:

- **Modules:** those the ruleset lists, in its order.
- **Extensions:** those the variant lists.
- **Behavior sets:** those the variant lists, in its order. A variant that lists none gets `default`, and then every other set by name, as core's own loader does. A set that names `extensions` it needs is left out of these unless the variant has them all.
- **Content:** every content document, by file name, with the same rule for `extensions`.

The order matters: the same sets in another order can play another match.

## Where an error is shown

Each of core's errors is placed on a file and a line. Core checks the rules as merged, so Space works out which document wrote the part it names: the ruleset, a module, an extension or a behavior set. What a pattern added has no line of its own, and its error is shown at the `uses` that brought the pattern in, in the document that has that `uses`. In a ruleset with no modules, core names a menu's bad entry by the menu alone, so its error is shown on the ruleset's menu, whichever document wrote the entry.

# The project

What Space reads, where core comes from, and what a variant of a ruleset is given to play.

## Core

Core is an npm dependency on GitHub's tarball of one commit, named in full in `package.json`. `npm ci` alone installs it, with its source, rulesets, pattern kit and recorded matches. The npm package leaves those out, and so would a git dependency.

`core/*` means the package's own folder, past its closed `exports`: `paths` in `tsconfig.json` and `resolve.alias` in `vite.config.ts` say so. `src/core.ts` is the one door to it for `src/`, core's internals included. Tests may import core directly. The [engine's package](package.md) bundles this core, so a site that installs it needs neither the alias nor core itself.

The commit in the dependency's URL is part of every variant hash, so a new core marks batches stale. If GitHub ever repacks the tarball, `npm ci` fails on the lockfile's `integrity`, and reinstalling core mends it.

Core reads one format of its documents, 4. It refuses each document in an older one by name, and Space shows that. Nothing is migrated.

## Opening the examples

The bundled examples are core's kit and rulesets and the studio's own `examples/studio/` folder. The build reads each of their YAML files once, and so does the development server: a plugin in `vite.config.ts` hands the page every file's text and the value it parses to. Nothing generated is committed. A file that doesn't parse, or whose value JSON can't carry with its types and the order of its entries intact, fails the build with its path.

Opening an unmodified example, or switching between its scenarios, reads no YAML on the page. `src/yaml.ts` is the one door to the YAML library for `src/`, and counts each read. The values and the variant hashes are those the text gives.

The text is still what the Files tab shows, what an edit starts from and what an error's line is found in. A value stands for the one text it was parsed from: a shadow, an edit, an undo and a file from a folder each parse their own text. A project opened from a folder parses as it opens, and says "Loading the rules…" first. The examples say it only while their rules compile.

## Art

The images and models a look names under [`art`](studio.md#art) are files beside it, under `studio/presentation/<ruleset>/`, and so are the files a model reads: a `.gltf`'s buffers and textures, and an `.obj`'s `.mtl` and textures. Opening a project reads none of them. Each is read when a board first draws what names it, from a folder and from the bundled examples alike, and every read is counted, as YAML reads are.

In the built site the examples' images and models are files of the site, fetched from where the page came from. The site's content security policy allows that as it stands. A model's loader would fetch each file the model names by its URL, and a picture inside a `.glb` by a `blob:` URL, which the policy refuses. So the board reads every one of them itself, through the project, and decodes each picture from its bytes: no model can make the page ask for a URL. The loaders are code of the site, fetched when a look first stands a model.

## What a ruleset's folder holds

`ruleset.yaml`, and beside it `modules/`, `extensions/`, `behaviors/`, `content/`, `maps/` and `scenarios/`. A variant under `studio/variants/<ruleset>/<id>/` may shadow any of them with a file at the same path under its `files/`. The Files tab lists them all.

A variant is given:

- **Modules:** those the ruleset lists, in its order.
- **Extensions:** those the variant lists.
- **Behavior sets:** those the variant lists, in its order. A variant that lists none gets `default`, and then every other set by name, as core's own loader does. A set that names `extensions` it needs is left out of these unless the variant has them all.
- **Content:** every content document, by file name, with the same rule for `extensions`.

The order matters: the same sets in another order can play another match.

A project's variant is given no entrants. A scenario with a slot is played by a host that fills it ([Workers](workers.md#from-input-to-a-decision)).

## Where an error is shown

Each of core's errors is placed on a file and a line. Core checks the rules as merged, so Space works out which document wrote the part it names: the ruleset, a module, an extension or a behavior set. What a pattern added has no line of its own, and its error is shown at the `uses` that brought the pattern in, in the document that has that `uses`. Core's own path and message are kept on every error, wherever it is shown.

**A menu's bad entry.** Core names an unknown intent in a menu by the menu alone (`ruleset.menus.turn`), or by the prompt that offers the menu, and quotes the entry. Space looks for that entry in the menu as the ruleset, each module and each extension in use writes it, shadows included, and shows the error on the entry's own line in the document that holds it. An entry a pattern added is shown at that document's `uses`.

What stays ambiguous:

- **Several documents write the same unknown entry in one menu.** Core doesn't say which it means. The error is shown on the menu in the first of them, and lists each place the entry is written.
- **The error quotes no entry, or one that no document's menu holds.** In a ruleset with no modules it is shown on the ruleset's menu, whichever document wrote the entry. With modules it is shown where the menu's author is.

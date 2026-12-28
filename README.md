# Spatial Test Studio

A browser workbench for designing and testing
[core](https://github.com/bardic-inspiration/core) rulesets: watch a match,
rewind or fork it, change its config, and run batches to see what a change
does.

**Status:** early development. Expect breaking changes.

## Install and run

Requires Node 22 or later.

```bash
git clone https://github.com/bardic-inspiration/space
cd space
npm install
npm run dev
```

The studio opens on bundled examples from core. Opening a project folder on
disk requires desktop Chromium.

## Documentation

- [`docs/`](docs/README.md) — what the studio does, and how it is tested.
- [`SPEC.md`](SPEC.md) — what is designed and not built yet.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — setup and how to contribute.
- [`AGENTS.md`](AGENTS.md) — the full working guide, for humans and AI agents.

## License

[MIT](LICENSE), except for two of the rulesets that come with core and the
examples made from them:

- **D&D 5e** includes material from the System Reference Document 5.2.1 by
  Wizards of the Coast LLC, licensed under
  [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/legalcode).
- **The Pathfinder 2e slice** is under the ORC License, located at the Library
  of Congress at TX 9-307-067 and online at
  [paizo.com/orclicense](https://paizo.com/orclicense).

[Core's `NOTICE.md`](https://github.com/bardic-inspiration/core/blob/d9de106239b048b525c7217ceea5d114017ab8b7/NOTICE.md)
has both notices in full. The built site carries it, linked from the match menu.

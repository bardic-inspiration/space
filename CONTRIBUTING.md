# Contributing

This project is built by AI coding sessions and humans following the same
process. **Read [`AGENTS.md`](AGENTS.md) first** — it is the canonical guide.
This file covers what a human needs to get set up, and the short version.

## Getting started

Node 22 or later. The browser tests need Chromium, installed once by
Playwright.

```bash
git clone https://github.com/bardic-inspiration/space
cd space
npm install
npx playwright install chromium
npm run validate
```

## The short version

- **One concern per PR**, on a branch from `main`. Link its issue, or state
  the task in the description.
- **Test first, and `npm run validate` green before you push** — CI runs
  the part of it your changes reach ([`docs/testing.md`](docs/testing.md)).
- **PRs land by squash merge:** the title becomes the commit subject on `main`
  and the description its body, so write both for `git log`. CI checks both.
- **Never force-push a pushed branch**; merge `main` in to catch up.

The details are in [`AGENTS.md`](AGENTS.md).

// Opening the bundled examples in the built site reads no YAML: the build
// parsed them (`docs/project.md`). A folder's files are read as they open.

import { expect, test } from 'vitest';
import type { Studio } from '../../src/ui/studio.ts';
import { openSite } from './site.ts';

declare const studio: Studio;
declare const yamlReads: { count: number };
declare const FolderFiles: new (handle: FileSystemDirectoryHandle) => import('../../src/project/files.ts').ProjectFiles;

const { page, errors } = await openSite();

test('the page opens, and then each unmodified bundled scenario, with no YAML read', async () => {
  // The first one opened and played before any test ran.
  expect(await page.evaluate(() => yamlReads.count)).toBe(0);
  const opened = await page.evaluate(async () => {
    const project = studio.state.project!;
    const seen: string[] = [];
    for (const ruleset of project.rulesets()) {
      for (const variant of project.variants(ruleset)) {
        await studio.select(ruleset, variant.id);
        seen.push(`${ruleset}/${variant.id}: ${studio.state.issues.length} errors, ${studio.state.match ? 'played' : 'not played'}, ${yamlReads.count} read`);
      }
    }
    return seen;
  });
  expect(opened.length).toBeGreaterThan(20);
  expect(opened.filter((line) => !line.endsWith(': 0 errors, played, 0 read'))).toEqual([]);
  expect(errors).toEqual([]);
}, 600000);

test('a project read from a folder parses its text, and says its rules are loading before it does', async () => {
  const told = await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(`bundled-${Date.now()}`, { create: true });
    const examples = (studio.state.project!.files as unknown as { files: Map<string, string> }).files;
    for (const [path, text] of examples) {
      if (!/^(kit|rulesets\/junkyard)\//.test(path)) continue;
      const parts = path.split('/');
      let at = dir;
      for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part, { create: true });
      const writable = await (await at.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
      await writable.write(text);
      await writable.close();
    }
    const before = yamlReads.count;
    const said: string[] = [];
    let was = false;
    const stop = studio.subscribe(() => {
      if (studio.state.loading !== was) said.push(`${(was = studio.state.loading) ? 'loading' : 'loaded'} at ${yamlReads.count - before} read`);
    });
    await studio.open(new FolderFiles(dir));
    stop();
    return { said, read: yamlReads.count - before, played: studio.state.match?.record.ruleset, saves: studio.state.project!.files.saves };
  });
  expect(told.played).toBe('junkyard');
  expect(told.saves).toBe(true);
  expect(told.read).toBeGreaterThan(3);
  // The line is up before the rules are read.
  expect(told.said[0]).toMatch(/^loading at [01] read$/);
  expect(told.said.at(-1)).toMatch(/^loaded at/);
  await page.evaluate(() => studio.openExamples());
  await page.waitForFunction(() => studio.state.match !== null && studio.state.project!.name === 'Examples');
});

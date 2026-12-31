import { copyFileSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import type { TestProjectInlineConfiguration } from 'vitest/config';

const CORE = fileURLToPath(new URL('./node_modules/@bardic-inspiration/core', import.meta.url));

// The core commit the studio is built against: the one in the dependency's URL (S3).
const pin = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> })
  .dependencies['@bardic-inspiration/core'];
export const CORE_COMMIT = pin.slice(pin.lastIndexOf('/') + 1);

// Ajv checks the studio's own documents with validators it builds by `new Function`, so the policy allows `unsafe-eval`.
const CSP = "default-src 'self'; script-src 'self' 'unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:";
const csp: Plugin = {
  name: 'studio-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
};

// The licenses of the bundled rulesets ask for their notices wherever the material goes, and the built site carries it.
const notices: Plugin = {
  name: 'studio-notices',
  configureServer: (server) => void server.middlewares.use('/NOTICE.md', (_request, response) => {
    response.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    response.end(readFileSync(`${CORE}/NOTICE.md`));
  }),
  writeBundle: ({ dir }) => copyFileSync(`${CORE}/NOTICE.md`, `${dir}/NOTICE.md`),
};

// Core is imported as its TypeScript source, so it is transformed with the studio's own.
const project = (name: string, include: string[], testTimeout: number, over: TestProjectInlineConfiguration['test'] = {}): TestProjectInlineConfiguration => ({
  extends: true,
  test: { name, include, testTimeout, ...over, server: { deps: { inline: [/@bardic-inspiration\/core/] } } },
});

// `npm run parity`: one file, run once per core, each run taking its share of the recorded seeds.
const SHARES = availableParallelism();
const parity = Array.from({ length: SHARES }, (_, share) =>
  project(`parity-${share + 1}`, ['tests/parity/*.test.ts'], 1200000, { env: { PARITY_SHARE: String(share), PARITY_SHARES: String(SHARES) } }));

export default defineConfig({
  base: './',
  plugins: [react(), csp, notices],
  resolve: { alias: { core: CORE } },
  define: { __CORE_COMMIT__: JSON.stringify(CORE_COMMIT) },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  test: {
    // What reaches every test without being imported by it: `--changed` runs them all when one of these changes.
    forceRerunTriggers: ['**/package.json', '**/package-lock.json', '**/vite.config.ts', '**/tsconfig.json', '**/examples/**', '**/.github/workflows/ci.yml'],
    projects: [
      project('unit', ['tests/*.test.ts'], 120000),
      project('browser', ['tests/browser/*.test.ts'], 240000, { hookTimeout: 120000, fileParallelism: false }),
      ...parity,
    ],
  },
});

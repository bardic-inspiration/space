import { copyFileSync, readFileSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import type { TestProjectInlineConfiguration } from 'vitest/config';
import { bundle } from './src/project/bundle.ts';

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

/** Every YAML file under a folder, as paths from `root`, in the order of their names. */
function yamlUnder(root: string, folder: string): string[] {
  return readdirSync(`${root}/${folder}`, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    return entry.isDirectory() ? yamlUnder(root, path) : entry.name.endsWith('.yaml') ? [path] : [];
  });
}

const EXAMPLES = fileURLToPath(new URL('./examples', import.meta.url));

/** The bundled examples by their path in the project: core's kit and rulesets, and the studio's own folder. */
export function bundledFiles(): { path: string; file: string }[] {
  const core = [...yamlUnder(CORE, 'kit'), ...yamlUnder(CORE, 'rulesets')].filter((path) => !path.endsWith('/ledger.yaml'));
  return [...core.map((path) => ({ path, file: `${CORE}/${path}` })), ...yamlUnder(EXAMPLES, 'studio').map((path) => ({ path, file: `${EXAMPLES}/${path}` }))];
}

/** The files of the studio's examples that aren't text: the images and models its looks name, and what a model reads beside it. */
export function bundledAssets(): { path: string; file: string }[] {
  const under = (folder: string): string[] => readdirSync(`${EXAMPLES}/${folder}`, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    return entry.isDirectory() ? under(path) : /\.(png|jpe?g|webp|glb|gltf|bin|obj|mtl)$/i.test(entry.name) ? [path] : [];
  });
  return under('studio').map((path) => ({ path, file: `${EXAMPLES}/${path}` }));
}

// The bundled examples are parsed here, once, and the page is handed each file's text and its value
// (`docs/project.md`). A file that can't be carried fails the build by its path.
const BUNDLED = 'virtual:bundled-examples';
const examples: Plugin = {
  name: 'studio-bundled-examples',
  resolveId: (id) => (id === BUNDLED ? `\0${BUNDLED}` : undefined),
  load(id) {
    if (id !== `\0${BUNDLED}`) return undefined;
    const files = bundledFiles();
    for (const { file } of files) this.addWatchFile(file);
    const { texts, values } = bundle(Object.fromEntries(files.map(({ path, file }) => [path, readFileSync(file, 'utf8')])));
    // JSON in a string is read faster than the same value written as an object.
    const carried = (value: unknown) => `JSON.parse(${JSON.stringify(JSON.stringify(value))})`;
    // An image or a model stays a file of its own, which the page fetches when a look that names it is shown.
    const assets = bundledAssets();
    const imports = assets.map(({ file }, index) => `import asset${index} from ${JSON.stringify(`${file}?url&no-inline`)};\n`).join('');
    const urls = `{${assets.map(({ path }, index) => `${JSON.stringify(path)}: asset${index}`).join(', ')}}`;
    return `${imports}export const texts = ${carried(texts)};\nexport const values = ${carried(values)};\nexport const assets = ${urls};\n`;
  },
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
  plugins: [react(), csp, notices, examples],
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
      // `npm run test:consumer`, after `npm run pack:space`: it installs the packed engine in a host outside the checkout.
      project('consumer', ['tests/consumer/*.test.ts'], 300000, { hookTimeout: 900000 }),
      ...parity,
    ],
  },
});

// `npm run pack:space`: the engine as a package a second site installs
// (`docs/package.md`). It builds `dist/package/space/` and packs it to a
// tarball beside it, and writes what was built to `dist/package/release.json`.
// Nothing is published, and the Studio's own package and site are untouched.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const CORE = `${root}node_modules/@bardic-inspiration/core`;
const out = `${root}dist/package`;
const pkg = `${out}/space`;

export const NAME = '@bardic-inspiration/space';
/** The entries a host imports, by the name after the package's. */
const ENTRIES = { engine: 'src/engine/index.ts', manifest: 'src/engine/manifest.ts' };
/** Names kept for entries that are not built here: `board` is the lazy board. Nothing else may take one. */
const RESERVED = ['board'];
/** The module workers, by the file each client's `new URL` names. */
const WORKERS = { 'session.worker': 'src/engine/session.worker.ts', 'batch.worker': 'src/engine/batch.worker.ts' };

const studio = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
const pin = studio.dependencies['@bardic-inspiration/core'];
const coreCommit = pin.slice(pin.lastIndexOf('/') + 1);
// The format core reads, from core's own source: the manifest carries it without importing core.
const coreFormat = Number(/^export const FORMAT_VERSION = (\d+);$/m.exec(readFileSync(`${CORE}/src/format.ts`, 'utf8'))?.[1]);
if (!Number.isInteger(coreFormat)) throw new Error('core\'s format version was not found in its src/format.ts');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
// A build with changes that no commit holds says so in its own name.
const spaceCommit = git('rev-parse', 'HEAD') + (git('status', '--porcelain') ? '-dirty' : '');

for (const name of RESERVED) if (name in ENTRIES || name in WORKERS) throw new Error(`"${name}" is a reserved entry`);
rmSync(out, { recursive: true, force: true });
mkdirSync(pkg, { recursive: true });

// A client names its worker by a `new URL` beside `import.meta.url`. Vite would bundle each worker
// apart and carry core once more in each. Here a worker is an entry like the others, so all of them
// share core's chunk, and the `new URL` is written to name the worker's file from where the client lands.
const placeholder = (name) => `__SPACE_WORKER_${name.replace(/\W/g, '_')}__`;
/** The packages bundled into the package, found as it is built. */
const bundled = new Set();
/** The Studio's own modules that went into it, as paths from the checkout. */
const sources = new Set();
const workers = {
  name: 'space-workers',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/engine/client.ts')) return null;
    let found = 0;
    const replaced = code.replace(/new URL\('\.\/([\w.]+)\.ts', import\.meta\.url\)/g, (whole, name) => {
      if (!(name in WORKERS)) return whole;
      found += 1;
      return `new URL(${placeholder(name)}, import.meta.url)`;
    });
    if (found !== Object.keys(WORKERS).length) throw new Error(`expected ${Object.keys(WORKERS).length} workers in ${id}, found ${found}`);
    return replaced;
  },
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk') continue;
      for (const id of Object.keys(chunk.modules)) {
        const at = id.lastIndexOf('/node_modules/');
        if (at < 0 && id.startsWith(root)) sources.add(id.slice(root.length));
        if (at >= 0) bundled.add(id.slice(at + 14).split('/').slice(0, id[at + 14] === '@' ? 2 : 1).join('/'));
      }
      for (const name of Object.keys(WORKERS)) {
        const to = posix.relative(posix.dirname(chunk.fileName), `${name}.js`);
        chunk.code = chunk.code.replaceAll(placeholder(name), JSON.stringify(to.startsWith('.') ? to : `./${to}`));
      }
    }
  },
};

await build({
  root,
  configFile: false,
  logLevel: 'warn',
  plugins: [workers],
  resolve: { alias: { core: CORE } },
  define: { __CORE_COMMIT__: JSON.stringify(coreCommit), __CORE_FORMAT__: JSON.stringify(coreFormat), __SPACE_VERSION__: JSON.stringify(studio.version), __SPACE_COMMIT__: JSON.stringify(spaceCommit) },
  build: {
    outDir: `${pkg}/dist`,
    target: 'es2022',
    minify: false,
    copyPublicDir: false,
    modulePreload: false,
    rollupOptions: {
      input: { ...ENTRIES, ...WORKERS },
      preserveEntrySignatures: 'strict',
      output: { format: 'es', entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' },
    },
  },
});

// A page reads the manifest before it loads the engine, so the manifest brings nothing with it.
if (/^\s*(import|export)\b[^\n]*\bfrom\b|\bimport\s*\(/m.test(readFileSync(`${pkg}/dist/manifest.js`, 'utf8'))) throw new Error('dist/manifest.js imports another file');

// The declarations. `tsc` writes none for a file under `node_modules`, so core's source is laid beside
// the Studio's first, and what the declarations import is then written as the files a consumer has.
// Core is checked by its own gate and the Studio by `npm run typecheck`, so nothing is checked again here.
const stage = `${out}/declarations`;
cpSync(`${root}src`, `${stage}/src`, { recursive: true });
cpSync(`${CORE}/src`, `${stage}/core/src`, { recursive: true });
writeFileSync(`${stage}/tsconfig.json`, JSON.stringify({
  compilerOptions: {
    target: 'ES2022', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'ESNext', moduleResolution: 'Bundler', strict: true, skipLibCheck: true,
    allowImportingTsExtensions: true, noCheck: true, declaration: true, emitDeclarationOnly: true, rootDir: '.', outDir: `${pkg}/dist/types`, types: [],
    paths: { 'core/*': ['./core/*'], immer: [`${CORE}/node_modules/immer`] },
  },
  files: Object.values(ENTRIES),
}));
execFileSync(process.execPath, [`${root}node_modules/typescript/bin/tsc`, '-p', stage], { stdio: 'inherit' });
rmSync(stage, { recursive: true });

const types = `${pkg}/dist/types`;
// A bundled package's types are not installed with this one. What core's declarations name of one is
// declared here as opaque, so a consumer's compiler finds every import without the package.
const OPAQUE = { '@marcbachmann/cel-js': ['Environment'] };
mkdirSync(`${types}/bundled`);
for (const [name, names] of Object.entries(OPAQUE)) writeFileSync(`${types}/bundled/${name.replace('/', '__')}.d.ts`, names.map((type) => `export type ${type} = unknown;\n`).join(''));
const declared = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? declared(join(dir, entry.name)) : [join(dir, entry.name)]));
for (const file of declared(types)) {
  const text = readFileSync(file, 'utf8').replace(/(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\2/g, (whole, lead, quote, spec) => {
    let to = spec;
    if (to.startsWith('core/') || to in OPAQUE) {
      to = relative(dirname(file), join(types, to in OPAQUE ? `bundled/${to.replace('/', '__')}.ts` : to)).split('\\').join('/');
      if (!to.startsWith('.')) to = `./${to}`;
    }
    if (!to.startsWith('.')) {
      if (lead.startsWith('from') && /^[@\w]/.test(to)) throw new Error(`${file} imports ${to}, which a consumer does not have`);
      return whole;
    }
    return `${lead}${quote}${to.replace(/\.ts$/, '.js')}${quote}`;
  });
  writeFileSync(file, text);
}
for (const [name, source] of Object.entries(ENTRIES)) {
  if (!existsSync(`${types}/${source.replace(/\.ts$/, '.d.ts')}`)) throw new Error(`no declarations were written for ${source}`);
  writeFileSync(`${pkg}/dist/${name}.d.ts`, `export * from './types/${source.replace(/\.ts$/, '.js')}';\n`);
}

// The licenses: Space's, and each bundled package's under its name.
cpSync(`${root}LICENSE`, `${pkg}/LICENSE`);
const licenseOf = (name) => {
  for (const dir of [`${root}node_modules/${name}`, `${CORE}/node_modules/${name}`]) {
    const file = existsSync(dir) && readdirSync(dir).find((entry) => /^licen[sc]e(\.md|\.txt)?$/i.test(entry));
    if (file) return { dir, file };
  }
  throw new Error(`${name} is bundled and has no license file`);
};
mkdirSync(`${pkg}/licenses`);
const notices = [...bundled].sort().map((name) => {
  const { dir, file } = licenseOf(name);
  const { version, license } = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  cpSync(`${dir}/${file}`, `${pkg}/licenses/${name.replace('/', '__')}.txt`);
  return { name, version, license };
});

const exported = (name) => ({ types: `./dist/${name}.d.ts`, import: `./dist/${name}.js` });
writeFileSync(`${pkg}/package.json`, `${JSON.stringify({
  name: NAME,
  version: studio.version,
  private: true,
  description: 'The engine of Spatial Test Studio: play, inspect and measure core rulesets in a page of your own.',
  type: 'module',
  license: studio.license,
  engines: { node: '>=22' },
  sideEffects: false,
  exports: { ...Object.fromEntries(Object.keys(ENTRIES).map((name) => [`./${name}`, exported(name)])), './package.json': './package.json' },
  files: ['dist', 'licenses'],
}, null, 2)}\n`);
writeFileSync(`${pkg}/README.md`, [
  `# ${NAME}`, '',
  `The engine of Spatial Test Studio ${studio.version}, built from Space \`${spaceCommit}\` with core \`${coreCommit}\` bundled.`, '',
  '```ts', `import { manifest } from '${NAME}/manifest';`, `import { makeRun, SessionClient } from '${NAME}/engine';`, '```', '',
  `\`${NAME}/board\` is kept for the lazy board, which this build does not hold.`, '',
  'How to install, serve and use it: https://github.com/bardic-inspiration/space/blob/main/docs/package.md', '',
  '## Bundled', '', ...notices.map(({ name, version, license }) => `- ${name} ${version} (${license}): \`licenses/${name.replace('/', '__')}.txt\``), '',
].join('\n'));

const [packed] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', out], { cwd: pkg, encoding: 'utf8' }));
const release = { name: NAME, version: studio.version, spaceCommit, coreCommit, coreFormat, tarball: packed.filename, integrity: packed.integrity, shasum: packed.shasum, files: packed.entryCount, bytes: packed.size, entries: Object.keys(ENTRIES), reserved: RESERVED, sources: [...sources].sort(), bundled: notices };
writeFileSync(`${out}/release.json`, `${JSON.stringify(release, null, 2)}\n`);
console.log(JSON.stringify(release, null, 2));

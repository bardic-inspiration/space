import { defineConfig } from 'vite';

// The page lives under a path of the host's site, not at its root.
export default defineConfig({
  base: '/library/playtest/',
  build: { target: 'es2022' },
});

import { defineConfig } from 'vite';

// The map editor's page, built apart from the playtest's and served under a path of its own.
export default defineConfig({
  base: '/library/maps/',
  build: { target: 'es2022', outDir: 'dist-board', rollupOptions: { input: 'board.html' } },
});

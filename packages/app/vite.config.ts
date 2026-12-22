import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { behaviorShelf, blueprintStore, replayStore, worldStore } from './vite-plugins/blueprintStore.ts';

export default defineConfig({
  server: { port: 5180, strictPort: true },
  // Preact through Vite's built-in JSX transform (no preset, so no Babel). Components reload the page on change.
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  plugins: [blueprintStore(fileURLToPath(new URL('../../blueprints', import.meta.url))), replayStore(fileURLToPath(new URL('../../replays', import.meta.url))), worldStore(fileURLToPath(new URL('../../worlds', import.meta.url))), behaviorShelf(fileURLToPath(new URL('../../behaviors', import.meta.url)))],
});

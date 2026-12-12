import { defineConfig } from 'vite';

/**
 * A plain dev server for working on one part of the game in isolation (a harness page under
 * src/<part>/dev/). Each server gets its own dependency cache so that several can run at once:
 *
 *   KL_DEV=board KL_PORT=5311 node_modules/.bin/vite --config vite.harness.config.ts
 *
 * then open http://127.0.0.1:5311/src/game/dev/board.html
 */
const name = process.env.KL_DEV ?? 'harness';

export default defineConfig({
  base: './',
  cacheDir: `node_modules/.vite-${name}`,
  server: { host: '127.0.0.1', port: Number(process.env.KL_PORT ?? 5310), strictPort: true },
  build: { target: 'es2022' },
});

import { defineConfig } from 'vitest/config';

/**
 * Unit tests run in plain Node with no browser and no Vite plugins (the PWA plugin in
 * vite.config.ts has no business here). Anything that needs a real browser is an end-to-end
 * test under tests/e2e (Playwright).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: 60_000,
    // A hook that sets up a whole file (530 boards in generator.test.ts) gets the same room as a
    // test: Vitest's default of 10 s fails it on a busy machine, and then skips every test in it.
    hookTimeout: 60_000,
  },
});

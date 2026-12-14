import { defineConfig, devices } from '@playwright/test';
import { ADDRESS, DEAD_PROXY, PORTS } from './tests/e2e/helpers/addresses';
import { buildEnv } from './tests/e2e/helpers/builds';

/**
 * End-to-end tests of the built game in Chromium.
 *
 * `npm run test:e2e` type-checks, builds and serves everything it needs by itself. A type error
 * (file, line and message) or a failed build is printed above the runner's own "not able to
 * start" line.
 *
 *  - The browser: Chromium is pre-installed on the build machine, and the suite never downloads
 *    one. A new machine needs it once: `npx playwright install chromium`, which fetches the
 *    browser of the Playwright version in node_modules.
 *  - `KL_E2E_REUSE=1`: use the servers already listening on ports 5314, 5317 and 5318
 *    (tests/e2e/helpers/addresses.ts) instead of building and starting them. They serve whatever
 *    they were started with.
 *  - `KL_E2E_WORKERS=n`: n tests at a time (default 3).
 *  - One file, without the `sealed` project first: `npx playwright test tests/e2e/hint.spec.ts --no-deps`.
 *  - The project's `.env*` files (an owner's keys in `.env.local`) do not reach the builds under
 *    test: each build command sets every build variable the code reads (tests/e2e/helpers/builds.ts).
 *
 * Nothing may leave this machine, in any project:
 *  1. A dead proxy for every host but 127.0.0.1, in two layers. `use.proxy` is the proxy of every
 *     context, a test's own `browser.newContext()` included: Playwright Test gives such a context
 *     each `use` option the call leaves out. Behind it, the browser is launched with the same dead
 *     proxy, which a context made with `proxy: undefined` meets, and so does the browser's own
 *     default context. A request that escapes a route handler (a beacon, a keep-alive fetch while
 *     a page closes, a WebSocket a worker opens, which no route sees and which meets its context's
 *     proxy) dies here. Chromium would otherwise take its proxy from the environment, where a
 *     `--host-resolver-rules` flag does not stop a request.
 *  2. Every request to another host is answered from a route on the context and counted
 *     (tests/e2e/helpers/fixtures.ts); a test that did not expect one fails.
 *  3. Service workers are blocked, except in the one PWA test, so no cache leaks between tests.
 *
 * Four projects:
 *  - `sealed` runs first and proves the three rules above. If one of its tests fails, the phone
 *    and desktop tests do not run; the `alone` tests still do (see below).
 *  - `phone` (the default: touch, 390 x 844) and `desktop` (the keyboard tests) run in parallel.
 *  - `alone` holds the tests that measure time (frames, restart, first board). It is the
 *    `teardown` of `sealed`, which is Playwright's way of saying "after everything else, whatever
 *    the outcome": it runs even when a sealed test failed. It has one file, so its tests run one
 *    at a time with the machine to themselves.
 */

const reuse = process.env.KL_E2E_REUSE === '1';

/** A Pixel-class phone. The scale factor is 1 to keep the software renderer quick; the game caps it at 2 anyway. */
const phone = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 };

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  // A test that needs a second try is a test that fails at random: none is given.
  retries: 0,
  workers: process.env.KL_E2E_WORKERS ? Number(process.env.KL_E2E_WORKERS) : 3,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: ADDRESS.web,
    // Traces only when debugging one test: `playwright test -g "..." --trace on`.
    trace: 'off',
    proxy: DEAD_PROXY,
    // The browser's own proxy as well: a context made with `proxy: undefined` meets it, and so does the
    // browser's default context, which no test uses. Every other context has `proxy` above.
    launchOptions: { proxy: DEAD_PROXY },
    serviceWorkers: 'block',
    timezoneId: 'UTC',
    locale: 'en-GB',
  },
  projects: [
    { name: 'sealed', testMatch: 'sealed.spec.ts', teardown: 'alone', use: phone },
    {
      name: 'phone',
      testIgnore: ['sealed.spec.ts', '**/*.desktop.spec.ts', 'alone/**'],
      dependencies: ['sealed'],
      use: phone,
    },
    {
      name: 'desktop',
      testMatch: '**/*.desktop.spec.ts',
      dependencies: ['sealed'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    { name: 'alone', testMatch: 'alone/*.spec.ts', fullyParallel: false, use: phone },
  ],
  webServer: [
    {
      // The game under test: type-checked, built into its own folder, served as built.
      // The runner prints a server's stderr only: the type checker's report is sent there.
      // --bypass-lock: Vite refuses a second preview server for one project otherwise.
      command:
        'node_modules/.bin/tsc --noEmit 1>&2 && node_modules/.bin/vite build --outDir dist-e2e --emptyOutDir && ' +
        `node_modules/.bin/vite preview --outDir dist-e2e --host 127.0.0.1 --port ${PORTS.web} --strictPort --bypass-lock`,
      env: buildEnv('web'),
      url: ADDRESS.web,
      reuseExistingServer: reuse,
      timeout: 180_000,
    },
    {
      // The portal build, the sandboxed preview and a build with made-up statistics keys.
      command: 'node_modules/.bin/tsx tests/e2e/helpers/servers.ts',
      url: ADDRESS.preview,
      reuseExistingServer: reuse,
      timeout: 180_000,
    },
  ],
});

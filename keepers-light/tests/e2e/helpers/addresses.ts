/**
 * Where each build under test is served. Everything is on this machine: the tests' browser has a
 * dead proxy for every other host (playwright.config.ts).
 */

/**
 * The browser's proxy in every test: port 9 (discard) has no listener on this machine, so
 * whatever is sent through it is refused here. Only 127.0.0.1 bypasses it.
 */
export const DEAD_PROXY = { server: 'http://127.0.0.1:9', bypass: '127.0.0.1' } as const;

export const PORTS = { web: 5314, preview: 5317, portal: 5318 } as const;

export const ADDRESS = {
  /** The web build (the PWA), served by `vite preview`. */
  web: `http://127.0.0.1:${PORTS.web}/`,
  /** The sandboxed preview (`--mode artifact`), served with its host's headers. */
  preview: `http://127.0.0.1:${PORTS.preview}/`,
  /** A page that holds the preview in `<iframe id="game" sandbox="allow-scripts">`. */
  frame: `http://127.0.0.1:${PORTS.preview}/__frame`,
  /** The portal build (`--mode crazygames`). */
  portal: `http://127.0.0.1:${PORTS.portal}/`,
  /** A web build with made-up statistics keys. */
  keyed: `http://127.0.0.1:${PORTS.portal}/keyed/`,
} as const;

/** The statistics hosts of the keyed build. Neither `.invalid` name can ever be resolved. */
export const STATISTICS = {
  posthogHost: 'ph.e2e.invalid',
  /** GameAnalytics' own host is fixed inside its SDK. */
  gameAnalyticsHost: 'api.gameanalytics.com',
} as const;

/** Every host the keyed build may ask: its two statistics services. */
export const STATISTICS_HOSTS = [STATISTICS.posthogHost, STATISTICS.gameAnalyticsHost] as const;

/** Made-up keys: they open no account anywhere. Set only in the environment of the keyed build. */
export const KEYED_BUILD_ENV: Readonly<Record<string, string>> = {
  VITE_POSTHOG_KEY: 'phc_e2e',
  VITE_POSTHOG_HOST: `https://${STATISTICS.posthogHost}`,
  VITE_GA_GAME_KEY: 'e2e0e2e0e2e0e2e0e2e0e2e0e2e0e2e0',
  VITE_GA_SECRET_KEY: 'e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1e2e1',
};

/** The portal's SDK script, as the portal build's page asks for it. */
export const PORTAL_SDK_HOST = 'sdk.crazygames.com';

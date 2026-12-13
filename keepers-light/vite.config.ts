import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin, PluginOption } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
// The extension is written out because Vite's native config loader resolves nothing for us. The
// compiler accepts it only with "allowImportingTsExtensions", which tsconfig.json does not set.
// @ts-expect-error TS5097: see the two lines above; delete this line once tsconfig.json allows it.
import { crazyGamesTagAttributes } from './src/services/platform/crazygamesTag.ts';

/**
 * Three builds from one source, chosen with --mode:
 *
 *   (default)          the web PWA           -> dist/             service worker + manifest
 *   --mode crazygames  the CrazyGames portal -> dist-crazygames/  portal SDK script tag, no worker
 *   --mode artifact    a sandboxed preview   -> dist-artifact/    no worker, no outside address at all
 *
 * Every URL in the output is relative (`base: './'`): the game is served from sub-paths and from
 * sandboxed frames.
 */

/** Build variables the code reads. Unset ones become '' so the code behind them is dropped. */
const ENV_NAMES = [
  'VITE_PLATFORM',
  'VITE_POSTHOG_KEY',
  'VITE_POSTHOG_HOST',
  'VITE_GA_GAME_KEY',
  'VITE_GA_SECRET_KEY',
  'VITE_REMOTE_CONFIG_URL',
  'VITE_PUBLIC_URL',
] as const;

const OUT_DIR: Record<string, string> = { crazygames: 'dist-crazygames', artifact: 'dist-artifact' };

const BACKGROUND = '#0b1420';

/**
 * The portal's SDK as an `async` script in the head: the page and the game's own script never
 * wait for the portal's host. The game's adapter (src/services/platform/crazygames.ts) finds the
 * tag by its id and waits for the script's own load or error instead.
 */
function crazyGamesSdk(): Plugin {
  return {
    name: 'kl-crazygames-sdk',
    transformIndexHtml: () => [{ tag: 'script', attrs: crazyGamesTagAttributes(), injectTo: 'head' }],
  };
}

/**
 * The sandboxed preview is published as a page whose host indexes it by a short description:
 * a `claude:search` meta tag that must directly follow the title.
 */
const PREVIEW_DESCRIPTION =
  "Keeper's Light is a calm one-line puzzle game for phones. " +
  'Drag one unbroken line from the keeper over every tile of a small island to light its lanterns; ' +
  'there is one puzzle each night, an endless Night Watch, and a keeper\u2019s journal that opens a page a day. ' +
  'Dark sea-blue board with an amber glowing line. Also known as a one-stroke or Hamiltonian path puzzle.';

function previewDescription(): Plugin {
  return {
    name: 'kl-preview-description',
    transformIndexHtml: (html) =>
      html.replace('</title>', `</title>\n    <meta name="claude:search" content="${PREVIEW_DESCRIPTION}" />`),
  };
}

/**
 * Icons only an installed web app uses: the manifest and the service worker name them, and the
 * web build has both. The portal and the preview have neither, and their page refers only to the
 * favicon and the touch icon.
 */
const INSTALL_ICONS = ['icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'] as const;

/**
 * Takes the install icons out of a build that has no manifest. Vite copies `public/` whole and
 * has no filter for it, so they are removed from the output once it is written.
 */
function withoutInstallIcons(): Plugin {
  let outDir = '';
  return {
    name: 'kl-without-install-icons',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await Promise.all(INSTALL_ICONS.map((icon) => rm(resolve(outDir, icon), { force: true })));
    },
  };
}

function pwa(): PluginOption {
  return VitePWA({
    strategies: 'injectManifest',
    srcDir: 'src',
    filename: 'sw.ts',
    // The new worker waits until the player accepts the update (see src/services/platform/web.ts,
    // which also registers the worker: no generated registration script).
    registerType: 'prompt',
    injectRegister: false,
    // The glob below already lists the icons.
    includeManifestIcons: false,
    manifest: {
      name: "Keeper's Light",
      short_name: "Keeper's Light",
      description: 'A one-line lantern puzzle for every night, and a keeper’s journal that opens a page a day.',
      lang: 'en',
      display: 'standalone',
      orientation: 'portrait',
      theme_color: BACKGROUND,
      background_color: BACKGROUND,
      scope: './',
      start_url: './?source=installed',
      categories: ['games', 'puzzle'],
      icons: [
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    injectManifest: {
      // txt: the licence notices (public/licenses.txt) open offline like the rest of the game.
      globPatterns: ['**/*.{html,js,css,woff2,png,svg,txt}'],
      globIgnores: [
        // The analytics SDKs are fetched only by players who have statistics on.
        '**/sdk-*.js',
        // Install-time icons: the browser fetches them itself when the game is installed. The
        // 192 px icon stays in the precache because the reminder notification shows it.
        'icons/icon-512.png',
        'icons/maskable-512.png',
        'icons/apple-touch-icon.png',
      ],
      // Phaser is one large chunk; it must be in the precache for the game to open offline.
      maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
    },
  });
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const platform = env.VITE_PLATFORM || 'web';
  const define: Record<string, string> = {};
  for (const name of ENV_NAMES) {
    // The sandboxed preview names no outside address, whatever a local .env file says.
    const value = platform === 'artifact' ? '' : (env[name] ?? '');
    define[`import.meta.env.${name}`] = JSON.stringify(value);
  }
  define['import.meta.env.VITE_PLATFORM'] = JSON.stringify(platform);

  return {
    base: './',
    define,
    plugins: [
      platform === 'web' ? pwa() : withoutInstallIcons(),
      platform === 'crazygames' ? crazyGamesSdk() : null,
      platform === 'artifact' ? previewDescription() : null,
    ],
    build: {
      target: 'es2022',
      outDir: OUT_DIR[platform] ?? 'dist',
      // Phaser alone is about 1.3 MB minified; anything of the game's own that large is a mistake.
      chunkSizeWarningLimit: 1600,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              // Its own chunk, so an update of the game does not download the engine again.
              { name: 'phaser', test: /node_modules[\\/]phaser[\\/]/ },
              // Lazy, and kept out of the precache by name (see globIgnores above).
              { name: 'sdk-posthog', test: /node_modules[\\/](posthog-js|@posthog)[\\/]/ },
              { name: 'sdk-gameanalytics', test: /node_modules[\\/]gameanalytics[\\/]/ },
            ],
          },
        },
      },
    },
  };
});

import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { ADDRESS, KEYED_BUILD_ENV, PORTS } from './addresses';

/**
 * The builds the end-to-end tests need beside the web build, made and served by one process
 * (playwright.config.ts starts it with tsx; the web build has its own `vite preview`):
 *
 *   port 5317  /            the sandboxed preview (`--mode artifact`), every file with
 *                           `Access-Control-Allow-Origin: *` and a restrictive
 *                           Content-Security-Policy, as its real host serves it
 *              /__frame     a page that holds the preview in `<iframe sandbox="allow-scripts">`;
 *                           `?hash=watch-<code>` is put on the frame's address as its fragment
 *   port 5318  /            the portal build (`--mode crazygames`)
 *              /keyed/      a web build with made-up statistics keys, for the privacy tests
 *
 * The keys exist only in the environment of that one build command: no `.env` file is written,
 * and the hosts they name do not exist (`.invalid`).
 *
 * Every build goes into a `dist-e2e-*` folder of its own (git-ignored), never into `dist/`,
 * `dist-crazygames/` or `dist-artifact/`.
 */

const ROOT = process.cwd();

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

const PREVIEW_HEADERS: Readonly<Record<string, string>> = {
  'access-control-allow-origin': '*',
  'content-security-policy': "default-src 'self' 'unsafe-inline' data: blob:",
};

function build(outDir: string, mode: string | null, env: Readonly<Record<string, string>> = {}): void {
  const vite = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const args = [vite, 'build', ...(mode === null ? [] : ['--mode', mode]), '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'];
  const done = spawnSync(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit' });
  if (done.status !== 0) throw new Error(`vite build into ${outDir} failed`);
}

/** Sends a file of `dir`, or 404. A path that climbs out of `dir` is not found. */
function sendFile(dir: string, path: string, res: ServerResponse, headers: Readonly<Record<string, string>>): void {
  const base = resolve(ROOT, dir);
  const file = join(base, normalize(path.endsWith('/') ? `${path}index.html` : path));
  if (!file.startsWith(base + sep) || !existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', ...headers });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...headers });
  createReadStream(file).pipe(res);
}

/** A fragment for the frame's address: letters, digits and hyphens only, so nothing can break out of the attribute. */
function safeFragment(value: string | null): string {
  return value !== null && /^[A-Za-z0-9-]{1,40}$/.test(value) ? `#${value}` : '';
}

function framePage(fragment: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>A page that embeds the preview</title>
<style>html,body{margin:0;height:100%;background:#000}iframe{display:block;border:0;width:100vw;height:100vh}</style>
<iframe id="game" title="Keeper's Light" sandbox="allow-scripts" src="${ADDRESS.preview}index.html?e2e=1${fragment}"></iframe>
</html>`;
}

function pathOf(req: IncomingMessage): URL {
  return new URL(req.url ?? '/', 'http://127.0.0.1');
}

function preview(req: IncomingMessage, res: ServerResponse): void {
  const url = pathOf(req);
  if (url.pathname === '/__frame') {
    res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
    res.end(framePage(safeFragment(url.searchParams.get('hash'))));
    return;
  }
  sendFile('dist-e2e-artifact', decodeURIComponent(url.pathname), res, PREVIEW_HEADERS);
}

function portal(req: IncomingMessage, res: ServerResponse): void {
  const path = decodeURIComponent(pathOf(req).pathname);
  if (path === '/keyed') {
    res.writeHead(302, { location: '/keyed/' });
    res.end();
  } else if (path.startsWith('/keyed/')) {
    sendFile('dist-e2e-keyed', path.slice('/keyed'.length), res, {});
  } else {
    sendFile('dist-e2e-crazygames', path, res, {});
  }
}

build('dist-e2e-crazygames', 'crazygames');
build('dist-e2e-artifact', 'artifact');
build('dist-e2e-keyed', null, KEYED_BUILD_ENV);

// The portal's server listens first: the test runner waits for the preview's port, the last to open.
createServer(portal).listen(PORTS.portal, '127.0.0.1', () => {
  createServer(preview).listen(PORTS.preview, '127.0.0.1');
});

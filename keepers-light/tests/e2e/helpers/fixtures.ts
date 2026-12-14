import { gunzipSync } from 'node:zlib';
import { expect, test as base } from '@playwright/test';
import type { Browser, BrowserContext, BrowserContextOptions, Page, Request } from '@playwright/test';
import { pinDefaultNight } from './game';

/**
 * What every test gets without asking (the fixtures below are automatic):
 *
 *  - `outside`: every request to a host other than 127.0.0.1 is answered here, on this machine,
 *    from a route on the CONTEXT (so it also catches requests made before a page-level route
 *    could be set, and by other pages), and is recorded. A test fails if one went to a host it
 *    did not name with `outside.expected(host, ...)`: the web build and the sandboxed preview ask
 *    for nothing outside, the portal build only for its SDK, the keyed build only for its
 *    statistics hosts. Behind this stands the dead proxy of playwright.config.ts (`use.proxy`,
 *    which Playwright Test gives every context, with the browser's own dead proxy behind it), for
 *    the requests a route cannot hold (a beacon sent while a page closes).
 *  - WebSockets a page opens to another host are recorded too and closed at once (a route cannot
 *    answer them, `routeWebSocket` can); a test fails, with a message of their own, for one to a
 *    host it did not name. The routes do not see a WebSocket a worker opens: it is not recorded
 *    and fails no test. It meets the proxy of the worker's context, the dead one, which refuses
 *    it, so it never opens and nothing leaves (sealed.spec.ts shows both kinds, that the proxy a
 *    worker's socket meets is the dead one, and that the browser's own proxy is dead too).
 *  - `problems`: every console error and uncaught error of every page of the context. A test
 *    fails if there was one it did not allow by pattern.
 *  - The night: every page of the context plays DEFAULT_NIGHT (helpers/game.ts) unless the test
 *    pins its own with `pinNight`, so no test depends on the date it runs.
 *
 * `sealedContext` makes a further context (a friend's phone, a second visit) under the same rules.
 */

export interface OutsideRequest {
  url: string;
  host: string;
  method: string;
  /** script, fetch, xhr, ping, image ... */
  type: string;
  headers: Record<string, string>;
  /** The body as text: gunzipped or base64-decoded where the sender packed it. Null without one. */
  body: string | null;
  /** Milliseconds since the context was sealed. */
  at: number;
}

/** How a test answers one outside request. Nothing (or undefined): 200 with `{}`. */
export interface OutsideAnswer {
  status?: number;
  contentType?: string;
  body?: string;
  /** Hold the answer back this long. */
  delayMs?: number;
  /** Hold the answer back until this settles. */
  hold?: Promise<unknown>;
  /** Refuse the connection instead of answering. */
  abort?: boolean;
}

export type Responder = (request: OutsideRequest) => OutsideAnswer | undefined;

/** A WebSocket a page opened to another host. It was closed at once, without reaching anyone. */
export interface OutsideSocket {
  url: string;
  host: string;
  /** Milliseconds since the context was sealed. */
  at: number;
}

export interface Outside {
  /** Every outside request so far, in order. */
  readonly requests: OutsideRequest[];
  /** Every WebSocket to another host so far, in order. */
  readonly sockets: OutsideSocket[];
  /**
   * This test knows the build asks these hosts for something (a portal's SDK, a statistics host).
   * A request to any other host still fails it.
   */
  expected(host: string, ...more: string[]): void;
  /** Decide the answers from now on. */
  answer(responder: Responder): void;
  /** The requests to one host. */
  to(host: string): OutsideRequest[];
}

export interface Problems {
  /** Console errors and uncaught errors so far, each as one line. */
  readonly seen: string[];
  /** Lines that match are expected in this test (say why beside the call). */
  allow(pattern: RegExp): void;
  /** The lines no pattern allows. */
  unexpected(): string[];
}

/** A request's body as text: gunzipped or base64-decoded where the sender packed it. Null without one. */
export function bodyText(request: Request): string | null {
  const raw = request.postDataBuffer();
  if (raw === null) return null;
  if (raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
    try {
      return gunzipSync(raw).toString('utf8');
    } catch {
      return raw.toString('utf8');
    }
  }
  const text = raw.toString('utf8');
  if (text.startsWith('data=')) {
    try {
      return Buffer.from(decodeURIComponent(text.slice('data='.length)), 'base64').toString('utf8');
    } catch {
      return text;
    }
  }
  return text;
}

function isOutside(url: URL): boolean {
  return /^(https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1';
}

/** Sent to the page when its WebSocket to another host is closed: 1008 is "policy violation". */
const SOCKET_REFUSED = { code: 1008, reason: 'This machine is sealed: nothing leaves it.' } as const;

interface Seal {
  outside: Outside;
  problems: Problems;
  /** Fails the test for an outside request nobody expected, or a console error nobody allowed. */
  verify(): void;
}

/** GameAnalytics' SDK will not go on without this answer to its first call. */
function defaultAnswer(request: OutsideRequest): OutsideAnswer {
  if (/gameanalytics\.com\/.*\/init/.test(request.url)) {
    return { body: JSON.stringify({ server_ts: Math.floor(Date.now() / 1000), configs: [] }) };
  }
  return {};
}

export async function seal(context: BrowserContext): Promise<Seal> {
  const requests: OutsideRequest[] = [];
  const sockets: OutsideSocket[] = [];
  const seen: string[] = [];
  const allowed: RegExp[] = [];
  const since = Date.now();
  const expectedHosts = new Set<string>();
  let responder: Responder = () => undefined;

  await context.routeWebSocket(isOutside, (socket) => {
    sockets.push({ url: socket.url(), host: new URL(socket.url()).hostname, at: Date.now() - since });
    // Never connected to the server: the page meets a socket that closes at once.
    void socket.close(SOCKET_REFUSED).catch(() => undefined);
  });

  await context.route(isOutside, async (route) => {
    const request = route.request();
    const record: OutsideRequest = {
      url: request.url(),
      host: new URL(request.url()).hostname,
      method: request.method(),
      type: request.resourceType(),
      headers: request.headers(),
      body: bodyText(request),
      at: Date.now() - since,
    };
    requests.push(record);
    const answer = { ...defaultAnswer(record), ...responder(record) };
    try {
      if (answer.delayMs) await new Promise((done) => setTimeout(done, answer.delayMs));
      if (answer.hold) await answer.hold;
      if (answer.abort) await route.abort('failed');
      else {
        await route.fulfill({
          status: answer.status ?? 200,
          contentType: answer.contentType ?? 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: answer.body ?? '{}',
        });
      }
    } catch {
      // The page or the context closed while the answer was held: there is nobody left to answer.
    }
  });

  const watch = (page: Page): void => {
    page.on('console', (message) => {
      if (message.type() === 'error') seen.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => seen.push(`uncaught: ${error.message}`));
  };
  for (const page of context.pages()) watch(page);
  context.on('page', watch);

  const unexpected = (): string[] => seen.filter((line) => !allowed.some((pattern) => pattern.test(line)));
  const named = (): string => ['127.0.0.1', ...expectedHosts].join(', ');

  return {
    outside: {
      requests,
      sockets,
      expected: (host, ...more) => {
        for (const name of [host, ...more]) expectedHosts.add(name);
      },
      answer: (next) => {
        responder = next;
      },
      to: (host) => requests.filter((request) => request.host === host),
    },
    problems: { seen, allow: (pattern) => void allowed.push(pattern), unexpected },
    verify: () => {
      const strays = requests.filter((request) => !expectedHosts.has(request.host)).map((request) => `${request.method} ${request.url}`);
      expect(strays, `requests to a host other than ${named()}`).toEqual([]);
      const strayed = sockets.filter((socket) => !expectedHosts.has(socket.host)).map((socket) => socket.url);
      expect(strayed, `WebSockets to a host other than ${named()}`).toEqual([]);
      expect(unexpected(), 'console errors and uncaught errors').toEqual([]);
    },
  };
}

export interface SealedContext {
  context: BrowserContext;
  outside: Outside;
  problems: Problems;
}

interface Fixtures {
  /** Pins DEFAULT_NIGHT (helpers/game.ts) on the test's own context; a pin of the test's own wins. */
  defaultNight: void;
  outside: Outside;
  problems: Problems;
  /** The seal of the test's own context. Not for tests: `outside` and `problems` are its two halves. */
  ownSeal: Seal;
  /** A further context under the same rules as the test's own. Closed, and checked, when the test ends. */
  sealedContext: (options?: BrowserContextOptions) => Promise<SealedContext>;
}

async function openSealed(browser: Browser, options: BrowserContextOptions): Promise<SealedContext & { verify(): void }> {
  const context = await browser.newContext(options);
  await pinDefaultNight(context);
  const made = await seal(context);
  return { context, outside: made.outside, problems: made.problems, verify: made.verify };
}

export const test = base.extend<Fixtures>({
  defaultNight: [
    async ({ context }, use) => {
      await pinDefaultNight(context);
      await use();
    },
    { auto: true },
  ],
  ownSeal: [
    async ({ context }, use) => {
      const made = await seal(context);
      await use(made);
      made.verify();
    },
    { auto: true },
  ],
  outside: async ({ ownSeal }, use) => {
    await use(ownSeal.outside);
  },
  problems: async ({ ownSeal }, use) => {
    await use(ownSeal.problems);
  },
  // Playwright Test already gives a context made with `browser.newContext` each `use` option the
  // call leaves out. The device, the dead proxy and the blocked service workers are named here as
  // well, so that a further context is the same phone without leaning on that.
  sealedContext: async (
    { browser, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent, proxy, serviceWorkers, locale, timezoneId, baseURL },
    use,
  ) => {
    const project: BrowserContextOptions = { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent, proxy, serviceWorkers, locale, timezoneId, baseURL };
    const made: Array<SealedContext & { verify(): void }> = [];
    await use(async (options) => {
      const next = await openSealed(browser, { ...project, ...options });
      made.push(next);
      return next;
    });
    for (const one of made) await one.context.close();
    for (const one of made) one.verify();
  },
});

export { expect };

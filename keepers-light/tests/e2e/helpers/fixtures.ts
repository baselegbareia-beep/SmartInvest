import { gunzipSync } from 'node:zlib';
import { expect, test as base } from '@playwright/test';
import type { Browser, BrowserContext, BrowserContextOptions, Page, Request } from '@playwright/test';

/**
 * What every test gets without asking (the fixtures below are automatic):
 *
 *  - `outside`: every request to a host other than 127.0.0.1 is answered here, on this machine,
 *    from a route on the CONTEXT (so it also catches requests made before a page-level route
 *    could be set, and by other pages), and is recorded. A test that has not said
 *    `outside.expected()` fails if there was one: the web build and the sandboxed preview ask
 *    for nothing outside. Behind this stands the dead proxy of playwright.config.ts, for the
 *    requests a route cannot hold (a beacon sent while a page closes).
 *  - `problems`: every console error and uncaught error of every page of the context. A test
 *    fails if there was one it did not allow by pattern.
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

export interface Outside {
  /** Every outside request so far, in order. */
  readonly requests: OutsideRequest[];
  /** This test knows the build asks for something outside (a portal's SDK, a statistics host). */
  expected(): void;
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
  const seen: string[] = [];
  const allowed: RegExp[] = [];
  const since = Date.now();
  let expected = false;
  let responder: Responder = () => undefined;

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

  return {
    outside: {
      requests,
      expected: () => {
        expected = true;
      },
      answer: (next) => {
        responder = next;
      },
      to: (host) => requests.filter((request) => request.host === host),
    },
    problems: { seen, allow: (pattern) => void allowed.push(pattern), unexpected },
    verify: () => {
      if (!expected) expect(requests.map((request) => `${request.method} ${request.url}`), 'requests to a host other than 127.0.0.1').toEqual([]);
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
  outside: Outside;
  problems: Problems;
  /** The seal of the test's own context. Not for tests: `outside` and `problems` are its two halves. */
  ownSeal: Seal;
  /** A further context under the same rules as the test's own. Closed, and checked, when the test ends. */
  sealedContext: (options?: BrowserContextOptions) => Promise<SealedContext>;
}

async function openSealed(browser: Browser, options: BrowserContextOptions): Promise<SealedContext & { verify(): void }> {
  const context = await browser.newContext(options);
  const made = await seal(context);
  return { context, outside: made.outside, problems: made.problems, verify: made.verify };
}

export const test = base.extend<Fixtures>({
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
  // `browser.newContext` takes nothing from the project's `use`: the device, the dead proxy and the
  // blocked service workers are handed over here, so a further context is the same phone.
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

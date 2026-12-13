import type { BrowserPort, Timers } from './ports';

/**
 * The real browser behind the controller's ports. The game also runs inside sandboxed frames
 * and under strict content security policies, where any of these features may be missing or may
 * throw on use: every method answers with a plain failure instead.
 */

/** How long a saved file's object URL is kept, so the browser has time to start the download. */
const DOWNLOAD_URL_LIFE_MS = 30_000;

/** Copy through a hidden text field: the way that still works where the Clipboard API is refused. */
function copyBySelection(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '0';
  field.style.opacity = '0';
  // 16px keeps iOS from zooming the page onto the field.
  field.style.fontSize = '16px';
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(field);
  try {
    field.select();
    field.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}

/** The fragment without its `watch-<code>` parts; anything else in it (such as `debug`) stays. */
export function withoutChallenge(hash: string): string {
  const kept = hash
    .replace(/^#/, '')
    .split(/([&,])/)
    .reduce<string[]>((tokens, part, index, parts) => {
      // Odd indexes are the separators; one is kept only between two kept tokens.
      if (index % 2 === 1) return tokens;
      if (part === '' || part.startsWith('watch-')) return tokens;
      if (tokens.length > 0) tokens.push(parts[index - 1] ?? '&');
      tokens.push(part);
      return tokens;
    }, [])
    .join('');
  return kept === '' ? '' : `#${kept}`;
}

/** The query parameters a link states its source in (see LaunchParams.source). */
const SOURCE_PARAMETERS: readonly string[] = ['source', 'utm_source', 'ref'];

/** The name of one `name=value` part of a query string, decoded; the part itself when it cannot be. */
function parameterName(part: string): string {
  const name = part.split('=')[0] ?? '';
  try {
    return decodeURIComponent(name.replace(/\+/g, ' '));
  } catch {
    return name;
  }
}

/**
 * The query string without the parameters that say where the visit came from. Everything else
 * (`e2e`, `debug`, whatever a host added) stays, in its order and exactly as it was written.
 */
export function withoutLaunchSource(search: string): string {
  const kept = search
    .replace(/^\?/, '')
    .split('&')
    .filter((part) => part !== '' && !SOURCE_PARAMETERS.includes(parameterName(part)));
  return kept.length === 0 ? '' : `?${kept.join('&')}`;
}

/** What a browser tells a document about the features its host can withhold from it. */
export interface FeaturePolicy {
  allowsFeature(feature: string): boolean;
  /** Every feature this browser has a policy for. */
  features?(): string[];
}

/**
 * True unless `policy` withholds `feature`. A browser with no policy at all withholds nothing, and
 * neither does one that has never heard of the feature: asked about it, it would answer "no" (and
 * warn in the console) although nothing is forbidden.
 */
export function allowedBy(policy: FeaturePolicy | null | undefined, feature: string): boolean {
  if (!policy) return true;
  if (typeof policy.features === 'function' && !policy.features().includes(feature)) return true;
  return policy.allowsFeature(feature);
}

/**
 * May this document use a feature its host can withhold (`clipboard-write`, `web-share`)? A frame
 * that has not been granted one is refused on every attempt, with an error in the console, so the
 * policy is asked first. True where the browser has no policy to ask.
 */
function policyAllows(feature: string): boolean {
  try {
    const policied = document as Document & { permissionsPolicy?: FeaturePolicy; featurePolicy?: FeaturePolicy };
    return allowedBy(policied.permissionsPolicy ?? policied.featurePolicy, feature);
  } catch {
    return true;
  }
}

export function createBrowserPort(): BrowserPort {
  const media = (query: string): boolean => {
    try {
      return window.matchMedia(query).matches;
    } catch {
      return false;
    }
  };

  return {
    async share(text) {
      if (typeof navigator.share !== 'function') return 'failed';
      try {
        await navigator.share({ text });
        return 'shared';
      } catch (error) {
        return error instanceof DOMException && error.name === 'AbortError' ? 'cancelled' : 'failed';
      }
    },

    canShare() {
      try {
        return typeof navigator.share === 'function' && policyAllows('web-share');
      } catch {
        return false;
      }
    },

    async copy(text) {
      try {
        if (policyAllows('clipboard-write') && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {
        /* refused (no permission, not focused, a sandboxed frame): try the older way */
      }
      return copyBySelection(text);
    },

    async readText(path) {
      try {
        // A file of the game's own and nothing else: the address is resolved against the page and
        // must stay on the page's host.
        const url = new URL(path, document.baseURI);
        if (url.host !== window.location.host) return null;
        // Not `mode: 'same-origin'`: a sandboxed frame has no origin of its own, so its own files
        // are another origin to it. They are served to it all the same (the game's scripts arrive
        // that way), and this file is asked for the way they are.
        const response = await fetch(url.href, { credentials: 'same-origin' });
        if (!response.ok) return null;
        // A host that answers every unknown address with its start page has no such file.
        if ((response.headers.get('content-type') ?? '').includes('text/html')) return null;
        return await response.text();
      } catch {
        return null;
      }
    },

    download(file, filename) {
      try {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFE_MS);
        return true;
      } catch {
        return false;
      }
    },

    clearChallengeLink() {
      try {
        const hash = withoutChallenge(window.location.hash);
        if (hash === window.location.hash) return;
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`);
      } catch {
        /* a frame without a history of its own: the code is still only read once per visit */
      }
    },

    clearLaunchSource() {
      try {
        const search = withoutLaunchSource(window.location.search);
        if (search === window.location.search) return;
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
      } catch {
        /* a frame without a history of its own: the source is still only reported once per page load */
      }
    },

    reload() {
      try {
        window.location.reload();
      } catch {
        /* a frame that may not navigate itself: the game goes on as it is */
      }
    },

    prefersReducedMotion: () => media('(prefers-reduced-motion: reduce)'),

    servedByWorker() {
      try {
        return 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null;
      } catch {
        return false;
      }
    },

    runsInstalled() {
      // iOS reports a home-screen app through its own property, not the media query.
      const ios = (navigator as Navigator & { standalone?: boolean }).standalone === true;
      return ios || media('(display-mode: standalone)');
    },
  };
}

export function createTimers(): Timers {
  return {
    now: () => performance.now(),
    after(run, ms) {
      const id = window.setTimeout(run, ms);
      return () => window.clearTimeout(id);
    },
    every(run, ms) {
      const id = window.setInterval(run, ms);
      return () => window.clearInterval(id);
    },
  };
}

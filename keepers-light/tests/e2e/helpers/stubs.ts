import type { BrowserContext } from '@playwright/test';

/**
 * Stand-ins for what the browser decides, put in place before any page of the context loads
 * (the game asks what the browser can do once, when it starts).
 */

declare global {
  interface Window {
    /** What the stand-in `navigator.share` was handed, in order. */
    __e2eShared?: ShareData[];
  }
}

/** How the device's share sheet answers: it sends, the player closes it, or it fails. */
export type ShareAnswer = 'shared' | 'cancelled' | 'failed';

/** A device share sheet (Chromium on Linux has none of its own). */
export async function stubShare(context: BrowserContext, answer: ShareAnswer): Promise<void> {
  await context.addInitScript((how: ShareAnswer) => {
    window.__e2eShared = [];
    Object.defineProperty(Navigator.prototype, 'share', {
      configurable: true,
      value: async (data: ShareData): Promise<void> => {
        window.__e2eShared!.push(data);
        if (how === 'cancelled') throw new DOMException('Share canceled', 'AbortError');
        if (how === 'failed') throw new DOMException('Share failed', 'DataError');
      },
    });
  }, answer);
}

/** Copying is refused both ways: the clipboard API and the older copy command. */
export async function refuseCopying(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    // A page a test opens itself starts on about:blank, which is no secure context and has no clipboard.
    if (typeof Clipboard !== 'undefined') {
      Object.defineProperty(Clipboard.prototype, 'writeText', {
        configurable: true,
        value: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')),
      });
    }
    Document.prototype.execCommand = () => false;
  });
}

/** Copying is refused by the older copy command only (a sandboxed frame has no clipboard API). */
export async function refuseCopyCommand(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Document.prototype.execCommand = () => false;
  });
}

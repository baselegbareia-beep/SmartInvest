import { isHalfVisible } from './reading';

const FOCUSABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Elements inside `container` that Tab can reach, in document order. */
export function focusableIn(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

/**
 * Keeps Tab inside `container`. Returns true when it handled the key (the caller then prevents the
 * default). Focus that has strayed outside is pulled back in.
 */
export function trapTab(container: HTMLElement, event: KeyboardEvent): boolean {
  const items = focusableIn(container);
  if (items.length === 0) {
    container.focus({ preventScroll: true });
    return true;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && container.contains(active) && active !== container;
  if (event.shiftKey) {
    if (!inside || active === first) {
      last.focus();
      return true;
    }
    return false;
  }
  if (!inside || active === last) {
    first.focus();
    return true;
  }
  return false;
}

/**
 * Makes a text field exactly as tall as its text, so that all of it shows and nothing scrolls
 * inside it. To be called again whenever the text or the field's width may have changed.
 */
export function fitToText(field: HTMLTextAreaElement): void {
  field.style.height = 'auto';
  // scrollHeight leaves out the border, which the height of a border-box field includes.
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
}

export interface HalfVisibleWatcher {
  /** Watch exactly these elements from now on. */
  sync(elements: Iterable<HTMLElement>): void;
  disconnect(): void;
}

const THRESHOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

/**
 * Tells `onChange` when an element inside the scrolling `root` becomes at least half visible or
 * stops being so. Uses IntersectionObserver; where that is missing it measures on scroll instead.
 */
export function watchHalfVisible(root: HTMLElement, onChange: (el: HTMLElement, visible: boolean) => void): HalfVisibleWatcher {
  const state = new Map<HTMLElement, boolean>();

  const report = (el: HTMLElement, visible: boolean): void => {
    if (state.get(el) === visible) return;
    state.set(el, visible);
    onChange(el, visible);
  };

  const measure = (el: HTMLElement): boolean => {
    const view = root.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const visible = Math.min(box.bottom, view.bottom) - Math.max(box.top, view.top);
    return isHalfVisible(visible, box.height, view.height);
  };

  let observer: IntersectionObserver | null = null;
  let frame = 0;
  const measureAll = (): void => {
    frame = 0;
    for (const el of state.keys()) report(el, measure(el));
  };
  const onScroll = (): void => {
    if (frame === 0) frame = requestAnimationFrame(measureAll);
  };

  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (!state.has(el)) continue;
          const viewport = entry.rootBounds?.height ?? root.clientHeight;
          report(el, entry.isIntersecting && isHalfVisible(entry.intersectionRect.height, entry.boundingClientRect.height, viewport));
        }
      },
      { root, threshold: THRESHOLDS },
    );
  } else {
    root.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
  }

  return {
    sync(elements) {
      const wanted = new Set(elements);
      for (const el of [...state.keys()]) {
        if (wanted.has(el)) continue;
        observer?.unobserve(el);
        if (state.get(el)) onChange(el, false);
        state.delete(el);
      }
      for (const el of wanted) {
        if (state.has(el)) continue;
        state.set(el, false);
        if (observer) observer.observe(el);
        else report(el, measure(el));
      }
    },
    disconnect() {
      observer?.disconnect();
      root.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
      state.clear();
    },
  };
}

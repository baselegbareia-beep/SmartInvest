import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ToastVM } from '../../../src/app/state';
import { toastClock } from '../../../src/ui/lib/toastClock';
import type { Timers } from '../../../src/ui/lib/toastClock';

/**
 * Review finding fixcheck-final C, the interface's half: the app now takes a "kept" toast back
 * when the late sheet opens, on screen or still waiting. The interface times a toast from the
 * moment it is shown, and its time-up intent names no toast (the app drops whichever is first),
 * so a toast that leaves the state before its time must neither cut short the one after it nor
 * have its own time-up drop that one.
 */

/** Timers as a browser keeps them, by handle, on a clock that moves only when told. */
function fakeTimers(): Timers & { advance(ms: number): void; pending(): number } {
  let now = 0;
  let next = 1;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    set(run, ms) {
      due.set(next, { at: now + ms, run });
      return next++;
    },
    clear(handle) {
      due.delete(handle);
    },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const first = [...due.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (first === undefined) break;
        due.delete(first[0]);
        now = first[1].at;
        first[1].run();
      }
      now = until;
    },
    pending: () => due.size,
  };
}

const passing = (id: number, durationMs: number): ToastVM => ({ id, text: `Toast ${id}.`, action: null, durationMs });

/**
 * The app's queue as the interface sees it: the first toast is the state's, the time-up intent
 * drops the first, and every change of the queue is a new state the interface follows.
 */
function screen(queue: ToastVM[]) {
  const timers = fakeTimers();
  const dropped: number[] = [];
  const shown = (): ToastVM | null => queue[0] ?? null;
  const clock = toastClock(timers, () => shown()?.id ?? null, () => {
    const first = queue.shift();
    if (first !== undefined) dropped.push(first.id);
    clock.follow(shown());
  });
  clock.follow(shown());
  return {
    timers,
    dropped,
    /** The app takes a toast back before its time (the late sheet and the "kept" toast). */
    withdraw(id: number): void {
      const index = queue.findIndex((queued) => queued.id === id);
      if (index !== -1) queue.splice(index, 1);
      clock.follow(shown());
    },
  };
}

describe('a toast timed from when it is shown', () => {
  it('passing toasts each get their own time, one after the other', () => {
    const s = screen([passing(1, 4000), passing(2, 3000)]);
    s.timers.advance(3999);
    expect(s.dropped).toEqual([]);
    s.timers.advance(1);
    expect(s.dropped).toEqual([1]);
    s.timers.advance(2999);
    expect(s.dropped).toEqual([1]);
    s.timers.advance(1);
    expect(s.dropped).toEqual([1, 2]);
    expect(s.timers.pending()).toBe(0);
  });

  it('withdrawn on screen: the toast after it is shown at once, for its own full time', () => {
    const s = screen([passing(1, 4000), passing(2, 3000)]);
    s.timers.advance(1500);
    s.withdraw(1);
    // The withdrawn toast's time would have been up at 4000 ms: it takes nothing with it.
    s.timers.advance(2999);
    expect(s.dropped).toEqual([]);
    s.timers.advance(1);
    expect(s.dropped).toEqual([2]);
    expect(s.timers.pending()).toBe(0);
  });

  it('withdrawn while waiting: the toast on screen keeps its time, and the one after the withdrawn one gets all of its own', () => {
    const s = screen([passing(1, 4000), passing(2, 3000), passing(3, 5000)]);
    s.timers.advance(1000);
    s.withdraw(2);
    s.timers.advance(3000);
    expect(s.dropped).toEqual([1]);
    s.timers.advance(4999);
    expect(s.dropped).toEqual([1]);
    s.timers.advance(1);
    expect(s.dropped).toEqual([1, 3]);
  });

  it('the last toast withdrawn leaves no time running; a time-up already queued by the browser drops nothing', () => {
    const s = screen([passing(1, 4000)]);
    s.withdraw(1);
    expect(s.timers.pending()).toBe(0);

    const timers = fakeTimers();
    const sent: string[] = [];
    let shownId: number | null = 7;
    const clock = toastClock(timers, () => shownId, () => sent.push('time up'));
    clock.follow(passing(7, 1000));
    // The state moved on to another toast, and the interface has not followed it yet.
    shownId = 8;
    timers.advance(1000);
    expect(sent).toEqual([]);
  });

  it('the same toast in a new state keeps its time; one that stays until answered has none', () => {
    const timers = fakeTimers();
    const sent: number[] = [];
    let shown: ToastVM | null = passing(1, 4000);
    const clock = toastClock(timers, () => shown?.id ?? null, () => sent.push(shown?.id ?? 0));
    clock.follow(shown);
    timers.advance(3000);
    clock.follow({ ...passing(1, 4000) });
    timers.advance(1000);
    expect(sent).toEqual([1]);

    shown = { id: 2, text: 'A new version is ready.', action: { label: 'Reload' }, durationMs: 0 };
    clock.follow(shown);
    expect(timers.pending()).toBe(0);
  });

  it('stop leaves no time-up behind', () => {
    const timers = fakeTimers();
    const sent: number[] = [];
    const clock = toastClock(timers, () => 1, () => sent.push(1));
    clock.follow(passing(1, 1000));
    clock.stop();
    timers.advance(5000);
    expect(sent).toEqual([]);
    expect(timers.pending()).toBe(0);
  });

  it('is what the interface times its toasts with: every state followed, the toast shown now asked at time-up, stopped on destroy', () => {
    const code = readFileSync('src/ui/index.ts', 'utf8');
    expect(code).toContain("step('toast', () => toastTimes.follow(next.toast));");
    expect(code).toContain('() => (destroyed ? null : (state.toast?.id ?? null)),');
    expect(code).toContain("() => dispatch({ type: 'toast_dismiss' }),");
    expect(code).toContain('toastTimes.stop();');
    // The only time-up the interface sends: a toast's close mark sends its own intent from the markup.
    expect(code.match(/type: 'toast_dismiss'/g)).toHaveLength(1);
  });
});

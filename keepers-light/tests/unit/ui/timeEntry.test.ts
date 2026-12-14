import { describe, expect, it } from 'vitest';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import type { InputEventLike } from '../../../src/ui/lib/inputKind';
import { ENTRY_QUIET_MS, entryStep, fieldEvent, NO_ENTRY, sentTime, shownAfter } from '../../../src/ui/lib/timeEntry';
import type { Entry, FieldEvent } from '../../../src/ui/lib/timeEntry';
import type { Handlers } from '../../../src/ui/view/context';
import { moreView } from '../../../src/ui/view/more';
import { bodyOf, codeOf, sourceOf } from '../game/source';
import { localState } from './flatten';

/**
 * fixcheck-stale-6: typing a reminder time with the keyboard on a desktop sent one settings_change
 * (and one save and one sync to the worker) per completed segment: '17:00', '17:04', '17:45',
 * '05:45' for one entry. fixcheck-stale-2: a cleared field was neither sent nor put back, so it
 * stayed empty beside a kept time, in a stale copy without the notice. The rules (src/ui/lib/
 * timeEntry.ts): one entry is one change, sent when it is finished; a finished entry that is not a
 * clock time sends nothing; after any finished entry the field shows the kept time.
 */

const key = (name: string): FieldEvent => ({ kind: 'key', key: name });
const PRESS: FieldEvent = { kind: 'press' };
const CHANGE: FieldEvent = { kind: 'change' };
const LEAVE: FieldEvent = { kind: 'leave' };
const QUIET: FieldEvent = { kind: 'quiet' };
const HIDDEN: FieldEvent = { kind: 'hidden' };

/** What a run of events does: after which of them (by index) an entry was finished, and whether the quiet clock is left running. */
function run(events: readonly FieldEvent[], from: Entry = NO_ENTRY): { finished: number[]; entry: Entry; clockRuns: boolean } {
  let entry = from;
  let clockRuns = false;
  const finished: number[] = [];
  events.forEach((event, index) => {
    // The quiet clock can only go off while it runs.
    if (event.kind === 'quiet') expect(clockRuns, `quiet at ${index} with no clock running`).toBe(true);
    const step = entryStep(entry, event);
    entry = step.entry;
    if (step.clock === 'restart') clockRuns = true;
    if (step.clock === 'stop') clockRuns = false;
    if (step.finish) finished.push(index);
    // The clock runs exactly while an entry waits.
    expect(clockRuns, `clock after event ${index}`).toBe(entry.pending);
  });
  return { finished, entry, clockRuns };
}

/** A desktop Chromium: a click on the hour, then 0 5 4 5 a. A change follows each completed segment. */
const TYPED_0545: readonly FieldEvent[] = [PRESS, key('0'), key('5'), CHANGE, key('4'), key('5'), CHANGE, key('a'), CHANGE];

describe('one entry typed with the keyboard is one change', () => {
  it('waits for the whole time: nothing is sent while its segments are typed', () => {
    const typed = run(TYPED_0545);
    expect(typed.finished).toEqual([]);
    expect(typed.entry).toEqual({ typing: true, pending: true });
  });

  it.each([
    ['the field is still for a moment', [QUIET]],
    ['Enter is pressed', [key('Enter')]],
    ['the focus leaves it with Tab', [key('Tab'), LEAVE]],
    ['the focus leaves it for a click elsewhere', [LEAVE]],
    ['the page is hidden', [HIDDEN]],
  ])('is sent once when %s', (_, ending) => {
    const events = [...TYPED_0545, ...ending];
    const typed = run(events);
    expect(typed.finished).toEqual([events.length - 1]);
    expect(typed.entry).toEqual(NO_ENTRY);
    expect(typed.clockRuns).toBe(false);
  });

  it('is never finished in the middle: no key and no change ends it, however they come', () => {
    const middle: FieldEvent[] = [key('0'), CHANGE, key('ArrowUp'), CHANGE, key('Backspace'), CHANGE, key('ArrowRight'), key('7'), CHANGE, CHANGE, key('p')];
    for (let length = 1; length <= middle.length; length++) expect(run(middle.slice(0, length)).finished, `after ${length}`).toEqual([]);
  });

  it('each key and each change starts the quiet wait again', () => {
    let entry = run([key('0'), CHANGE]).entry;
    for (const event of [key('4'), CHANGE, key('ArrowUp'), CHANGE]) {
      const step = entryStep(entry, event);
      expect(step.clock, event.kind).toBe('restart');
      expect(step.finish).toBe(false);
      entry = step.entry;
    }
  });

  it('a click on another segment in the middle keeps the entry waiting and its clock running', () => {
    const typed = run([key('0'), key('5'), CHANGE, PRESS, key('4'), key('5'), CHANGE]);
    expect(typed.finished).toEqual([]);
    expect(entryStep(run([key('0'), key('5'), CHANGE]).entry, PRESS).clock).toBe('keep');
    expect(run([key('0'), key('5'), CHANGE, PRESS, key('4'), CHANGE, QUIET]).finished).toEqual([6]);
  });

  it('a second entry after the first was sent is a change of its own', () => {
    expect(run([...TYPED_0545, LEAVE, key('ArrowUp'), CHANGE, QUIET]).finished).toEqual([9, 12]);
  });

  it('a cleared hour (Backspace) waits like any typing, and ends with the entry', () => {
    expect(run([PRESS, key('Backspace'), CHANGE]).finished).toEqual([]);
    expect(run([PRESS, key('Backspace'), CHANGE, key('Tab'), LEAVE]).finished).toEqual([4]);
  });
});

describe('a picker, a tap or a filled-in value is sent at once', () => {
  it('a touch or pointer picker: one change when the player is done', () => {
    expect(run([PRESS, CHANGE]).finished).toEqual([1]);
    expect(run([PRESS, CHANGE]).entry).toEqual(NO_ENTRY);
  });

  it('a value set without a key or a press in the field (the phone pickers, an automated fill)', () => {
    expect(run([CHANGE]).finished).toEqual([0]);
  });

  it('a picker opened with a click after some typing sends the picked time at once, the typed one with it', () => {
    expect(run([key('0'), key('5'), CHANGE, PRESS, CHANGE]).finished).toEqual([4]);
  });

  it('after a typed entry was sent, a picker is at once again', () => {
    expect(run([key('0'), CHANGE, LEAVE, CHANGE]).finished).toEqual([2, 3]);
  });
});

describe('nothing is finished where nothing was typed', () => {
  it.each([
    ['Enter', key('Enter')],
    ['the focus leaving', LEAVE],
    ['the page hidden', HIDDEN],
  ])('%s with no change waiting sends nothing (in a stale copy it would bring the notice back for nothing)', (_, event) => {
    expect(run([event]).finished).toEqual([]);
    expect(run([PRESS, key('Tab'), event]).finished).toEqual([]);
    expect(run([...TYPED_0545, QUIET, event]).finished).toEqual([9]);
  });

  it('a key pressed and the focus moved on sends nothing', () => {
    expect(run([key('ArrowLeft'), key('Tab'), LEAVE]).finished).toEqual([]);
  });
});

describe('what an event on the field means', () => {
  const keydown = (name: unknown, extra: Partial<InputEventLike> = {}): InputEventLike => ({ type: 'keydown', isTrusted: true, key: name, ctrlKey: false, metaKey: false, altKey: false, ...extra });

  it('a key that is keyboard use, by its name', () => {
    expect(fieldEvent(keydown('Enter'))).toEqual({ kind: 'key', key: 'Enter' });
    expect(fieldEvent(keydown('5'))).toEqual({ kind: 'key', key: '5' });
    expect(fieldEvent(keydown(undefined))).toEqual({ kind: 'key', key: '' });
  });

  it('not a modifier alone, a browser shortcut, or a key a script made', () => {
    expect(fieldEvent(keydown('Shift'))).toBeNull();
    expect(fieldEvent(keydown('v', { ctrlKey: true }))).toBeNull();
    expect(fieldEvent(keydown('ArrowDown', { altKey: true }))).toBeNull();
    expect(fieldEvent(keydown('5', { isTrusted: false }))).toBeNull();
  });

  it('a press, a change, the focus leaving; nothing else', () => {
    expect(fieldEvent({ type: 'pointerdown', isTrusted: true })).toEqual(PRESS);
    expect(fieldEvent({ type: 'pointerdown', isTrusted: false })).toBeNull();
    // A value set by a script still changed the field.
    expect(fieldEvent({ type: 'change', isTrusted: false })).toEqual(CHANGE);
    expect(fieldEvent({ type: 'blur', isTrusted: true })).toEqual(LEAVE);
    expect(fieldEvent({ type: 'input', isTrusted: true })).toBeNull();
    expect(fieldEvent({ type: 'focus', isTrusted: true })).toBeNull();
  });
});

describe('what a finished entry sends and what the field then shows', () => {
  it('sends a clock time and nothing else', () => {
    expect(sentTime('05:45')).toBe('05:45');
    expect(sentTime('00:00')).toBe('00:00');
    expect(sentTime('')).toBeNull();
    expect(sentTime('5:45')).toBeNull();
    expect(sentTime('24:00')).toBeNull();
  });

  it('shows the kept time where the field holds anything else: a clear, a time that was not kept', () => {
    expect(shownAfter('', '06:45')).toBe('06:45');
    expect(shownAfter('05:45', '20:00')).toBe('20:00');
    expect(shownAfter('05:45', '05:45')).toBeNull();
    expect(shownAfter('', null)).toBeNull();
  });

  it('waits a second and a half', () => {
    expect(ENTRY_QUIET_MS).toBe(1500);
  });
});

describe('wired in', () => {
  it('the time field in More hands its change, keys, presses and blur to the one handler', () => {
    const bound: Record<string, unknown> = {};
    const reminderTime = (): void => undefined;
    const on = new Proxy({} as Handlers, { get: (_, name) => (name === 'reminderTime' ? reminderTime : () => undefined) });
    // The template of the field: its static parts, with the handler bound after each `@event=`.
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (value === null || typeof value !== 'object') return;
      const { strings, values } = value as { strings?: readonly string[]; values?: readonly unknown[] };
      if (strings === undefined || values === undefined) return;
      if (strings.join('').includes('data-reminder-time')) {
        strings.forEach((text, i) => {
          const binding = /@([a-z]+)=$/.exec(text);
          if (binding) bound[binding[1]!] = values[i];
        });
      }
      values.forEach(visit);
    };
    visit(moreView(FIXTURES['more']!(), localState(), on));
    expect(Object.keys(bound).sort()).toEqual(['blur', 'change', 'keydown', 'pointerdown']);
    for (const handler of Object.values(bound)) expect(handler).toBe(reminderTime);
  });

  it('every event on the field goes through the entry, and a finished entry always puts the kept time back', () => {
    const ui = codeOf(sourceOf('src/ui/index.ts'));
    const handler = bodyOf(ui, /reminderTime: \(event\) => \{/);
    expect(handler).toContain('fieldEvent(event)');
    expect(handler).toContain('onTimeField(');
    expect(handler).not.toContain('dispatch(');
    const finish = bodyOf(ui, /const finishTimeEntry = \(field: HTMLInputElement\): void => \{/);
    expect(finish).toContain('sentTime(field.value)');
    expect(finish).toContain('shownAfter(field.value');
    // fixcheck-stale-2: a return before the put-back left a cleared field empty.
    expect(finish).not.toMatch(/\breturn\b/);
  });

  it('the page leaving is heard before src/main.ts saves and ends the session', () => {
    const ui = codeOf(sourceOf('src/ui/index.ts'));
    // A tab put away: visibilitychange goes to the document, so the window hears it first in the capture phase.
    expect(ui).toContain("window.addEventListener('visibilitychange', onLeaving, true);");
    expect(ui).toContain("window.addEventListener('pagehide', onLeaving, true);");
    expect(ui).toContain("window.removeEventListener('visibilitychange', onLeaving, true);");
    expect(ui).toContain("window.removeEventListener('pagehide', onLeaving, true);");
    // A page closed, reloaded or sent elsewhere: Chromium gives pagehide to the window's listeners in
    // the order they were added, src/main.ts's first, so the entry goes at beforeunload, heard while one waits.
    const step = bodyOf(ui, /const onTimeField = \(field: HTMLInputElement, happened: FieldEvent\): void => \{/);
    expect(step).toContain("if (waiting !== null && timeField === null) window.addEventListener('beforeunload', onLeaving, true);");
    expect(step).toContain("if (waiting === null && timeField !== null) window.removeEventListener('beforeunload', onLeaving, true);");
    expect(ui).toContain("window.removeEventListener('beforeunload', onLeaving, true);\n      for (const name of Object.values(BODY_CLASSES))");
    const leaving = bodyOf(ui, /const onLeaving = \(event: Event\): void => \{/);
    expect(leaving).toContain("event.type !== 'visibilitychange' || document.visibilityState === 'hidden'");
    const main = codeOf(sourceOf('src/main.ts'));
    expect(main).toMatch(/document\.addEventListener\('visibilitychange', \(\) => \{\s*if \(document\.visibilityState === 'hidden'\) app\.pageHidden\(\);/);
    expect(main).toMatch(/window\.addEventListener\('pagehide', \(\) => app\.pageHidden\(\)\);/);
    expect(main).not.toContain("'beforeunload'");
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStepRunner, rethrowLater, systemReducesMotion } from '../../../src/ui/lib/guard';
import { bodyOf, codeOf, sourceOf } from '../game/source';

/**
 * Review finding quality-4. The interface asked `matchMedia` inside its reaction to a state
 * change, before the redraw was scheduled, with only a `typeof` guard: a `matchMedia` that
 * throws stopped every redraw after it (the prologue sheet stayed up, the tabs did not answer).
 */
describe('the system\'s motion setting', () => {
  it('is read through matchMedia, called on the page it belongs to', () => {
    const asked: string[] = [];
    const host = {
      matchMedia(this: unknown, query: string): { matches: boolean } {
        // A matchMedia taken off the window and called bare throws "Illegal invocation".
        if (this !== host) throw new TypeError('Illegal invocation');
        asked.push(query);
        return { matches: true };
      },
    };
    expect(systemReducesMotion(host)).toBe(true);
    expect(asked).toEqual(['(prefers-reduced-motion: reduce)']);
    expect(systemReducesMotion({ matchMedia: () => ({ matches: false }) })).toBe(false);
  });

  it('is "no" where matchMedia throws, is missing, or cannot even be looked at', () => {
    expect(
      systemReducesMotion({
        matchMedia: () => {
          throw new Error('no matchMedia here');
        },
      }),
    ).toBe(false);
    expect(systemReducesMotion({})).toBe(false);
    expect(systemReducesMotion(undefined)).toBe(false);
    const guarded = {
      get matchMedia(): (query: string) => { matches: boolean } {
        throw new Error('SecurityError');
      },
    };
    expect(systemReducesMotion(guarded)).toBe(false);
    // An answer that is not a list of matches is not a yes.
    expect(systemReducesMotion({ matchMedia: () => ({}) as { matches: boolean } })).toBe(false);
  });
});

describe('the steps of a reaction to the state', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a step that throws once stops only itself: the steps after it and the redraw still run', () => {
    const reports: unknown[] = [];
    const step = createStepRunner((error) => reports.push(error));
    const ran: string[] = [];
    let refuse = true;
    const react = (): void => {
      step('toast', () => ran.push('toast'));
      step('sheet', () => {
        if (refuse) {
          refuse = false;
          throw new Error('the browser refused');
        }
        ran.push('sheet');
      });
      step('focus', () => ran.push('focus'));
      ran.push('redraw scheduled');
    };

    react();
    expect(ran).toEqual(['toast', 'focus', 'redraw scheduled']);
    expect(reports).toEqual([new Error('the browser refused')]);

    ran.length = 0;
    react();
    expect(ran).toEqual(['toast', 'sheet', 'focus', 'redraw scheduled']);
    expect(reports).toHaveLength(1);
  });

  it('a step that fails at every change is reported once; another step that fails is reported too', () => {
    const reports: string[] = [];
    const step = createStepRunner((error) => reports.push((error as Error).message));
    for (let change = 0; change < 5; change++) {
      step('announcer', () => {
        throw new Error('announcer');
      });
      step('focus', () => undefined);
    }
    step('focus', () => {
      throw new Error('focus');
    });
    expect(reports).toEqual(['announcer', 'focus']);
  });

  it('reports through the page\'s error path: thrown again from a fresh task, not in the middle of the reaction', () => {
    vi.useFakeTimers();
    const error = new Error('refused');
    const step = createStepRunner();
    expect(() => step('sheet', () => {
      throw error;
    })).not.toThrow();
    expect(() => vi.runOnlyPendingTimers()).toThrow(error);

    rethrowLater('a string, too');
    expect(() => vi.runOnlyPendingTimers()).toThrow('a string, too');
  });

  it('the interface runs its steps through the runner and always schedules the redraw', () => {
    const code = codeOf(sourceOf('src/ui/index.ts'));
    // No bare call to matchMedia is left: the one question goes through the guarded helper.
    expect(code).not.toMatch(/(?<!\.)\bmatchMedia\s*\(/);
    expect(code).toMatch(/const reducedMotion = \(\): boolean => state\.look\.reduceMotion \|\| systemReducesMotion\(window\);/);
    expect(code).toMatch(/const step = createStepRunner\(\);/);

    const onState = bodyOf(code, /const onState = \(next: AppState, previous: AppState \| null\): void => \{/);
    for (const name of ['toast', 'sheet', 'tab', 'popover', 'house card']) expect(onState).toContain(`step('${name}', `);
    expect(onState).not.toMatch(/^\s*(syncToast|syncSheet|followHouseCard|leaveJournal)\(/m);
    // The redraw is scheduled last, outside every step.
    expect(onState.trimEnd().endsWith('schedule();')).toBe(true);

    const draw = bodyOf(code, /function renderNow\(\): void \{/);
    for (const name of ['header', 'tabs', 'layer', 'announcer', 'focus', 'done timer']) expect(draw).toContain(`step('${name}', `);
    expect(draw).not.toMatch(/^\s*(render|moveFocus|syncDoneTimer|announce|syncNoticeRoom)\(/m);
  });
});

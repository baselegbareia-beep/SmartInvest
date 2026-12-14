import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AppState, Sheet } from '../../../src/app/state';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { STAGE_TOP, TOAST_CLEAR, TOAST_MAP, TOAST_TOP, toastPlace, topWithin } from '../../../src/ui/lib/notice';
import { layerView } from '../../../src/ui/view/overlay';
import { bodyOf, codeOf, sourceOf } from '../game/source';
import { localState, markup, noHandlers } from './flatten';

/**
 * Playtest-4. On the play tabs the toast rests over the caption's place, and a lit board shows
 * its stars and result line there: the rare lantern's toast, the mended streak's toast and
 * "Copied" covered the reward for five to six seconds.
 */
const COPIED = { id: 7, text: 'Copied. Paste it wherever you like.', action: null, durationMs: 5000 };

function fixture(name: string, extra: Partial<AppState> = {}): AppState {
  return { ...FIXTURES[name]!(), toast: COPIED, ...extra };
}

/** The class list of the toast row as the layer draws it. */
function rowClass(state: AppState, sheet: Sheet | null = state.sheet, sheetLeaving = false): string {
  const found = /<div class="toasts ?([^"]*)" aria-live="polite">/.exec(markup(layerView(state, sheet, localState({ sheetLeaving }), noHandlers)));
  expect(found, 'the toast row').not.toBeNull();
  return found![1]!.trim();
}

describe('where the toast rests', () => {
  it('clear of a lit Night Watch board\'s result, whichever toast it is', () => {
    const lit = fixture('watch-result');
    expect(lit.play.result).not.toBeNull();
    expect(rowClass(lit)).toBe(TOAST_CLEAR);
    expect(rowClass({ ...lit, toast: { ...COPIED, text: 'A rare lantern. Its glass is yours now: Sea glass. You can wear it in More.' } })).toBe(TOAST_CLEAR);
    expect(rowClass({ ...lit, toast: null })).toBe(TOAST_CLEAR);
  });

  it('clear of tonight\'s result too, where tonight\'s board shows one', () => {
    const lit = fixture('watch-result');
    expect(rowClass({ ...lit, tab: 'tonight' })).toBe(TOAST_CLEAR);
  });

  it('in its usual place over a board in play, a finished night, the Journal and More', () => {
    for (const name of ['tonight', 'watch', 'stuck', 'done', 'challenge']) {
      const state = fixture(name);
      expect(state.play.result, name).toBeNull();
      expect(rowClass(state), name).toBe('');
    }
    const lit = fixture('watch-result');
    for (const tab of ['journal', 'more'] as const) expect(rowClass({ ...lit, tab }), tab).toBe('');
  });

  /**
   * FIX-TOASTS item 6 (toast-layout-7): while Night Watch is closed its cover fills the stage, and
   * its one button, "Go to tonight's puzzle", stood under a long toast at 320 x 568 with large text.
   */
  it('clear of the closed Night Watch\'s cover, at the top of the stage as over a lit board', () => {
    const locked = fixture('watch-locked');
    expect(locked.play.locked).not.toBeNull();
    expect(locked.play.result).toBeNull();
    expect(rowClass(locked)).toBe(TOAST_CLEAR);
    expect(rowClass({ ...locked, toast: null })).toBe(TOAST_CLEAR);
  });

  /**
   * FIX-TOASTS item 4 (toast-layout-5): on the Island tab the toast's usual place lay over the panel
   * under the map, over a house card's "Read page", its steps and its close mark.
   */
  it('at the top of the map on the Island tab, with a house card open or not', () => {
    const island = fixture('island-plain');
    expect(rowClass(island)).toBe(TOAST_MAP);
    const lit = fixture('watch-result');
    expect(rowClass({ ...lit, tab: 'island' })).toBe(TOAST_MAP);
  });

  it('at the top while a sheet is open, and clear of the result as soon as the sheet starts to leave', () => {
    const lit = fixture('watch-result');
    const sheet = FIXTURES['sheet-daily']!().sheet;
    expect(sheet).not.toBeNull();
    expect(rowClass({ ...lit, sheet }, sheet)).toBe(TOAST_TOP);
    expect(rowClass(lit, sheet, true)).toBe(TOAST_CLEAR);
  });

  it('decides from the tab, the result and the cover alone', () => {
    const play = FIXTURES['watch-result']!().play;
    expect(toastPlace({ tab: 'watch', play }, false)).toBe(TOAST_CLEAR);
    expect(toastPlace({ tab: 'watch', play }, true)).toBe(TOAST_TOP);
    expect(toastPlace({ tab: 'watch', play: { ...play, result: null } }, false)).toBe('');
    expect(toastPlace({ tab: 'journal', play }, false)).toBe('');
    expect(toastPlace({ tab: 'island', play }, false)).toBe(TOAST_MAP);
    expect(toastPlace({ tab: 'island', play }, true)).toBe(TOAST_TOP);
    const closed = FIXTURES['watch-locked']!().play;
    expect(toastPlace({ tab: 'watch', play: closed }, false)).toBe(TOAST_CLEAR);
    expect(toastPlace({ tab: 'watch', play: closed }, true)).toBe(TOAST_TOP);
    // The cover is drawn on the Night Watch tab only.
    expect(toastPlace({ tab: 'tonight', play: closed }, false)).toBe('');
  });
});

describe('the top of the stage, where the cleared toast rests', () => {
  const root = { left: 0, right: 390, top: 0, bottom: 844 };

  it('is the distance from the top of the layer to the top of the stage, in whole px', () => {
    expect(topWithin(root, { left: 0, right: 390, top: 96.4, bottom: 640 })).toBe(96);
    expect(topWithin({ ...root, top: 10 }, { left: 0, right: 390, top: 120.6, bottom: 640 })).toBe(111);
    expect(topWithin(root, { left: 0, right: 390, top: -4, bottom: 640 })).toBe(0);
  });

  it('is measured after every draw while the toast row is cleared, and on a resize while a result is shown', () => {
    const code = codeOf(sourceOf('src/ui/index.ts'));
    const measure = bodyOf(code, /const syncStageTop = \(\): void => \{/);
    expect(measure).toContain('!row.classList.contains(TOAST_CLEAR)');
    expect(measure).toContain('topWithin(shell.layer.getBoundingClientRect(), shell.stage.getBoundingClientRect())');
    expect(measure).toContain('shell.el.style.setProperty(STAGE_TOP, `${top}px`)');
    expect(bodyOf(code, /function renderNow\(\): void \{/)).toMatch(/step\('layer', [^\n]+\n[\s\S]*step\('stage top', syncStageTop\)/);
    expect(bodyOf(code, /const onResize = \(\): void => \{/)).toContain('state.play.result !== null');
  });

  it('the stylesheet places the cleared toast by the measured top, on the play tabs only, and a phone on its side keeps its own place', () => {
    const css = readFileSync('src/ui/styles/overlay.css', 'utf8');
    expect(STAGE_TOP).toBe('--stage-top');
    const rule = /\.kl:is\(\[data-view='tonight'\], \[data-view='watch'\]\) \.toasts\.toasts--clear \{\s*top: calc\(var\(--stage-top, 0px\) \+ 8px\);\s*bottom: auto;\s*\}/.exec(css);
    expect(rule).not.toBeNull();
    // The landscape rule for the toast comes later at the same weight and sets top and bottom itself.
    const landscape = css.indexOf("@media (orientation: landscape) and (max-height: 500px)");
    expect(landscape).toBeGreaterThan(rule!.index);
    expect(css.slice(landscape)).toMatch(/\.kl:is\(\[data-view='tonight'\], \[data-view='watch'\]\) \.toasts:not\(\.toasts--top\) \{\s*top: [^;]+;\s*right: 8px;\s*bottom: auto;/);
  });
});

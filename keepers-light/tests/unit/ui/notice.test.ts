import { describe, expect, it } from 'vitest';
import type { AppState, ToastVM } from '../../../src/app/state';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { coveredFoot, noticeStays, scrollViewClass, UNDER_NOTICE, type Box } from '../../../src/ui/lib/notice';
import { journalView } from '../../../src/ui/view/journal';
import { moreView } from '../../../src/ui/view/more';
import { localState, markup, noHandlers } from './flatten';

/**
 * fixcheck-app-5: a notice that stays (this copy is out of date, a new version is ready) must
 * not hide the last control of a scrolling view.
 */

const staying: ToastVM = { id: 7, text: 'A new version is ready.', action: { label: 'Reload' }, durationMs: 0 };
const passing: ToastVM = { id: 8, text: 'Copied.', action: null, durationMs: 4000 };

describe('a notice that stays', () => {
  it('is one that does not leave by itself', () => {
    expect(noticeStays(staying)).toBe(true);
    expect(noticeStays({ ...staying, action: null })).toBe(true);
    expect(noticeStays(passing)).toBe(false);
    expect(noticeStays(null)).toBe(false);
  });

  it('marks a scrolling view for as long as it is shown, and only then', () => {
    expect(UNDER_NOTICE).toBe('is-under-notice');
    expect(scrollViewClass('more', staying)).toBe('more is-under-notice');
    expect(scrollViewClass('journal', staying)).toBe('journal is-under-notice');
    expect(scrollViewClass('more', passing)).toBe('more');
    expect(scrollViewClass('more', null)).toBe('more');
  });

  it('More and the Journal carry the mark on the element that holds their last control', () => {
    const withToast = (name: string, toast: ToastVM | null): AppState => ({ ...FIXTURES[name]!(), toast });
    const more = (toast: ToastVM | null): string => markup(moreView(withToast('more', toast), localState(), noHandlers));
    const journal = (toast: ToastVM | null): string => markup(journalView(withToast('journal', toast), localState(), noHandlers));

    expect(more(staying)).toMatch(/^<div class=more is-under-notice>/);
    expect(journal(staying)).toMatch(/^<div class=journal is-under-notice>/);
    // "Erase progress" is inside that element, at its end.
    expect(more(staying)).toMatch(/data-erase=arm[^<]*>Erase progress<\/button>(\s*<\/\w+>)*$/);

    for (const toast of [passing, null]) {
      expect(more(toast)).toMatch(/^<div class=more>/);
      expect(journal(toast)).toMatch(/^<div class=journal>/);
      expect(more(toast) + journal(toast)).not.toContain(UNDER_NOTICE);
    }
  });
});

describe('the room a scrolling view makes under the notice', () => {
  // A phone held upright, 390 x 844: the view between the header and the tab bar, the notice's row over its foot.
  const view: Box = { left: 0, right: 390, top: 62, bottom: 786 };
  const row = (top: number, bottom: number): Box => ({ left: 12, right: 378, top, bottom });

  it('is what the notice covers of the view\'s foot: from its upper edge to the view\'s lower edge', () => {
    expect(coveredFoot(view, row(712, 778))).toBe(74);
    // A notice folded over more lines covers more.
    expect(coveredFoot(view, row(650, 778))).toBe(136);
    // Part of a pixel counts as a whole one: the control must come clear.
    expect(coveredFoot(view, row(711.4, 777.4))).toBe(75);
    // The notice may reach below the view (over the tab bar); only the view's own foot counts.
    expect(coveredFoot(view, row(760, 820))).toBe(26);
  });

  it('is nothing where the notice does not lie over the view\'s foot', () => {
    // A phone on its side: the notice rests in the column beside the view.
    expect(coveredFoot({ left: 56, right: 500, top: 0, bottom: 390 }, { left: 508, right: 836, top: 62, bottom: 128 })).toBe(0);
    // Moved to the top while a sheet is open: it begins above the view.
    expect(coveredFoot(view, row(12, 78))).toBe(0);
    expect(coveredFoot(view, row(12, 48))).toBe(0);
    // Wholly below the view.
    expect(coveredFoot(view, row(790, 840))).toBe(0);
    // Edge to edge is not over it.
    expect(coveredFoot(view, row(786, 840))).toBe(0);
    expect(coveredFoot(view, { left: 390, right: 700, top: 700, bottom: 780 })).toBe(0);
  });
});

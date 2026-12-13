import { describe, expect, it } from 'vitest';
import { popoverAfterState, popoverAfterTap } from '../../../src/ui/lib/popover';

describe('streak popover (ui-2: one tap, one thing)', () => {
  it('opens on a tap when the app does not answer with a sheet', () => {
    expect(popoverAfterTap(false, false)).toBe(true);
  });

  it('stays shut when the app answers the tap with a sheet (a resting streak)', () => {
    expect(popoverAfterTap(false, true)).toBe(false);
  });

  it('shuts on a second tap', () => {
    expect(popoverAfterTap(true, false)).toBe(false);
    expect(popoverAfterTap(true, true)).toBe(false);
  });

  it('stays open through a change of state that leaves the screen alone', () => {
    expect(popoverAfterState(true, { sheetOpen: false, tabChanged: false, hasStreak: true })).toBe(true);
  });

  it('shuts whenever any sheet opens', () => {
    expect(popoverAfterState(true, { sheetOpen: true, tabChanged: false, hasStreak: true })).toBe(false);
  });

  it('shuts when the tab changes or the chip goes away', () => {
    expect(popoverAfterState(true, { sheetOpen: false, tabChanged: true, hasStreak: true })).toBe(false);
    expect(popoverAfterState(true, { sheetOpen: false, tabChanged: false, hasStreak: false })).toBe(false);
  });

  it('never opens by itself', () => {
    expect(popoverAfterState(false, { sheetOpen: false, tabChanged: false, hasStreak: true })).toBe(false);
  });
});

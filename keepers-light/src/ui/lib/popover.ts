/**
 * The streak popover: one small surface under the chip, never drawn together with a sheet.
 *
 * A tap on the chip is first reported to the app. If the app answers that tap with a sheet (a
 * resting streak opens the mend-or-start-fresh sheet), the sheet is the answer and the popover
 * stays shut; otherwise the tap opens the popover, or shuts it when it was open.
 */
export function popoverAfterTap(wasOpen: boolean, sheetOpen: boolean): boolean {
  return !wasOpen && !sheetOpen;
}

/** A popover survives a change of state only while nothing else has taken the screen. */
export function popoverAfterState(open: boolean, change: { sheetOpen: boolean; tabChanged: boolean; hasStreak: boolean }): boolean {
  return open && !change.sheetOpen && !change.tabChanged && change.hasStreak;
}

import type { TabId } from '../../app/state';

/** Where a page card is shown. Its "Read more" state is remembered per scope. */
export type CardScope = 'journal' | 'sheet';

/**
 * What the interface remembers on its own: which things are folded open, nothing more. None of it
 * is game state and none of it outlives the page.
 */
export interface LocalState {
  /** Cards whose longer text is open, as `<scope>:<read id>`. */
  expanded: Set<string>;
  streakOpen: boolean;
  eraseArmed: boolean;
  debugOpen: boolean;
  /** The time chosen on the reminder offer, 'HH:MM'. */
  promptTime: string;
  /** The last tab that showed the stage; its panel stays laid out under the Journal and More tabs. */
  stageTab: Exclude<TabId, 'journal' | 'more'>;
  /** The sheet is fading out: it is still drawn but no longer takes input. */
  sheetLeaving: boolean;
  /**
   * The sheet on top has just come in (it opened, or took the place of another): its stars come one
   * by one and its season bar fills. False once it is on top again after the share sheet that lay
   * over it closed: it comes back as it was left.
   */
  sheetEntrance: boolean;
  /**
   * The lit lanterns counter rose to the number it shows (a lantern lit), so the number pops. False
   * when it fell to it (a step back, a restart, another board).
   */
  litRose: boolean;
  /** Wall-clock time of this render, for "The next island arrives at ...". */
  nowMs: number;
}

export function expandedKey(scope: CardScope, readId: string): string {
  return `${scope}:${readId}`;
}

/**
 * Event handlers, created once so that templates never allocate listeners while rendering. Each
 * reads what it needs from `data-*` attributes of the element it is bound to.
 */
export interface Handlers {
  readonly tab: (event: Event) => void;
  readonly control: (event: Event) => void;
  readonly streak: (event: Event) => void;
  readonly toggleCard: (event: Event) => void;
  readonly sheetAction: (event: Event) => void;
  readonly scrim: (event: Event) => void;
  readonly promptTime: (event: Event) => void;
  readonly selectAll: (event: Event) => void;
  readonly houseStep: (event: Event) => void;
  readonly houseClose: (event: Event) => void;
  readonly readPage: (event: Event) => void;
  readonly glass: (event: Event) => void;
  readonly setting: (event: Event) => void;
  readonly reminderToggle: (event: Event) => void;
  readonly reminderTime: (event: Event) => void;
  readonly simple: (event: Event) => void;
  /** First tap arms, second tap erases. */
  readonly eraseArm: (event: Event) => void;
  readonly eraseCancel: (event: Event) => void;
  readonly debugToggle: (event: Event) => void;
  readonly debugAction: (event: Event) => void;
  /** Any tap on the layer over the island after tonight's win: go on to the done sheet at once. */
  readonly interludeSkip: (event: Event) => void;
}

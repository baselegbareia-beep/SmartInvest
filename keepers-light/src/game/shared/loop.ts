import type Phaser from 'phaser';

/**
 * How the game's loop counts time: the `fps` of the game config, read by Phaser 4.2.1's TimeStep.
 *
 * The scenes' clocks advance by the loop's count of each frame, not by the wall clock: every timer
 * (the win's beats, a hint's lifetime) and whatever a scene moves in update() by the frame's delta
 * (the line growing to the finger, the ghost's replay, sounds waiting for their moment). Tweens are
 * not: Phaser's tween manager counts them on the wall clock. For `panicMax` frames after the game
 * starts, the window regains focus or the page is shown again (120 by default) Phaser counts every
 * frame as at most a sixtieth of a second, so on a phone drawing 30 frames a second (iOS Low Power
 * Mode) all of it would run at half speed for four seconds after each return. With `panicMax` 0
 * the count follows the frames' real time from the first frame on.
 *
 * A frame longer than 1000 / `min` ms (200 ms: a stall, a page coming back) is still counted as an
 * ordinary one, as Phaser does by default, so that nothing jumps.
 */
export function loopTiming(): Phaser.Types.Core.FPSConfig {
  return { min: 5, panicMax: 0 };
}

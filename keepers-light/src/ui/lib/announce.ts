import type { AppState, PlayVM } from '../../app/state';
import { CAPTIONS } from '../../content/strings';

/**
 * What a screen reader should hear without being asked: a finished board, a refused move, or the
 * answer to a hint. A hint that points the way on has a calm caption like any other line under
 * the board, but it answers a key the player pressed (H), so it is spoken too. Every other calm
 * caption stays silent.
 */
export function announcement(play: PlayVM): string {
  if (play.result !== null) return `${play.result.stars} of 3 stars. ${play.result.text}`;
  const { text, tone } = play.caption;
  return tone === 'notice' || text === CAPTIONS.hintForward ? text : '';
}

/**
 * True when a change of state repeats the caption that is already showing: the move was refused
 * again for the same reason, or the hint was asked for again. The app answers each of those with
 * a new caption object of the same words, and that is all there is to see: a caption that is
 * rebuilt while a tab, a sheet or a toast changes is the app redrawing for another reason.
 */
export function saysAgain(next: AppState, previous: AppState): boolean {
  const before = previous.play.caption;
  const after = next.play.caption;
  return (
    after !== before &&
    after.text === before.text &&
    after.tone === before.tone &&
    next.play.result === null &&
    previous.play.result === null &&
    next.tab === previous.tab &&
    (next.sheet === null) === (previous.sheet === null) &&
    (next.toast?.id ?? null) === (previous.toast?.id ?? null)
  );
}

/**
 * What to do with the live region on a redraw. A live region speaks only when its text changes,
 * so the same words are said again by emptying it and filling it on the next frame.
 *
 *   keep     nothing new to say
 *   say      put `say` in the region (an empty string silences it)
 *   repeat   empty the region now and put the same words back on the next frame
 */
export type LiveStep = 'keep' | 'say' | 'repeat';

export function liveStep(spoken: string, say: string, again: boolean): LiveStep {
  if (say !== spoken) return 'say';
  return again && say !== '' ? 'repeat' : 'keep';
}

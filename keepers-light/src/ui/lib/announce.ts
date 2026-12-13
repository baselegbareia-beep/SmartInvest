import type { AppState, PlayVM } from '../../app/state';

/**
 * What a screen reader should hear without being asked: the result of a finished board, or a
 * caption the app marks as spoken (a refused move, a stuck line, the answer to a hint). Every
 * other caption stays silent.
 */
export function announcement(play: PlayVM): string {
  if (play.result !== null) return `${play.result.stars} of 3 stars. ${play.result.text}`;
  return play.caption.spoken ? play.caption.text : '';
}

/** What the live region holds in a state: the board's words on the two board tabs, nothing anywhere else. */
export function spokenIn(state: AppState): string {
  return state.tab === 'tonight' || state.tab === 'watch' ? announcement(state.play) : '';
}

/**
 * What to do with the live region on a redraw. A live region speaks only when its text changes,
 * so the same words are said again by emptying it and filling it on the next frame.
 *
 *   keep     nothing new to say
 *   say      put the words in the region (an empty string silences it)
 *   repeat   empty the region now and put the same words back on the next frame
 */
export type LiveStep = 'keep' | 'say' | 'repeat';

/**
 * The step from the state that was drawn last (null before the first draw) to the state being
 * drawn. New words are said. The same words are said again when the app has given the caption
 * anew since: its serial (`caption.said`) has risen, as it does for a move refused twice for the
 * same reason or a hint asked for twice.
 */
export function liveStep(drawn: AppState | null, next: AppState): LiveStep {
  const say = spokenIn(next);
  if (say !== (drawn === null ? '' : spokenIn(drawn))) return 'say';
  const caption = next.play.caption;
  const givenAgain = drawn !== null && next.play.result === null && caption.spoken && caption.said > drawn.play.caption.said;
  return say !== '' && givenAgain ? 'repeat' : 'keep';
}

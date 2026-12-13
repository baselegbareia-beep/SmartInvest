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

/** What a key asks of the board: a step along the line, or a hint. */
export type Ask = 'move' | 'hint';

const ASKS: ReadonlyMap<string, Ask> = new Map<string, Ask>([
  ['ArrowUp', 'move'],
  ['ArrowDown', 'move'],
  ['ArrowLeft', 'move'],
  ['ArrowRight', 'move'],
  ['w', 'move'],
  ['a', 'move'],
  ['s', 'move'],
  ['d', 'move'],
  ['h', 'hint'],
]);

/**
 * The question a key puts to the board, for the keys its label names (arrows or W, A, S, D for a
 * step, H for a hint), or null. The keys that only take the line back (Z, Backspace, R) ask
 * nothing that is answered in words.
 */
export function askOf(key: string): Ask | null {
  return ASKS.get(key.length === 1 ? key.toLowerCase() : key) ?? null;
}

/**
 * True when the board has answered a question with the words that were spoken last: the move was
 * refused again for the same reason, or the hint was asked for twice. `heard` is what the live
 * region said when the question was put, `state` what the app shows once it has answered.
 *
 * The app cannot tell the interface this: a state equal to the last one is not published at all,
 * so no redraw comes and a live region that already holds the words would stay silent.
 */
export function answeredTheSame(state: AppState, heard: string): boolean {
  return (
    heard !== '' &&
    state.sheet === null &&
    (state.tab === 'tonight' || state.tab === 'watch') &&
    state.play.result === null &&
    announcement(state.play) === heard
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

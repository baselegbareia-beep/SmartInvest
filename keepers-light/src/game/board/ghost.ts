import type { ComputeHint } from '../../contracts/levels';
import { computeHint } from '../../core/hint';
import type { LevelRun } from '../../core/run';

/**
 * Where the ghost fingertip goes (first-night boards; see BoardOptions.ghost in ../contract.ts).
 *
 * The ghost answers the line the player has drawn, whatever it is, because the boards it appears
 * on may have no button and no caption:
 *
 *  - On the reference line, the untouched board included: on along the reference line. No search
 *    is needed for that, and the first thing a newcomer sees is the line the board was drawn for.
 *  - On any other line that can still be finished: on from the head, along one way to finish.
 *  - On a line that cannot be finished: back along the line, from the head to the last tile from
 *    which it can. That is the gesture that rescues the board (a drag back over the line takes
 *    tiles off), and nothing else on these boards shows it.
 *
 * Whether a line can be finished, and how, is the hint's business (core/hint.ts): the same search,
 * asked for every tile that is left instead of the few a hint shows.
 */

/**
 * The tiles the ghost traces, starting with the tile under the head, or null when there is
 * nothing to show (the board is lit). The run is not touched.
 */
export function ghostRoute(run: LevelRun, hint: ComputeHint = computeHint): number[] | null {
  if (run.complete) return null;
  const path = run.line.path;
  const reference = run.level.solution;
  if (path.length < reference.length && path.every((cell, i) => reference[i] === cell)) return reference.slice(path.length - 1);

  const answer = hint(run, run.board.landCount);
  if (answer === null) return null;
  if (answer.kind === 'forward') return answer.cells.length > 0 ? [run.line.head, ...answer.cells] : null;
  const keep = Math.max(1, Math.floor(answer.keepLength));
  return keep < path.length ? path.slice(keep - 1).reverse() : null;
}

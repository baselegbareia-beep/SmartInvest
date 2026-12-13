import { describe, expect, it } from 'vitest';
import type { AppState } from '../../../src/app/state';
import { CAPTIONS } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { createWorld, mirrorFogBoard, pondBoard, POND_STUCK, TONIGHT, veteran, type Fakes, type World } from './helpers';

/**
 * ui-11, the last piece: PlayVM.caption.said. A live region speaks only when its text changes, so
 * the app counts every answer it gives the player in a spoken caption; the interface says the
 * same words again when the count has risen (tests/unit/ui/announce.test.ts has that half).
 *
 * The board here: 0 1 2 / 3 4 5, the keeper on 0, a lantern on 1, fog on 5 until the lantern is lit.
 * Walking 3, 4 and then on to 5 is refused by the real rules, for the fog.
 */

const knowsBoth = (save: SaveData): void => {
  veteran(save);
  save.discoveries.mirror = 1;
  save.discoveries.fog = 1;
};

const foggy = (fakes: Fakes): void => {
  fakes.levels.dailies[TONIGHT] = mirrorFogBoard(`daily-${TONIGHT}`);
};

function atTheFog(): World {
  const world = createWorld({ seed: knowsBoth, prepare: foggy });
  world.view.play([3, 4]);
  return world;
}

const caption = (world: World): AppState['play']['caption'] => world.state().play.caption;

/** A state with the serial taken out, to show that two states differ in nothing else. */
function apartFromSaid(state: AppState): AppState {
  return { ...state, play: { ...state.play, caption: { ...state.play.caption, said: 0 } } };
}

describe('a caption said again (ui-11)', () => {
  it('starts at nought, and a board that says nothing leaves it there', () => {
    const world = atTheFog();
    expect(caption(world)).toEqual({ text: '', tone: 'calm', spoken: false, said: 0 });
  });

  it('a move refused again for the same reason raises the serial each time, and the state is published for that alone', () => {
    const world = atTheFog();

    world.view.step(5);
    expect(caption(world)).toEqual({ text: CAPTIONS.fog, tone: 'notice', spoken: true, said: 1 });

    // The same drag again: the same words, and nothing else in the state has changed.
    const before = world.state();
    const published = world.states.length;
    world.view.step(5);
    expect(caption(world)).toEqual({ text: CAPTIONS.fog, tone: 'notice', spoken: true, said: 2 });
    expect(world.states.length).toBe(published + 1);
    expect(apartFromSaid(world.state())).toEqual(apartFromSaid(before));

    // An arrow key is refused by the canvas with the same event as a finger.
    world.view.emit('refused', { reason: 'fog', cell: 5, must: null });
    expect(caption(world)).toMatchObject({ text: CAPTIONS.fog, said: 3 });
    world.view.emit('refused', { reason: 'fog', cell: 5, must: null });
    expect(caption(world)).toMatchObject({ text: CAPTIONS.fog, said: 4 });
  });

  it('a refusal for another reason raises it as well', () => {
    const world = atTheFog();
    world.view.step(5);
    world.view.emit('refused', { reason: 'mirror', cell: 2, must: 2 });
    expect(caption(world)).toEqual({ text: CAPTIONS.mirror(2), tone: 'notice', spoken: true, said: 2 });
    world.view.emit('refused', { reason: 'bridge_side', cell: 2, must: null });
    expect(caption(world)).toMatchObject({ text: CAPTIONS.bridgeSide, said: 3 });
  });

  it('a bump against the sea, a tile out of reach or the line itself has no words and leaves it alone', () => {
    const world = atTheFog();
    world.view.step(5);
    const published = world.states.length;
    world.view.emit('refused', { reason: 'sea', cell: 9, must: null });
    world.view.emit('refused', { reason: 'far', cell: 2, must: null });
    world.view.emit('refused', { reason: 'visited', cell: 3, must: null });
    // A step the real rules refuse without a word: back onto the line.
    world.view.step(0);
    expect(caption(world)).toEqual({ text: CAPTIONS.fog, tone: 'notice', spoken: true, said: 1 });
    expect(world.states.length).toBe(published);
  });

  it('a step, Undo and Restart take the caption away and leave the serial where it was', () => {
    const world = atTheFog();
    world.view.step(5);
    world.view.step(5);
    expect(caption(world).said).toBe(2);

    world.press('undo');
    expect(caption(world)).toEqual({ text: '', tone: 'calm', spoken: false, said: 2 });
    world.view.step(4);
    expect(caption(world).said).toBe(2);
    world.press('restart');
    expect(caption(world)).toEqual({ text: '', tone: 'calm', spoken: false, said: 2 });
    world.app.shortcut('restart');
    world.app.shortcut('undo');
    expect(caption(world).said).toBe(2);
  });

  it('an ordinary caption is not an answer: it is neither spoken nor counted', () => {
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => {
        const board = pondBoard(`daily-${TONIGHT}`);
        fakes.levels.dailies[TONIGHT] = { ...board, grade: { ...board.grade, tier: 'hard' } };
      },
    });
    expect(caption(world)).toEqual({ text: CAPTIONS.hardNight, tone: 'calm', spoken: false, said: 0 });
    world.view.step(0);
    world.press('restart');
    expect(caption(world)).toEqual({ text: CAPTIONS.hardNight, tone: 'calm', spoken: false, said: 0 });
  });

  it('every hint raises it, from the button and from the key, also when the words are the same', () => {
    const world = createWorld({ seed: veteran });
    world.press('hint');
    expect(caption(world)).toEqual({ text: CAPTIONS.hintForward, tone: 'calm', spoken: true, said: 1 });

    const before = world.state();
    world.press('hint');
    expect(caption(world)).toEqual({ text: CAPTIONS.hintForward, tone: 'calm', spoken: true, said: 2 });
    expect(apartFromSaid(world.state())).toEqual(apartFromSaid(before));

    world.app.shortcut('hint');
    expect(caption(world).said).toBe(3);

    // Off the line that can be finished, the hint points back: other words, counted the same.
    world.view.play(POND_STUCK);
    world.press('hint');
    expect(caption(world)).toEqual({ text: CAPTIONS.hintStepBack, tone: 'notice', spoken: true, said: 4 });
    world.press('hint');
    expect(caption(world).said).toBe(5);
  });

  it('the words for a stuck line are spoken and need no count: they are new whenever they appear', () => {
    const world = createWorld({ seed: veteran });
    world.view.play(POND_STUCK);
    expect(caption(world)).toEqual({ text: CAPTIONS.stuck, tone: 'notice', spoken: true, said: 0 });
    world.press('undo');
    expect(caption(world).text).toBe('');
    world.view.step(0);
    expect(caption(world)).toEqual({ text: CAPTIONS.stuck, tone: 'notice', spoken: true, said: 0 });
  });

  it('nothing is counted where the board does not answer: under a sheet, and once it is lit', () => {
    const world = createWorld({ seed: knowsBoth, prepare: foggy });
    world.view.playSolution();
    world.view.emit('refused', { reason: 'fog', cell: 5, must: null });
    expect(caption(world).said).toBe(0);
    world.view.celebrate();
    world.sheet('daily_done');
    world.press('hint');
    world.app.shortcut('hint');
    expect(caption(world).said).toBe(0);
  });

  it('belongs to the page, not to a board: it never falls, on any tab, and is not saved', async () => {
    const world = atTheFog();
    world.view.step(5);
    world.view.step(5);

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(caption(world)).toMatchObject({ text: '', spoken: false, said: 2 });
    world.press('hint');
    expect(caption(world)).toMatchObject({ text: CAPTIONS.hintForward, said: 3 });

    // Back on tonight's puzzle the refusal is still under the board, stamped with the count as it now is.
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(caption(world)).toEqual({ text: CAPTIONS.fog, tone: 'notice', spoken: true, said: 3 });
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.dispatch({ type: 'tab', tab: 'tonight' });

    const serials = world.states.map((state) => state.play.caption.said);
    expect(serials.every((value, index) => index === 0 || value >= serials[index - 1]!)).toBe(true);
    expect(JSON.stringify(world.save)).not.toContain('said');

    const again = world.reload({ prepare: foggy });
    expect(caption(again).said).toBe(0);
  });
});

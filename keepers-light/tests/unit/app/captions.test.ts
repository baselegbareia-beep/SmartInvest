import { describe, expect, it } from 'vitest';
import type { AppState } from '../../../src/app/state';
import { GAME } from '../../../src/config/game';
import { DISCOVERIES } from '../../../src/content/discoveries';
import { CAPTIONS } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import type { LevelRun } from '../../../src/core/run';
import type { Hint } from '../../../src/core/types';
import {
  createWorld,
  mirrorBoard,
  mirrorFogBoard,
  pondBoard,
  POND_STUCK,
  rowBoard,
  skipInterlude,
  TONIGHT,
  veteran,
  type Fakes,
  type World,
} from './helpers';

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
    skipInterlude(world);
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

/**
 * playtest-2: the step-back words live exactly as long as the canvas keeps its mark
 * (GameView.showHint): until the line is no longer than the hint's keepLength, or grows, or the
 * board is restarted or replaced (a return to its tab is not: see R3-2 below). The pond board:
 * 0 K 2 / 3 4 5, the line K 4 3 0 is stuck.
 */
describe('the step-back caption and its mark', () => {
  /** A hint that marks the second tile of the line (keepLength 2), as the real one does for a longer line. */
  const markOnSecond = (run: LevelRun): Hint | null =>
    run.line.path.every((cell, index) => run.level.solution[index] === cell)
      ? { kind: 'forward', cells: run.level.solution.slice(run.line.length, run.line.length + 3) }
      : { kind: 'step_back', keepLength: 2, cells: [] };

  const stepBackWords = { text: CAPTIONS.hintStepBack, tone: 'notice', spoken: true, said: 1 };

  it('stays while the line is longer than the marked part, through time and Undo, and goes on the marked tile', () => {
    const world = createWorld({ seed: veteran, computeHint: markOnSecond });
    world.view.play(POND_STUCK);
    world.press('hint');
    expect(world.view.hints.at(-1)).toMatchObject({ kind: 'step_back', keepLength: 2 });
    expect(caption(world)).toEqual(stepBackWords);

    // No timer takes it away: the old mark went after a few seconds, this one does not.
    world.advance(12_000);
    expect(caption(world)).toEqual(stepBackWords);

    // One step back: the line (K 4 3) is still longer than the marked part, the mark stays and so do the words.
    world.press('undo');
    expect(world.view.run.line.length).toBe(3);
    expect(caption(world)).toEqual(stepBackWords);

    // Back on the marked tile (K 4): the mark is gone, and so are the words, unannounced.
    world.press('undo');
    expect(world.view.run.line.length).toBe(2);
    expect(caption(world)).toEqual({ text: '', tone: 'calm', spoken: false, said: 1 });
  });

  it('goes when the line grows instead', () => {
    const world = createWorld({ seed: veteran });
    world.view.step(4);
    world.press('hint');
    expect(caption(world).text).toBe(CAPTIONS.hintStepBack);
    world.view.step(3);
    expect(caption(world).text).toBe('');
  });

  it('goes with Restart, from the button and from the key', () => {
    for (const how of ['button', 'key'] as const) {
      const world = createWorld({ seed: veteran, computeHint: markOnSecond });
      world.view.play(POND_STUCK);
      world.press('hint');
      if (how === 'button') world.press('restart');
      else world.app.shortcut('restart');
      expect(world.view.run.line.length).toBe(1);
      expect(caption(world).text).toBe('');
    }
  });

  it('goes when the board is replaced: a new board carries no mark', async () => {
    const world = createWorld({ seed: veteran, computeHint: markOnSecond });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.play(POND_STUCK);
    world.press('hint');
    expect(caption(world).text).toBe(CAPTIONS.hintStepBack);
    const marked = world.view.run;
    world.press('skip_watch');
    await world.settle();
    expect(world.view.run).not.toBe(marked);
    expect(world.view.run.line.length).toBe(1);
    expect(world.view.board.hint).toBeNull();
    expect(caption(world).text).toBe('');

    // Nor does tonight's board after a reload: the mark is not saved.
    world.dispatch({ type: 'tab', tab: 'tonight' });
    world.view.play(POND_STUCK);
    world.press('hint');
    const again = world.reload();
    expect(again.view.run.line.length).toBe(4);
    expect(again.view.boards.map((board) => board.hint ?? null)).toEqual([null]);
    expect(caption(again).text).toBe(CAPTIONS.stuck);
  });

  it('gives way to a refusal and is back once the refusal has gone, while the mark is still there', () => {
    const world = createWorld({ seed: veteran, computeHint: markOnSecond });
    world.view.play(POND_STUCK);
    world.press('hint');
    world.view.emit('refused', { reason: 'fog', cell: 5, must: null });
    expect(caption(world).text).toBe(CAPTIONS.fog);
    world.press('undo');
    expect(caption(world).text).toBe(CAPTIONS.hintStepBack);
  });
});

/**
 * Review finding R3-2 (results/review-fixcheck-round3.md): a return to the board's tab loads the
 * board again (present -> showBoard -> GameView.loadBoard), and the mark went while its words
 * stayed, then (after FIX-LAST) went with them: the player lost the mark they had asked for while
 * the line was unchanged. Putting the same run back on screen is not replacing it: the mark goes
 * back with it (BoardOptions.hint) and its words stay, and nothing is told or counted again.
 */
describe('the step-back mark across a return to its tab (R3-2)', () => {
  const markOnSecond = (run: LevelRun): Hint | null =>
    run.line.path.every((cell, index) => run.level.solution[index] === cell)
      ? { kind: 'forward', cells: run.level.solution.slice(run.line.length, run.line.length + 3) }
      : { kind: 'step_back', keepLength: 2, cells: [9, 8] };

  const stepBackWords = { text: CAPTIONS.hintStepBack, tone: 'notice', spoken: true, said: 1 };

  /** Tonight's pond board with the line K 4 3 0 and its step-back mark (keep K 4). */
  function marked(): { world: World; hint: Hint } {
    const world = createWorld({ seed: veteran, computeHint: markOnSecond });
    world.view.play(POND_STUCK);
    world.press('hint');
    const hint = world.view.hints.at(-1);
    if (!hint) throw new Error('No hint was shown');
    expect(hint).toEqual({ kind: 'step_back', keepLength: 2, cells: [9, 8] });
    return { world, hint };
  }

  async function away(world: World, tab: 'journal' | 'more' | 'island' | 'watch' | 'tonight', back: 'tonight' | 'watch' = 'tonight'): Promise<void> {
    world.dispatch({ type: 'tab', tab });
    await world.settle();
    world.dispatch({ type: 'tab', tab: back });
    await world.settle();
  }

  it('comes back with its board after the Journal, More, the Island and Night Watch, and its words stay', async () => {
    for (const tab of ['journal', 'more', 'island', 'watch'] as const) {
      const { world, hint } = marked();
      const run = world.view.run;
      const loads = world.view.boards.length;
      await away(world, tab);

      expect(world.view.run, tab).toBe(run);
      expect(world.view.run.line.path, tab).toEqual([1, ...POND_STUCK]);
      expect(world.view.board.hint, tab).toEqual(hint);
      expect(world.view.board.entrance, tab).toBe('restore');
      expect(caption(world), tab).toEqual(stepBackWords);
      // Only the return itself loads tonight's board again; the other play tab's board never carries this mark.
      const later = world.view.boards.slice(loads);
      expect(later.filter((board) => board.run === run), tab).toHaveLength(1);
      expect(later.filter((board) => board.run !== run).map((board) => board.hint ?? null), tab).toEqual(tab === 'watch' ? [null] : []);
    }
  });

  it('nothing is told or counted again: no hint_used, no hint on the run, no showHint, the serial stays', async () => {
    const { world } = marked();
    const shown = world.view.hints.length;
    const used = world.analytics.count('hint_used');
    const run = world.view.run;
    const saidBefore = caption(world).said;
    for (const tab of ['journal', 'more', 'island', 'watch'] as const) await away(world, tab);

    expect(world.view.hints).toHaveLength(shown);
    expect(world.analytics.count('hint_used')).toBe(used);
    expect(run.hints).toBe(1);
    expect(caption(world).said).toBe(saidBefore);
    expect(world.states.map((state) => state.play.caption.said).every((said) => said <= saidBefore)).toBe(true);
  });

  it('a mark on a Night Watch board comes back the same way after tonight\'s puzzle', async () => {
    const world = createWorld({ seed: veteran, computeHint: markOnSecond });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.play(POND_STUCK);
    world.press('hint');
    const hint = world.view.hints.at(-1);
    const run = world.view.run;
    await away(world, 'tonight', 'watch');
    expect(world.view.run).toBe(run);
    expect(world.view.board.hint).toEqual(hint);
    expect(caption(world)).toEqual(stepBackWords);
    // Tonight's board, at the start and on the visit meanwhile, had none.
    expect(world.view.boards.filter((board) => board.run !== run).map((board) => board.hint ?? null)).toEqual([null, null]);
  });

  it('after an Undo that stops short of the marked tile it comes back too, and the board draws the shorter tail from the line', async () => {
    const { world, hint } = marked();
    world.press('undo');
    expect(world.view.run.line.length).toBe(3);
    expect(caption(world)).toEqual(stepBackWords);
    for (const tab of ['journal', 'watch'] as const) {
      await away(world, tab);
      expect(world.view.board.hint, tab).toEqual(hint);
      expect(world.view.run.line.path, tab).toEqual([1, 4, 3]);
      expect(caption(world), tab).toEqual(stepBackWords);
    }
    // Back on the marked tile after the return: mark and words go as always.
    world.press('undo');
    expect(caption(world).text).toBe('');
    await away(world, 'journal');
    expect(world.view.board.hint).toBeNull();
    expect(caption(world).text).toBe('');
  });

  it('once it has gone (Undo onto the marked tile, a step forward, Restart) a return brings back neither the mark nor its words', async () => {
    const ways: [string, (world: World) => void][] = [
      [
        'undo onto the mark',
        (world) => {
          world.press('undo');
          world.press('undo');
          expect(world.view.run.line.length).toBe(2);
        },
      ],
      [
        'a step forward',
        (world) => {
          world.press('undo');
          world.view.step(0);
          expect(world.view.run.line.path).toEqual([1, 4, 3, 0]);
        },
      ],
      ['restart by the button', (world) => world.press('restart')],
      ['restart by the key', (world) => world.app.shortcut('restart')],
    ];
    for (const [name, go] of ways) {
      for (const tab of ['journal', 'watch'] as const) {
        const { world } = marked();
        go(world);
        expect(caption(world).text, name).not.toBe(CAPTIONS.hintStepBack);
        await away(world, tab);
        expect(world.view.board.hint, `${name}, ${tab}`).toBeNull();
        expect(caption(world).text, `${name}, ${tab}`).not.toBe(CAPTIONS.hintStepBack);
      }
    }
  });

  it('a way on is never carried back', async () => {
    const world = createWorld({ seed: veteran, computeHint: markOnSecond });
    world.view.step(0);
    world.press('hint');
    expect(world.view.hints.at(-1)?.kind).toBe('forward');
    for (const tab of ['journal', 'watch'] as const) {
      await away(world, tab);
      expect(world.view.board.hint, tab).toBeNull();
    }
  });

  it('asks the line as it is, not the last word from the board: a line back on the marked tile takes no mark', async () => {
    for (const tab of ['journal', 'watch'] as const) {
      const { world } = marked();
      // Taken back without the board's undo event, as if it had been lost on the way.
      world.view.run.rewindTo(2);
      expect(caption(world), tab).toEqual(stepBackWords);
      await away(world, tab);
      expect(world.view.run.line.path, tab).toEqual([1, 4]);
      expect(world.view.board.hint, tab).toBeNull();
      expect(caption(world).text, tab).not.toBe(CAPTIONS.hintStepBack);
    }
  });

  it('a board that is lit by the time it is shown again takes no mark', () => {
    const { world } = marked();
    // The debug panel's solve replaces the line without the board's events, then shows the board again.
    world.app.testApi().solve();
    expect(world.view.run.complete).toBe(true);
    expect(world.view.board.hint).toBeNull();
  });
});

describe('the words of a hard first week (playtest-3)', () => {
  it('say that help never runs out, in the decided words', () => {
    expect(CAPTIONS.hardNight).toBe("This is one of the week's harder islands. Undo and hints never run out.");
  });
});

describe('the opening line at the keeper (H19)', () => {
  /** A streak of seven resting after a week away. */
  const restingStreak = (save: SaveData): void => {
    veteran(save);
    save.streak = { current: 7, best: 7, lastNight: TONIGHT - 7, freezes: 2, broken: null };
  };
  /** Tonight's puzzle is a hard one with a mirror, and the mirrors' first night carries none: no small island can come first. */
  const hardMirrorTonight = (fakes: Fakes): void => {
    const board = mirrorBoard(`daily-${TONIGHT}`);
    fakes.levels.dailies[TONIGHT] = { ...board, grade: { ...board.grade, tier: 'hard' } };
    fakes.levels.dailies[GAME.mechanicDebutNight.mirror] = pondBoard(`daily-${GAME.mechanicDebutNight.mirror}`);
  };
  const mirrorsOnWatch = (fakes: Fakes): void => {
    fakes.levels.watchBoard = (_key, id) => mirrorBoard(id);
  };

  it("on tonight's puzzle: a resting streak first, then the new rule, then the word for a hard night", () => {
    const resting = createWorld({ seed: restingStreak, prepare: hardMirrorTonight });
    resting.sheet('streak_repair');
    resting.answer('dismiss');
    expect(caption(resting)).toMatchObject({ text: CAPTIONS.restingStreak, tone: 'calm', spoken: false });
    // The rule is met all the same: its tiles pulse, and its note waits in the journal.
    expect(resting.view.board.spotlight).toEqual(['mirror']);
    expect(resting.save.discoveries.mirror).toBeDefined();

    const newRule = createWorld({ seed: veteran, prepare: hardMirrorTonight });
    expect(caption(newRule)).toMatchObject({ text: DISCOVERIES.mirror.teach, tone: 'calm', spoken: false });

    const known = createWorld({
      seed: (save) => {
        veteran(save);
        save.discoveries.mirror = 1;
      },
      prepare: hardMirrorTonight,
    });
    expect(caption(known)).toMatchObject({ text: CAPTIONS.hardNight, tone: 'calm', spoken: false });
  });

  it('on Night Watch: the word that this island mends a resting streak first, then the new rule', async () => {
    const resting = createWorld({ seed: restingStreak, prepare: mirrorsOnWatch });
    resting.answer('dismiss');
    resting.dispatch({ type: 'tab', tab: 'watch' });
    await resting.settle();
    expect(caption(resting)).toMatchObject({ text: CAPTIONS.mendHere, tone: 'calm' });

    const plain = createWorld({ seed: veteran, prepare: mirrorsOnWatch });
    plain.dispatch({ type: 'tab', tab: 'watch' });
    await plain.settle();
    expect(caption(plain)).toMatchObject({ text: DISCOVERIES.mirror.teach, tone: 'calm' });
  });

  it('the rule goes with the first move and comes back with the line at the keeper; on the next visit it is no longer new', () => {
    const world = createWorld({ seed: veteran, prepare: hardMirrorTonight });
    world.view.step(1);
    expect(caption(world).text).toBe('');
    world.press('undo');
    expect(caption(world).text).toBe(DISCOVERIES.mirror.teach);
    const again = world.reload({ prepare: hardMirrorTonight });
    expect(again.view.board.spotlight).toEqual([]);
    expect(caption(again).text).toBe(CAPTIONS.hardNight);
  });
});

/**
 * H21: the first time a line cuts tiles off where a board can be lost, the board says so; Undo
 * glows whenever tiles are cut off. The fake board does not count them itself: a test reports the
 * count with strand(), as the real board does when it changes. On the pond (0 K 2 / 3 4 5) the
 * line K 4 3 cuts 2 and 5 off; K 4 3 0 is stuck as well.
 */
describe('tiles cut off by the line (H21)', () => {
  const strandedWords = { text: CAPTIONS.stranded, tone: 'notice', spoken: true };
  const undoGlows = (world: World): boolean => world.state().play.controls.find((control) => control.id === 'undo')?.glow === true;
  const toldInStore = (world: World): boolean => (JSON.parse(world.store.get(GAME.storage.save) ?? '{}') as SaveData).ftue.strandedTold;

  it('the first time, the board says why and Undo glows; the save keeps at once that it was said', () => {
    const world = createWorld({ seed: veteran });
    world.view.play([4, 3]);
    expect(undoGlows(world)).toBe(false);
    world.view.strand(2);
    expect(caption(world)).toMatchObject(strandedWords);
    expect(undoGlows(world)).toBe(true);
    // Written at once, not with the next timed save: the page may be gone a moment later.
    expect(toldInStore(world)).toBe(true);

    // Reached again: no words, no glow.
    world.press('undo');
    world.view.strand(0);
    expect(caption(world).text).toBe('');
    expect(undoGlows(world)).toBe(false);

    // Cut off again on this board: the words are this board's for as long as tiles are cut off here.
    world.view.step(3);
    world.view.strand(2);
    expect(caption(world)).toMatchObject(strandedWords);
  });

  it('said once per player: on another board, and on a later visit, Undo glows without words', async () => {
    const world = createWorld({ seed: veteran });
    world.view.play([4, 3]);
    world.view.strand(2);
    expect(caption(world).text).toBe(CAPTIONS.stranded);

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.play([4, 3]);
    world.view.strand(2);
    expect(caption(world).text).toBe('');
    expect(undoGlows(world)).toBe(true);

    const later = world.reload();
    later.press('restart');
    later.view.play([4, 3]);
    later.view.strand(2);
    expect(caption(later).text).toBe('');
    expect(undoGlows(later)).toBe(true);
  });

  it('a stuck line says so first; one step back, the tiles still cut off get the words', () => {
    const world = createWorld({ seed: veteran });
    world.view.play(POND_STUCK);
    world.view.strand(2);
    expect(caption(world).text).toBe(CAPTIONS.stuck);
    expect(world.save.ftue.strandedTold).toBe(false);
    world.press('undo');
    expect(caption(world)).toMatchObject(strandedWords);
    expect(undoGlows(world)).toBe(true);
    expect(world.save.ftue.strandedTold).toBe(true);
  });

  it('a count the board gives before the step that made it waits behind the words already up, and is kept as said once on screen', () => {
    const world = createWorld({ seed: veteran });
    world.view.step(4);
    world.view.emit('refused', { reason: 'mirror', cell: 0, must: null });
    // The board counts as it applies the step, before it reports the step itself.
    world.view.strand(2);
    expect(caption(world).text).toBe(CAPTIONS.mirror(null));
    expect(world.save.ftue.strandedTold).toBe(false);
    world.view.step(3);
    expect(caption(world)).toMatchObject(strandedWords);
    expect(toldInStore(world)).toBe(true);
  });

  it("the first night's teaching boards never say it, though Undo glows on the third; the fourth board does", () => {
    const world = createWorld({ prepare: (fakes) => (fakes.levels.ftue = (n) => (n >= 3 ? pondBoard(`ftue-${n}`) : rowBoard(`ftue-${n}`))) });
    world.view.light();
    world.view.light();
    expect(world.view.board.run.level.id).toBe('ftue-3');
    world.view.play([4, 3]);
    world.view.strand(2);
    expect(caption(world).text).toBe('');
    expect(undoGlows(world)).toBe(true);
    expect(world.save.ftue.strandedTold).toBe(false);

    world.press('undo');
    world.press('undo');
    world.view.strand(0);
    world.view.light();
    expect(world.view.board.run.level.id).toBe('ftue-4');
    world.view.play([4, 3]);
    world.view.strand(2);
    expect(caption(world)).toMatchObject(strandedWords);
    expect(undoGlows(world)).toBe(true);
    expect(world.save.ftue.strandedTold).toBe(true);
  });

  it('a count from a board that is no longer played is not taken: a lit board says nothing of it', () => {
    const world = createWorld({ seed: veteran });
    world.view.playSolution();
    world.view.strand(1);
    expect(world.save.ftue.strandedTold).toBe(false);
    expect(world.state().play.controls).toEqual([]);
  });
});

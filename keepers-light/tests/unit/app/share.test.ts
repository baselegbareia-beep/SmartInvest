import { describe, expect, it } from 'vitest';
import { GAME } from '../../../src/config/game';
import { SHARE, TOASTS } from '../../../src/content/strings';
import type { EventProps, ShareType } from '../../../src/contracts/events';
import { dailyShareText } from '../../../src/meta/share';
import type { Sheet } from '../../../src/app/state';
import { createWorld, lightTonight, mirrorBoard, TONIGHT, veteran, type Fakes, type World, type WorldOptions } from './helpers';

/**
 * plan-3: every share opens one sheet first, with the text exactly as it will go out.
 * L7 and platform-9: nothing is offered that cannot work where the game runs.
 */

type ShareSheet = Extract<Sheet, { kind: 'share' }>;
type Click = EventProps['share_click'];

const DAILY_LINK = 'https://kl.test/?source=share_daily';
const withSystemShare = (fakes: Fakes): void => {
  fakes.platform.capabilities.webShare = true;
};

/** Tonight's puzzle lit, the done sheet open (over the island, tapped through). */
function lit(options: WorldOptions = {}): World {
  const world = createWorld({ seed: veteran, ...options });
  lightTonight(world);
  return world;
}

/** The share sheet for tonight's result, opened from the done sheet. */
function sharing(options: WorldOptions = {}): World {
  const world = lit(options);
  world.answer('secondary');
  return world;
}

/** Tonight's result as the fake board gives it: two lanterns, a clean first try. */
const dailyText = (wording: 'a' | 'b' = 'a'): string =>
  dailyShareText({ night: TONIGHT, lanterns: 2, stars: 3, attempts: 1, url: DAILY_LINK, wording });

const clicks = (world: World): Click[] => world.analytics.of('share_click');
const controls = (world: World): string[] => world.state().play.controls.map((control) => control.id);

describe('the share sheet', () => {
  it('opens before anything is sent and shows the text exactly as it will go out', async () => {
    const world = sharing();
    expect(world.sheet('share')).toEqual({
      kind: 'share',
      title: 'Share result',
      text: dailyText(),
      note: null,
      shareLabel: null,
      copyLabel: 'Copy the text',
      closeLabel: 'Close',
    });
    // The whole text with its link, each part on its own line, nothing shortened.
    expect(world.sheet('share').text.split('\n')).toEqual([`${GAME.title} · Night ${TONIGHT}`, '\u{1F3EE}\u{1F3EE} ⭐⭐⭐', 'Lit on the first try', DAILY_LINK]);

    // Opening it is not sharing: nothing left the game, nothing was reported, nothing was said.
    await world.settle();
    expect(clicks(world)).toEqual([]);
    expect(world.port.copiedTexts).toEqual([]);
    expect(world.port.sharedTexts).toEqual([]);
    expect(world.state().toast).toBeNull();

    // Closing it leads back to the sheet it was opened from, still without a report.
    world.answer('dismiss');
    await world.settle();
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    expect(clicks(world)).toEqual([]);
  });

  it('a copy that worked closes the sheet, says "Copied" and is reported as clipboard', async () => {
    const world = sharing();
    world.answer('primary');
    await world.settle();
    expect(world.port.copiedTexts).toEqual([dailyText()]);
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'a' }]);
    expect(world.state().toast?.text).toBe(TOASTS.copied);
    // The done sheet it was opened from is on top again.
    expect(world.sheet('daily_done').kind).toBe('daily_done');
  });

  it('a refused copy leaves the sheet open with one calm sentence, reported once as manual', async () => {
    const world = sharing({ prepare: (fakes) => (fakes.port.copyAnswer = false) });
    world.answer('primary');
    await world.settle();
    const sheet = world.sheet('share');
    expect(sheet.note).toBe(SHARE.copyRefused);
    expect(sheet.note).toBe('Copying is not possible here, but the text above can be selected and copied by hand.');
    expect(sheet.text).toBe(dailyText());
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'manual', wording: 'a' }]);
    expect(world.state().toast).toBeNull();

    // Trying again is allowed and changes nothing: the note is there already and is not reported twice.
    world.answer('primary');
    await world.settle();
    expect(world.port.copiedTexts).toHaveLength(2);
    expect(world.sheet('share')).toEqual(sheet);
    expect(clicks(world)).toHaveLength(1);

    // Should the browser allow it after all, the copy is a copy.
    world.port.copyAnswer = true;
    world.answer('primary');
    await world.settle();
    expect(clicks(world).map((click) => click.method)).toEqual(['manual', 'clipboard']);
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    expect(world.state().toast?.text).toBe(TOASTS.copied);
  });

  it('where the device has a share sheet, Share is the filled button and Copy stands beside it', async () => {
    const world = sharing({ prepare: withSystemShare });
    expect(world.sheet('share')).toMatchObject({ shareLabel: 'Share', copyLabel: 'Copy the text' });
    world.answer('primary');
    await world.settle();
    expect(world.port.sharedTexts).toEqual([dailyText()]);
    expect(world.port.copiedTexts).toEqual([]);
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'web_share', wording: 'a' }]);
    // The system sheet took it: this one closes, and there is nothing to add.
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    expect(world.state().toast).toBeNull();

    const copying = sharing({ prepare: withSystemShare });
    copying.answer('secondary');
    await copying.settle();
    expect(copying.port.sharedTexts).toEqual([]);
    expect(copying.port.copiedTexts).toEqual([dailyText()]);
    expect(clicks(copying)).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'a' }]);
    expect(copying.sheet('daily_done').kind).toBe('daily_done');
    expect(copying.state().toast?.text).toBe(TOASTS.copied);
  });

  it('a system share sheet the player closed leaves this one open and says nothing', async () => {
    const world = sharing({
      prepare: (fakes) => {
        withSystemShare(fakes);
        fakes.port.shareAnswer = 'cancelled';
      },
    });
    const before = world.sheet('share');
    world.answer('primary');
    await world.settle();
    expect(world.sheet('share')).toEqual(before);
    expect(world.sheet('share').shareLabel).toBe('Share');
    expect(clicks(world)).toEqual([]);
    expect(world.port.copiedTexts).toEqual([]);
    expect(world.state().toast).toBeNull();
    // It can be tried again.
    world.port.shareAnswer = 'shared';
    world.answer('primary');
    await world.settle();
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'web_share', wording: 'a' }]);
  });

  it('a system share that fails for another reason is gone for the rest of the visit: copying takes its place', async () => {
    const world = sharing({
      prepare: (fakes) => {
        withSystemShare(fakes);
        fakes.port.shareAnswer = 'failed';
      },
    });
    world.answer('primary');
    await world.settle();
    // Still open, the Share button gone, no note (nothing was refused that the player asked for by name), nothing reported.
    expect(world.sheet('share')).toMatchObject({ shareLabel: null, note: null, text: dailyText() });
    expect(clicks(world)).toEqual([]);
    expect(world.state().toast).toBeNull();

    // Copy is the only button now, so it answers to `primary`; `secondary` is no button at all.
    world.answer('secondary');
    await world.settle();
    expect(world.port.copiedTexts).toEqual([]);
    world.answer('primary');
    await world.settle();
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'a' }]);

    // The next share sheet of this visit does not offer it again, and the browser is not asked again.
    world.answer('primary');
    world.press('share_result');
    expect(world.sheet('share').shareLabel).toBeNull();
    expect(world.port.sharedTexts).toHaveLength(1);
  });

  it('offers no Share button in a frame that may not open the share sheet', () => {
    const world = sharing({
      prepare: (fakes) => {
        withSystemShare(fakes);
        fakes.port.canShareAnswer = false;
      },
    });
    expect(world.sheet('share').shareLabel).toBeNull();
  });

  it('asks the browser for one thing at a time, and a sheet closed meanwhile stays closed', async () => {
    const world = sharing({ prepare: (fakes) => (fakes.port.hold = true) });
    world.answer('primary');
    world.answer('primary');
    expect(world.port.copiedTexts).toHaveLength(1);
    // The player closes the sheet before the browser has answered.
    world.answer('dismiss');
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    world.port.release();
    await world.settle();
    // The text is on the clipboard all the same, so it is said and reported; the done sheet is not closed with it.
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'a' }]);
    expect(world.state().toast?.text).toBe(TOASTS.copied);
    expect(world.sheet('daily_done').kind).toBe('daily_done');

    // A refusal that arrives after the sheet was closed has no sheet to say it in: nothing is reported.
    const refused = sharing({
      prepare: (fakes) => {
        fakes.port.hold = true;
        fakes.port.copyAnswer = false;
      },
    });
    refused.answer('primary');
    refused.answer('dismiss');
    refused.port.release();
    await refused.settle();
    expect(clicks(refused)).toEqual([]);
    expect(refused.sheet('daily_done').kind).toBe('daily_done');
    // The next one starts clean.
    refused.answer('secondary');
    expect(refused.sheet('share').note).toBeNull();
  });

  it('the other wording arm changes the title and the text with the button, and is reported', async () => {
    const world = lit({ tunables: { share: { wording: 'b' } } });
    expect(world.sheet('daily_done').shareLabel).toBe('Send to a friend');
    world.answer('secondary');
    expect(world.sheet('share')).toMatchObject({ title: 'Send to a friend', text: dailyText('b') });
    expect(world.sheet('share').text).toContain('One line, every tile. Same island for everyone tonight.');
    world.answer('primary');
    await world.settle();
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'b' }]);

    // The button under the lit board opens the same sheet.
    world.answer('primary');
    expect(world.state().play.controls[0]).toMatchObject({ id: 'share_result', label: 'Send to a friend' });
    world.press('share_result');
    expect(world.sheet('share')).toMatchObject({ title: 'Send to a friend', text: dailyText('b') });
    world.answer('primary');
    await world.settle();
    expect(world.state().sheet).toBeNull();
    expect(clicks(world)).toHaveLength(2);
  });

  it('is the one way out from all four places, each with its own title, text and type', async () => {
    const titles: Record<ShareType, { a: string; b: string }> = {
      daily_result: { a: 'Share result', b: 'Send to a friend' },
      watch_challenge: { a: 'Challenge a friend', b: 'Send this island to a friend' },
      challenge_reply: { a: 'Send your result back', b: 'Send your result back' },
      game_link: { a: 'Share the game', b: 'Send the game to a friend' },
    };
    for (const wording of ['a', 'b'] as const) {
      const options: WorldOptions = { tunables: { share: { wording } } };
      const seen: Array<{ type: ShareType; sheet: ShareSheet }> = [];
      const send = async (world: World, type: ShareType): Promise<void> => {
        const sheet = world.sheet('share');
        seen.push({ type, sheet });
        expect(clicks(world)).toEqual([]);
        world.answer('primary');
        await world.settle();
        expect(world.port.copiedTexts).toEqual([sheet.text]);
        expect(clicks(world)).toEqual([{ type, method: 'clipboard', wording }]);
      };

      await send(sharing(options), 'daily_result');

      const watch = createWorld({ seed: veteran, ...options });
      watch.dispatch({ type: 'tab', tab: 'watch' });
      await watch.settle();
      const code = watch.levels.watchCode(watch.levels.requested[0]!);
      watch.view.light();
      watch.press('challenge_friend');
      await send(watch, 'watch_challenge');

      const reply = createWorld({ seed: veteran, launch: { watchCode: 'zz-3-x-s' }, ...options });
      await reply.settle();
      reply.answer('primary');
      reply.view.light();
      reply.answer('secondary');
      await send(reply, 'challenge_reply');
      expect(reply.sheet('challenge_done').kind).toBe('challenge_done');

      const game = createWorld({ seed: veteran, ...options });
      game.dispatch({ type: 'tab', tab: 'more' });
      game.dispatch({ type: 'share_game' });
      await send(game, 'game_link');
      expect(game.state().sheet).toBeNull();

      expect(seen.map(({ type, sheet }) => [type, sheet.title])).toEqual(
        (['daily_result', 'watch_challenge', 'challenge_reply', 'game_link'] as const).map((type) => [type, titles[type][wording]]),
      );
      // Every text ends with its own marked link; the challenge carries the code of the very board.
      expect(seen.map(({ sheet }) => sheet.text.split('\n').pop())).toEqual([
        DAILY_LINK,
        `https://kl.test/?source=share_watch#watch-${code}`,
        'https://kl.test/?source=share_reply',
        'https://kl.test/?source=share_game',
      ]);
      // The invitation line of wording 'b' is in the two texts that have one.
      expect(seen.map(({ sheet }) => sheet.text.includes('One line, every tile. Take as long as you like.'))).toEqual([false, wording === 'b', false, false]);
    }
  });
});

describe('whose link it is', () => {
  /**
   * The four shares, each in a world of its own: the link its sheet showed, and what the action
   * taken on the sheet was reported as. `answer`: the button pressed on the share sheet.
   */
  async function fourShares(options: WorldOptions, answer: 'primary' | 'secondary'): Promise<Array<{ type: ShareType; link: string; method: Click['method'] }>> {
    const made: Array<{ type: ShareType; link: string; method: Click['method'] }> = [];
    const send = async (world: World, type: ShareType): Promise<void> => {
      const link = world.sheet('share').text.split('\n').pop() ?? '';
      world.answer(answer);
      await world.settle();
      // One action, one report.
      expect(clicks(world)).toHaveLength(1);
      expect(clicks(world)[0]!.type).toBe(type);
      made.push({ type, link, method: clicks(world)[0]!.method });
    };

    await send(sharing(options), 'daily_result');

    const watch = createWorld({ seed: veteran, ...options });
    watch.dispatch({ type: 'tab', tab: 'watch' });
    await watch.settle();
    watch.view.light();
    watch.press('challenge_friend');
    await send(watch, 'watch_challenge');

    const reply = createWorld({ seed: veteran, launch: { watchCode: 'zz-3-x-s' }, ...options });
    await reply.settle();
    reply.answer('primary');
    reply.view.light();
    reply.answer('secondary');
    await send(reply, 'challenge_reply');

    const game = createWorld({ seed: veteran, ...options });
    game.dispatch({ type: 'tab', tab: 'more' });
    game.dispatch({ type: 'share_game' });
    await send(game, 'game_link');
    return made;
  }

  const TYPES: ShareType[] = ['daily_result', 'watch_challenge', 'challenge_reply', 'game_link'];
  const methods = (made: Array<{ method: Click['method'] }>): Array<Click['method']> => made.map((share) => share.method);
  const origins = (made: Array<{ link: string }>): string[] => made.map((share) => new URL(share.link).origin);

  it('on a portal that hands out invite links, every share carries one and is reported as portal, whichever button sends it', async () => {
    const invites = (fakes: Fakes): void => {
      fakes.platform.invites = true;
    };
    const copied = await fourShares({ platformId: 'crazygames', prepare: invites }, 'primary');
    expect(copied.map((share) => share.type)).toEqual(TYPES);
    expect(origins(copied)).toEqual(['https://portal.test', 'https://portal.test', 'https://portal.test', 'https://portal.test']);
    expect(methods(copied)).toEqual(['portal', 'portal', 'portal', 'portal']);

    const withShareSheet: WorldOptions = {
      platformId: 'crazygames',
      prepare: (fakes) => {
        invites(fakes);
        withSystemShare(fakes);
      },
    };
    // The device's own share sheet, and the copy button beside it.
    expect(methods(await fourShares(withShareSheet, 'primary'))).toEqual(['portal', 'portal', 'portal', 'portal']);
    expect(methods(await fourShares(withShareSheet, 'secondary'))).toEqual(['portal', 'portal', 'portal', 'portal']);
  });

  it('on a portal that gives no invite link, the public address is the game\'s own link: the way it went out is reported', async () => {
    const copied = await fourShares({ platformId: 'crazygames' }, 'primary');
    expect(origins(copied)).toEqual(['https://kl.test', 'https://kl.test', 'https://kl.test', 'https://kl.test']);
    expect(methods(copied)).toEqual(['clipboard', 'clipboard', 'clipboard', 'clipboard']);
    expect(methods(await fourShares({ platformId: 'crazygames', prepare: withSystemShare }, 'primary'))).toEqual(['web_share', 'web_share', 'web_share', 'web_share']);
  });

  it('on the web a link is never the portal\'s: the way it went out is reported', async () => {
    const copied = await fourShares({}, 'primary');
    expect(origins(copied)).toEqual(['https://kl.test', 'https://kl.test', 'https://kl.test', 'https://kl.test']);
    expect(methods(copied)).toEqual(['clipboard', 'clipboard', 'clipboard', 'clipboard']);
    expect(methods(await fourShares({ prepare: withSystemShare }, 'primary'))).toEqual(['web_share', 'web_share', 'web_share', 'web_share']);
    expect(methods(await fourShares({ prepare: withSystemShare }, 'secondary'))).toEqual(['clipboard', 'clipboard', 'clipboard', 'clipboard']);
  });

  it('the platform\'s word decides, not the look of the link nor the name of the platform', async () => {
    // A portal's invite link is reported as such wherever the platform says so...
    const said = await fourShares({ prepare: (fakes) => (fakes.platform.invites = true) }, 'primary');
    expect(methods(said)).toEqual(['portal', 'portal', 'portal', 'portal']);
    // ...and a refused copy on one is still a share by the portal's link.
    const refused = sharing({
      platformId: 'crazygames',
      prepare: (fakes) => {
        fakes.platform.invites = true;
        fakes.port.copyAnswer = false;
      },
    });
    refused.answer('primary');
    await refused.settle();
    expect(refused.sheet('share').note).toBe(SHARE.copyRefused);
    expect(clicks(refused)).toEqual([{ type: 'daily_result', method: 'portal', wording: 'a' }]);
  });
});

describe('nothing is offered that cannot work', () => {
  const noLinks = (fakes: Fakes): void => {
    fakes.platform.links = false;
  };

  it('"Challenge a friend" is offered only where a friend could open the link', async () => {
    const offered = createWorld({ seed: veteran });
    offered.dispatch({ type: 'tab', tab: 'watch' });
    await offered.settle();
    offered.view.light();
    expect(controls(offered)).toEqual(['challenge_friend', 'next_watch']);

    const world = createWorld({ seed: veteran, prepare: noLinks });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.light();
    expect(controls(world)).toEqual(['next_watch']);
    // Not on screen, so it does nothing.
    world.press('challenge_friend');
    expect(world.state().sheet).toBeNull();
  });

  it('"Share the game" is offered only where a friend could open the link', async () => {
    const offered = createWorld({ seed: veteran });
    expect(offered.state().more.canShareGame).toBe(true);

    const world = createWorld({ seed: veteran, prepare: noLinks });
    expect(world.state().more.canShareGame).toBe(false);
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'share_game' });
    await world.settle();
    expect(world.state().sheet).toBeNull();
    expect(clicks(world)).toEqual([]);
  });

  it('"Share result" and "Send your result back" stay: their texts simply end without a link', async () => {
    const world = sharing({ prepare: noLinks });
    expect(world.sheet('share').text.split('\n')).toEqual([`${GAME.title} · Night ${TONIGHT}`, '\u{1F3EE}\u{1F3EE} ⭐⭐⭐', 'Lit on the first try']);
    world.answer('primary');
    await world.settle();
    expect(clicks(world)).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'a' }]);
    world.answer('primary');
    expect(controls(world)).toContain('share_result');

    const reply = createWorld({ seed: veteran, launch: { watchCode: 'zz-3-x-s' }, prepare: noLinks });
    await reply.settle();
    reply.answer('primary');
    reply.view.light();
    expect(reply.sheet('challenge_done').shareLabel).toBe('Send your result back');
    reply.answer('secondary');
    expect(reply.sheet('share').text.split('\n').pop()).toBe('Lit on the first try. Thank you for sending it.');
  });

  it('on a portal the offers come when its SDK has answered: the state is published again', async () => {
    const world = createWorld({ seed: veteran, platformId: 'crazygames', deferInit: true, prepare: noLinks });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.light();
    expect(controls(world)).toEqual(['next_watch']);
    expect(world.state().more.canShareGame).toBe(false);

    // The SDK is ready: from now on it hands out a link.
    world.platform.links = true;
    const published = world.states.length;
    world.platform.finishInit();
    await world.settle();
    expect(world.states.length).toBeGreaterThan(published);
    expect(controls(world)).toEqual(['challenge_friend', 'next_watch']);
    expect(world.state().more.canShareGame).toBe(true);
  });

  it('asks for the link again when the sheet is about to open, never once at the start', async () => {
    const world = createWorld({ seed: veteran });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.light();
    expect(controls(world)).toEqual(['challenge_friend', 'next_watch']);
    // The link is gone between the screen being drawn and the tap.
    world.platform.links = false;
    world.press('challenge_friend');
    expect(world.state().sheet).toBeNull();
    expect(controls(world)).toEqual(['next_watch']);

    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'share_game' });
    expect(world.state().sheet).toBeNull();
    expect(world.state().more.canShareGame).toBe(false);

    // And back: the sheet shows the link as it is at the moment it opens.
    world.platform.links = true;
    world.dispatch({ type: 'share_game' });
    expect(world.sheet('share').text).toContain('https://kl.test/?source=share_game');
  });

  it('a small island before the puzzle never offers a share, in play or lit', () => {
    const world = createWorld({ seed: veteran, prepare: (fakes) => (fakes.levels.dailies[TONIGHT] = mirrorBoard(`daily-${TONIGHT}`)) });
    world.answer('primary');
    expect(world.state().header.subtitle).toBe('A small island first · Mirrors');
    expect(controls(world)).toEqual(['undo', 'restart', 'hint', 'skip_lesson']);
    world.press('share_result');
    world.press('challenge_friend');
    expect(world.state().sheet).toBeNull();
    world.view.playSolution();
    // Lit, its celebration running: nothing is offered.
    expect(controls(world)).toEqual([]);
    world.press('share_result');
    expect(world.state().sheet).toBeNull();
    world.view.celebrate();
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.states.some((state) => state.sheet?.kind === 'share')).toBe(false);
  });
});

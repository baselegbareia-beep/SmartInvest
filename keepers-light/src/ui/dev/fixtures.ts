import type { AppState, ControlVM, DebugVM, DiscoveryVM, GlassVM, PageVM, PlayVM, SeasonVM, Sheet } from '../../app/state';
import { GLASSES } from '../../content/cosmetics';
import { DISCOVERIES } from '../../content/discoveries';
import { CHAPTER_ONE, journalPage } from '../../content/journal';
import { CONTROLS, DAILY_DONE, FIRST_NIGHT_END, HEADER, INTERLUDE, MORE, SHARE, STREAK_CHIP, STREAK_REPAIR, TONIGHT, WATCH } from '../../content/strings';
import { cssColor } from '../../game/palette';
import { challengeReplyText, dailyShareText, gameLinkText, watchChallengeText } from '../../meta/share';

/**
 * Named states for looking at the interface without the game behind it. The wording follows what
 * the app produces today (src/content/strings.ts, src/meta/stats.ts), so that lengths and line
 * breaks in the harness are the ones the game has.
 */

function page(n: number, fresh = false): PageVM {
  const source = journalPage(n)!;
  return { n, label: n === 0 ? 'Prologue' : `Page ${n}`, short: source.short, more: source.more, fresh };
}

function fillOf(lit: number): number {
  return 0.1 + 0.9 * (lit / 28);
}

/** The season as the island and the journal show it; on tonight's done sheet the bar fills from the night before. */
function season(lit: number, rising = false): SeasonVM {
  return { lit, total: 28, fill: fillOf(lit), fillFrom: rising && lit > 0 ? fillOf(lit - 1) : null, label: `${lit} of 28 houses lit` };
}

function control(id: ControlVM['id'], label: string, style: ControlVM['style'] = 'plain', extra: Partial<ControlVM> = {}): ControlVM {
  return { id, label, style, glow: false, disabled: false, ...extra };
}

/** A caption as the app gives it: a notice is an answer to the player and is spoken, and so is the story; a calm line is not. */
function caption(text: string, tone: PlayVM['caption']['tone'] = 'calm'): PlayVM['caption'] {
  return { text, tone, spoken: tone !== 'calm', said: 0 };
}

function discovery(id: keyof typeof DISCOVERIES): DiscoveryVM {
  const note = DISCOVERIES[id];
  return { id: note.id, title: note.title, text: note.text, rule: note.rule };
}

const OWNED = ['amber', 'seaglass', 'harbour'];

function glasses(equipped: string): GlassVM[] {
  return GLASSES.map((glass) => ({
    id: glass.id,
    name: glass.name,
    color: cssColor(glass.color),
    owned: OWNED.includes(glass.id),
    equipped: glass.id === equipped,
    hint: glass.hint,
  }));
}

const PLAY_CONTROLS: ControlVM[] = [control('undo', 'Undo'), control('restart', 'Restart'), control('hint', 'Hint')];

const base: AppState = {
  ready: true,
  tab: 'tonight',
  header: { subtitle: 'Night 6 · Saturday', streak: { nights: 5, cold: false, detail: '5 nights in a row. 2 streak freezes ready. Best: 12 nights.' }, lap: null },
  play: {
    hud: { lit: 2, lanterns: 5, covered: 11, total: 24 },
    caption: caption('One line, over every tile.'),
    controls: PLAY_CONTROLS,
    locked: null,
    done: null,
    result: null,
  },
  journal: {
    chapter: CHAPTER_ONE.title,
    season: season(5),
    pages: [page(0), page(1), page(2), page(3), page(4), page(5, true)],
    teaser: 'The next page opens when tonight’s puzzle is lit.',
    completeNote: null,
    discoveries: [discovery('mirror'), discovery('fog')],
    emptyNote: null,
  },
  island: {
    name: CHAPTER_ONE.island,
    season: season(5),
    caption: '5 houses lit. Tap a lit house to see its night.',
    selected: null,
  },
  more: {
    glasses: glasses('amber'),
    collectionNote: 'Lamp glass changes the colour of your line and nothing else. It is found by playing; none of it can be bought.',
    stats: [
      { label: 'Nights lit', value: '5', highlight: false },
      { label: 'Current streak', value: '5 nights', highlight: false },
      { label: 'Best streak', value: '12 nights', highlight: true },
      { label: 'Clean lines', value: '3', highlight: false },
      { label: 'Night Watch islands', value: '17', highlight: false },
      { label: 'Hints used', value: '4', highlight: false },
      { label: 'Nights played', value: '9', highlight: false },
      { label: 'Play time tonight', value: '6 min', highlight: false },
      { label: 'Play time in all', value: '1 h 48 min', highlight: false },
    ],
    toggles: [
      { key: 'sound', label: 'Sound', help: 'Bells for lanterns, soft steps for tiles.', on: true },
      { key: 'ambience', label: 'Sea ambience', help: 'A quiet wash of waves under the game.', on: false },
      { key: 'haptics', label: 'Haptics', help: 'A light tap on each step, where the device allows it.', on: true },
      { key: 'contrast', label: 'High contrast', help: 'Brighter marks and stronger outlines.', on: false },
      { key: 'text_size', label: 'Large text', help: 'Larger type everywhere.', on: false },
      { key: 'reduce_motion', label: 'Reduce motion', help: 'No shake, particles or slow motion.', on: false },
      { key: 'analytics', label: 'Anonymous statistics', help: 'Counts of what happens in the game. Never anything about you.', on: true },
    ],
    reminder: {
      capability: 'best_effort',
      enabled: false,
      time: '19:30',
      note: 'One reminder a day at most, never after tonight’s puzzle is lit. On the web it may arrive late, or not at all on some days; it works best with the game installed.',
    },
    canInstall: true,
    canShareGame: true,
    licences: { state: 'closed', text: '' },
    progressIsSaved: true,
    howToPlay: [...MORE.howToPlay, MORE.howToPlayStreak(2), MORE.keyboard],
    privacy: [
      'There are no accounts. Your progress stays on this device and is never sent anywhere.',
      'This copy of the game sends nothing at all. Whatever the switch above says, every count stays in this browser.',
      'Reminders are off unless you turn them on.',
    ],
    credits: ['Keeper’s Light is drawn and synthesised in code: no image files, no audio files.', 'Type: Fraunces and Figtree, both under the SIL Open Font License.'],
    version: 'Version 0.1.0',
  },
  sheet: null,
  interlude: null,
  toast: null,
  look: { highContrast: false, largeText: false, reduceMotion: false, glassCss: '#ffbf5e' },
  badges: [],
  debug: null,
};

function withSheet(sheet: Sheet, extra: Partial<AppState> = {}): AppState {
  return { ...base, ...extra, sheet };
}

type ShareSheet = Extract<Sheet, { kind: 'share' }>;

/** The share sheet as the app composes it: with the device's share sheet on offer unless `extra` says otherwise. */
function shareSheet(title: string, text: string, extra: Partial<ShareSheet> = {}): ShareSheet {
  return { kind: 'share', title, text, note: null, shareLabel: SHARE.share, copyLabel: SHARE.copy, closeLabel: SHARE.close, ...extra };
}

const SHARE_LINK = 'https://keeperslight.example/';
/** A challenge link at its full length: the mark of where it came from, and the island's code. */
const CHALLENGE_LINK = `${SHARE_LINK}?source=share_watch#watch-1-7k3f9q2m8x4c6v0b5n1d7g3h9j2l4p6r8t0w`;

/** A few lines in the shape of public/licenses.txt, which is some fifty screens of the same. */
const LICENCES_SAMPLE = [
  'Keeper’s Light: licence notices',
  '',
  'The game includes the third-party software and fonts listed here. Each one is named with',
  'its version, what it is in the game, its licence and its full notice.',
  '',
  'Contents',
  '',
  '  @fontsource-variable/figtree 5.3.1 (OFL-1.1)',
  '  lit-html 3.3.3 (BSD-3-Clause)',
  '  phaser 4.2.1 (MIT)',
  '',
  '==============================================================================',
  'phaser 4.2.1',
  '  Licence: MIT',
  '  The game engine that draws the board and the island. In every build.',
  '------------------------------------------------------------------------------',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software',
  'and associated documentation files (the "Software"), to deal in the Software without',
  'restriction, including without limitation the rights to use, copy, modify, merge, publish,',
  'distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the',
  'Software is furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all copies or',
  'substantial portions of the Software.',
  '',
  ...Array.from({ length: 40 }, (_, i) => `THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED (${i + 1}).`),
].join('\n');

const debug: DebugVM = {
  night: 6,
  dayOffset: 0,
  level: 'daily-6 · 5x5 · seed 2241907',
  grade: 'medium · difficulty 78 · 44/200 casual wins',
  variants: 'streak=on story=on watch=open',
  sinks: 'local, console',
  fps: 59.6,
  events: [
    { name: 'load_time', props: { ms: 412, cached: true }, at: Date.UTC(2026, 11, 12, 19, 30, 1), session: 3 },
    {
      name: 'session_start',
      props: { session_n: 3, days_since_install: 5, platform: 'web', installed: false, source: 'direct', first_source: 'share_daily' },
      at: Date.UTC(2026, 11, 12, 19, 30, 1),
      session: 3,
    },
    {
      name: 'level_start',
      props: { mode: 'daily', id: 'daily-6', difficulty: 78, tier: 'medium', seed: 2241907, cells: 24, mechanics: 'base' },
      at: Date.UTC(2026, 11, 12, 19, 30, 2),
      session: 3,
    },
    {
      name: 'hint_used',
      props: { mode: 'daily', id: 'daily-6', difficulty: 78, tier: 'medium', seed: 2241907, cells: 24, mechanics: 'base', progress_pct: 45.8333, hint_n: 1, kind: 'forward' },
      at: Date.UTC(2026, 11, 12, 19, 31, 40),
      session: 3,
    },
  ],
};

type DailyDone = Extract<Sheet, { kind: 'daily_done' }>;

const dailyDone: DailyDone = {
  kind: 'daily_done',
  title: 'Night 6 is lit',
  stars: 3,
  summary: 'First try · clean line',
  streakLine: '6 nights in a row.',
  houseLine: 'The sixth house on Skerry Wick is lit.',
  season: season(6, true),
  page: page(6, true),
  unlocks: [],
  chapterComplete: null,
  shareLabel: 'Share result',
  watchLabel: DAILY_DONE.watchOffer,
  doneLabel: DAILY_DONE.done,
  closing: DAILY_DONE.closing('01:00', 'in 5 h 12 min'),
  layout: 'usual',
  watchNote: null,
  stagger: true,
  overIsland: false,
};

/**
 * The player's first lit daily, over the island that has just said its house (no house line): the
 * two equal buttons, the line about Night Watch above them, Share quiet under them.
 */
const firstDailyDone: DailyDone = {
  ...dailyDone,
  title: 'Night 1 is lit',
  stars: 2,
  summary: 'First try · 2 steps back',
  streakLine: null,
  houseLine: null,
  season: season(1, true),
  page: page(1, true),
  watchLabel: DAILY_DONE.another,
  closing: DAILY_DONE.closing('01:00', 'in 7 h'),
  layout: 'first',
  watchNote: DAILY_DONE.watchNote,
  overIsland: true,
};

/** The board on the table while tonight's house lights on the island: no counters, the house line, no controls. */
const interludePlay: PlayVM = { hud: null, caption: { ...caption(DAILY_DONE.house(1)), spoken: true }, controls: [], locked: null, done: null, result: null };

/** The done-for-today sheet of the player's Nth lit daily, with what that night earns. */
function dailyDoneOn(n: number, ordinalWord: string, extra: Partial<DailyDone>): DailyDone {
  return {
    ...dailyDone,
    title: `Night ${n} is lit`,
    streakLine: `${n} nights in a row.`,
    houseLine: `The ${ordinalWord} house on Skerry Wick is lit.`,
    season: season(n, true),
    page: page(n, true),
    ...extra,
  };
}

export const FIXTURES: Record<string, () => AppState> = {
  boot: () => ({ ...base, ready: false }),
  first: () => ({
    ...base,
    bare: true,
    header: { subtitle: 'First night', streak: null, lap: null },
    play: { ...base.play, hud: null, caption: caption(''), controls: [] },
  }),
  // The end of the first night, under its lit fourth board: the story in the journal's type, and the two ways on.
  'first-end': () => ({
    ...base,
    bare: true,
    header: { subtitle: HEADER.firstNight, streak: null, lap: null },
    play: {
      ...base.play,
      hud: null,
      caption: caption(FIRST_NIGHT_END.story, 'story'),
      controls: [control('first_night_later', FIRST_NIGHT_END.tomorrow, 'quiet'), control('first_night_next', FIRST_NIGHT_END.tonight, 'primary')],
    },
  }),
  tonight: () => base,
  // Tonight's house lights on the island after the win: a tap anywhere, Enter, Space or Escape goes on.
  interlude: () => ({
    ...base,
    header: { ...base.header, subtitle: HEADER.night(1, 'Saturday'), streak: { nights: 1, cold: false, detail: STREAK_CHIP.live(1, 0, 1) } },
    play: interludePlay,
    interlude: { text: DAILY_DONE.house(1), skipLabel: INTERLUDE.skip },
  }),
  // A lesson island before its first move: the phrase among the one-word controls, and the longest subtitle.
  lesson: () => ({
    ...base,
    header: { ...base.header, subtitle: HEADER.lesson(DISCOVERIES.mirror.title), streak: { nights: 0, cold: true, detail: STREAK_CHIP.none } },
    play: {
      ...base.play,
      hud: { lit: 0, lanterns: 3, covered: 1, total: 17 },
      caption: caption(DISCOVERIES.mirror.teach),
      controls: [
        control('undo', 'Undo', 'plain', { disabled: true }),
        control('restart', 'Restart', 'plain', { disabled: true }),
        control('hint', 'Hint'),
        control('skip_lesson', 'Skip to tonight’s puzzle', 'quiet'),
      ],
    },
  }),
  stuck: () => ({
    ...base,
    play: {
      ...base.play,
      hud: { lit: 3, lanterns: 5, covered: 17, total: 24 },
      caption: caption('No way on from here. Step back a tile or two.', 'notice'),
      controls: [control('undo', 'Undo', 'plain', { glow: true }), control('restart', 'Restart'), control('hint', 'Hint')],
    },
  }),
  done: () => ({
    ...base,
    header: { ...base.header, streak: { nights: 6, cold: false, detail: '6 nights in a row. 2 streak freezes ready. Best: 12 nights.' } },
    play: {
      ...base.play,
      hud: { lit: 5, lanterns: 5, covered: 24, total: 24 },
      caption: caption(''),
      controls: [control('share_result', 'Share result', 'plain'), control('go_watch', CONTROLS.goWatch, 'plain')],
      done: { text: TONIGHT.done, nextAtMs: Date.now() + (5 * 60 + 12) * 60_000 - 20_000, nextAtClock: '01:00' },
    },
  }),
  watch: () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: HEADER.watch(4), lap: { at: 4, peak: 4, label: HEADER.lapLabel(4, 4) } },
    play: {
      ...base.play,
      hud: { lit: 1, lanterns: 4, covered: 6, total: 20 },
      caption: caption('A bridge can only be stepped onto from one of its ends.', 'notice'),
      controls: [control('undo', 'Undo'), control('restart', 'Restart'), control('hint', 'Hint'), control('skip_watch', 'Skip', 'quiet')],
    },
  }),
  'watch-result': () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: HEADER.watch(4), lap: { at: 4, peak: 4, label: HEADER.lapLabel(4, 4) } },
    play: {
      ...base.play,
      hud: { lit: 4, lanterns: 4, covered: 20, total: 20 },
      controls: [control('challenge_friend', 'Challenge a friend', 'plain'), control('next_watch', 'Next watch', 'primary')],
      result: { stars: 2, text: WATCH.result(2, { undos: 2, hints: 0 }, 4), stagger: false },
    },
  }),
  // The same win as it is first shown: the stars one by one, the line and the buttons after them.
  'watch-result-staged': () => {
    const shown = FIXTURES['watch-result']!();
    return { ...shown, play: { ...shown.play, result: { stars: 3, text: WATCH.lapDone(3, { undos: 0, hints: 0 }, 1), stagger: true } } };
  },
  // The first board of a lap, at the narrowest width the marks are kept at.
  'watch-lap': () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: HEADER.watch(11), lap: { at: 1, peak: 4, label: HEADER.lapLabel(1, 4) } },
    play: { ...base.play, hud: { lit: 0, lanterns: 4, covered: 1, total: 20 }, caption: caption('One line, over every tile.') },
  }),
  // A friend's island in play: the way back to the player's own watch among the one-word controls.
  challenge: () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: 'A friend’s island' },
    play: {
      ...base.play,
      hud: { lit: 1, lanterns: 4, covered: 6, total: 20 },
      caption: caption('One line, over every tile.'),
      controls: [
        control('undo', 'Undo'),
        control('restart', 'Restart'),
        control('hint', 'Hint'),
        control('leave_challenge', 'Back to your own watch', 'quiet'),
      ],
    },
  }),
  'watch-locked': () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: 'Night Watch' },
    play: {
      hud: null,
      caption: caption(''),
      controls: [],
      locked: {
        title: 'Night Watch opens after tonight’s puzzle',
        body: 'Light tonight’s island first. The watch will be here when you are done.',
        action: control('go_tonight', 'Go to tonight’s puzzle', 'primary'),
      },
      done: null,
      result: null,
    },
  }),
  'sheet-daily-first': () => withSheet(firstDailyDone, { play: interludePlay, header: FIXTURES['interlude']!().header }),
  'sheet-daily': () => withSheet(dailyDone, { play: { ...base.play, hud: { lit: 5, lanterns: 5, covered: 24, total: 24 } } }),
  // The 7th, 12th and 28th lit daily: the nights that earn lamp glass and close the chapter.
  'sheet-daily-full': () =>
    withSheet(
      dailyDoneOn(7, 'seventh', {
        stars: 2,
        summary: '2 tries · 3 steps back',
        streakLine: '7 nights in a row. A streak freeze has been earned back.',
        unlocks: ['New lamp glass: Harbour green. You can wear it in More.'],
      }),
    ),
  'sheet-daily-12': () => withSheet(dailyDoneOn(12, 'twelfth', { unlocks: ['New lamp glass: Blue glass. You can wear it in More.'] })),
  'sheet-daily-28': () =>
    withSheet(
      dailyDoneOn(28, 'twenty-eighth', {
        streakLine: '28 nights in a row. A streak freeze has been earned back.',
        chapterComplete: CHAPTER_ONE.complete,
      }),
    ),
  'sheet-daily-bare': () =>
    withSheet({ ...dailyDone, stars: 1, summary: '3 tries · 1 hint', streakLine: null, page: null, watchLabel: null, chapterComplete: CHAPTER_ONE.complete }),
  'sheet-challenge-intro': () =>
    withSheet({
      kind: 'challenge_intro',
      title: 'A friend’s challenge',
      body: 'A friend lit this island and sent it to you. It is the same board they played. Take as long as you like; your own Night Watch is not affected.',
      primary: 'Play it',
    }),
  'sheet-challenge-done': () =>
    withSheet({
      kind: 'challenge_done',
      title: 'Your friend’s island is lit',
      stars: 2,
      summary: 'First try · 2 steps back',
      shareLabel: 'Send your result back',
      watchLabel: 'Go on to Night Watch',
      closeLabel: 'Done',
    }),
  'sheet-streak': () =>
    withSheet({
      kind: 'streak_repair',
      title: 'Your streak is resting',
      body: STREAK_REPAIR.body(12, 12),
      mendLabel: 'Go to Night Watch',
      freshLabel: 'Start fresh',
    }),
  'sheet-reminder': () =>
    withSheet({
      kind: 'reminder_prompt',
      title: 'A reminder when the puzzle is ready',
      body: 'If you like, the game can tell you once a day that tonight’s puzzle is waiting. Nothing else, never after you have lit it, and you can switch it off in More at any time.',
      capability: 'best_effort',
      defaultTime: '19:30',
      note: 'Your browser will ask for permission next. On the web a reminder may arrive late, or not at all on some days; it works best with the game installed.',
      acceptLabel: 'Remind me',
      declineLabel: 'Not now',
    }),
  'sheet-survey': () =>
    withSheet({ kind: 'survey', question: 'Does Keeper’s Light make your day a little better?', yes: 'Yes', unsure: 'Not sure', no: 'No', skip: 'Skip' }),
  // The share sheet, from each of the four places it opens. First with the device's own share sheet on offer.
  'sheet-share': () =>
    withSheet(
      shareSheet(
        SHARE.title('daily_result', 'a'),
        dailyShareText({ night: 6, lanterns: 5, stars: 3, attempts: 1, url: `${SHARE_LINK}?source=share_daily`, wording: 'a' }),
      ),
    ),
  // No share sheet on this device: copying is the one thing to do. The longest text, with the inviting line and a full link.
  'sheet-share-copy': () =>
    withSheet(
      shareSheet(SHARE.title('watch_challenge', 'b'), watchChallengeText({ stars: 2, url: CHALLENGE_LINK, wording: 'b' }), { shareLabel: null }),
      { tab: 'watch' },
    ),
  // Copying was refused: the sheet stays, and says how the text can still be taken.
  'sheet-share-note': () =>
    withSheet(
      shareSheet(SHARE.title('challenge_reply', 'a'), challengeReplyText({ stars: 3, attempts: 2, url: `${SHARE_LINK}?source=share_reply` }), {
        shareLabel: null,
        note: SHARE.copyRefused,
      }),
      { tab: 'watch' },
    ),
  'sheet-share-game': () =>
    withSheet(shareSheet(SHARE.title('game_link', 'b'), gameLinkText(`${SHARE_LINK}?source=share_game`)), {
      tab: 'more',
      header: { ...base.header, subtitle: 'Collection and settings' },
    }),
  journal: () => ({ ...base, tab: 'journal', header: { ...base.header, subtitle: 'The keeper’s journal' }, badges: [] }),
  // A late month: a two-digit streak in the header and every house lit, for the tightest layouts.
  late: () => ({
    ...base,
    header: { subtitle: 'Night 29 · Monday', streak: { nights: 29, cold: false, detail: '29 nights in a row. 2 streak freezes ready. Best: 29 nights.' }, lap: null },
    journal: { ...base.journal, season: season(28) },
    island: { ...base.island, season: season(28), caption: 'Every house on Skerry Wick is lit, and the tower with them.' },
  }),
  // A resting streak: the chip is hollow, and a tap on it is answered with the mend-or-start-fresh sheet.
  resting: () => ({
    ...base,
    header: {
      subtitle: 'Night 41 · Saturday',
      streak: { nights: 0, cold: true, detail: STREAK_CHIP.resting(29, 29) },
      lap: null,
    },
  }),
  'journal-empty': () => ({
    ...base,
    tab: 'journal',
    header: { subtitle: 'The keeper’s journal', streak: null, lap: null },
    journal: {
      chapter: CHAPTER_ONE.title,
      season: season(0),
      pages: [],
      teaser: null,
      completeNote: null,
      discoveries: [],
      emptyNote: 'The journal is still shut. Its first page opens when the first night is done.',
    },
  }),
  'journal-complete': () => ({
    ...base,
    tab: 'journal',
    journal: {
      ...base.journal,
      season: season(28),
      pages: Array.from({ length: 29 }, (_, n) => page(n, n === 28)),
      teaser: null,
      completeNote: CHAPTER_ONE.complete,
      discoveries: [discovery('mirror'), discovery('fog'), discovery('bridge')],
    },
  }),
  island: () => ({
    ...base,
    tab: 'island',
    header: { ...base.header, subtitle: 'Skerry Wick' },
    island: { ...base.island, selected: fixtureHouse(3) },
  }),
  'island-plain': () => ({ ...base, tab: 'island', header: { ...base.header, subtitle: 'Skerry Wick' }, badges: ['journal'] }),
  more: () => ({ ...base, tab: 'more', header: { ...base.header, subtitle: 'Collection and settings' } }),
  // The sandboxed preview: it has no address of its own to send and cannot be installed, so neither is offered.
  'more-preview': () => ({ ...FIXTURES['more']!(), more: { ...base.more, canInstall: false, canShareGame: false, reminder: null } }),
  // The licence notices under About: being read, open, and where the file cannot be read.
  'more-licences-loading': () => ({ ...FIXTURES['more']!(), more: { ...base.more, licences: { state: 'loading', text: MORE.licencesLoading } } }),
  'more-licences': () => ({ ...FIXTURES['more']!(), more: { ...base.more, licences: fixtureLicences() } }),
  'more-licences-missing': () => ({ ...FIXTURES['more']!(), more: { ...base.more, licences: { state: 'missing', text: MORE.licencesMissing } } }),
  'more-unsaved': () => ({
    ...base,
    tab: 'more',
    header: { subtitle: 'Collection and settings', streak: { nights: 0, cold: true, detail: 'No streak yet. Light tonight’s puzzle to start one.' }, lap: null },
    more: {
      ...base.more,
      canInstall: false,
      progressIsSaved: false,
      reminder: {
        capability: 'calendar',
        enabled: false,
        time: '19:30',
        note: 'This browser cannot send reminders. You can add a daily entry to your own calendar instead. It cannot know whether tonight’s puzzle is already lit, and it stays until you remove it there.',
      },
    },
  }),
  toast: () => ({
    ...base,
    badges: ['journal', 'island'],
    toast: { id: 1, text: 'A new version is ready.', action: { label: 'Reload' }, durationMs: 0 },
  }),
  'toast-plain': () => ({ ...base, toast: { id: 2, text: 'A streak freeze covered last night.', action: null, durationMs: 4000 } }),
  debug: () => ({ ...base, debug }),
  hc: () => ({ ...base, look: { ...base.look, highContrast: true, largeText: true } }),
};

const HOUSE_ORDINALS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth',
  'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', 'twenty-first', 'twenty-second',
  'twenty-third', 'twenty-fourth', 'twenty-fifth', 'twenty-sixth', 'twenty-seventh', 'twenty-eighth',
];

/** A house card for the harness's stand-in app, so that stepping through houses can be tried. */
export function fixtureHouse(house: number): NonNullable<AppState['island']['selected']> {
  const stars = ['Three stars', 'Two stars', 'One star'][house % 3]!;
  const tries = house % 4 === 0 ? 'in 3 tries' : 'on the first try';
  return { house, title: `The ${HOUSE_ORDINALS[house - 1] ?? `${house}th`} house`, detail: `Lit on night ${house}. ${stars}, ${tries}.`, page: house };
}

/** The licence notices, open, for the harness's stand-in app. */
export function fixtureLicences(): AppState['more']['licences'] {
  return { state: 'ready', text: LICENCES_SAMPLE };
}

/** The sheet the app opens for "Share the game". */
export function fixtureShareSheet(): Sheet {
  return FIXTURES['sheet-share-game']!().sheet!;
}

/** The sheet the app opens when a resting streak's chip is tapped. */
export function fixtureRepairSheet(): Sheet {
  return FIXTURES['sheet-streak']!().sheet!;
}

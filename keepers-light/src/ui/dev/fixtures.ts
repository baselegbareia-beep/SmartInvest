import type { AppState, ControlVM, DebugVM, DiscoveryVM, GlassVM, PageVM, SeasonVM, Sheet } from '../../app/state';
import { GLASSES } from '../../content/cosmetics';
import { DISCOVERIES } from '../../content/discoveries';
import { CHAPTER_ONE, journalPage } from '../../content/journal';
import { cssColor } from '../../game/palette';

/**
 * Named states for looking at the interface without the game behind it. The wording here stands in
 * for what the app will produce; only the shapes matter.
 */

function page(n: number, fresh = false): PageVM {
  const source = journalPage(n)!;
  return { n, label: n === 0 ? 'Prologue' : `Page ${n}`, short: source.short, more: source.more, fresh };
}

function season(lit: number): SeasonVM {
  return { lit, total: 28, fill: 0.1 + 0.9 * (lit / 28), label: `${lit} of 28 houses lit` };
}

function control(id: ControlVM['id'], label: string, style: ControlVM['style'] = 'plain', extra: Partial<ControlVM> = {}): ControlVM {
  return { id, label, style, glow: false, disabled: false, ...extra };
}

const discovery = (id: keyof typeof DISCOVERIES): DiscoveryVM => ({ ...DISCOVERIES[id] });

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
  header: { subtitle: 'Night 6 · Saturday', streak: { nights: 5, cold: false, detail: '2 streak freezes ready. Best: 12 nights.' } },
  play: {
    hud: { lit: 2, lanterns: 5, covered: 11, total: 24 },
    caption: { text: 'One line, over every tile.', tone: 'calm' },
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
    caption: 'Five houses lit. Tap a lit house to see its night.',
    selected: null,
  },
  more: {
    glasses: glasses('amber'),
    collectionNote: 'Lamp glass changes the colour of your line and nothing else. None of it can be bought.',
    stats: [
      { label: 'Nights lit', value: '5', highlight: false },
      { label: 'Longest streak', value: '12 nights', highlight: true },
      { label: 'Clean lines', value: '3', highlight: false },
      { label: 'Night Watch boards', value: '17', highlight: false },
      { label: 'Played today', value: '6 min', highlight: false },
      { label: 'Played in total', value: '1 h 48 min', highlight: false },
    ],
    toggles: [
      { key: 'sound', label: 'Sound', help: 'Bells and steps.', on: true },
      { key: 'ambience', label: 'Sea ambience', help: 'A quiet wash of waves under the game.', on: false },
      { key: 'haptics', label: 'Haptics', help: 'A light tap on each step, where the device allows it.', on: true },
      { key: 'contrast', label: 'High contrast', help: 'Brighter marks and stronger outlines.', on: false },
      { key: 'text_size', label: 'Large text', help: 'Larger type everywhere.', on: false },
      { key: 'reduce_motion', label: 'Reduce motion', help: 'No shake, particles or slow motion.', on: false },
      { key: 'analytics', label: 'Anonymous statistics', help: 'Counts of boards played, never anything about you.', on: true },
    ],
    reminder: {
      capability: 'best_effort',
      enabled: false,
      time: '19:30',
      note: 'One reminder a day at most, never after tonight’s puzzle is lit. On the web the browser decides the exact moment, so it may arrive a little late.',
    },
    canInstall: true,
    progressIsSaved: true,
    howToPlay: [
      'Drag one unbroken line from the keeper over every tile. Lanterns light as the line passes.',
      'You may end anywhere. You may not cross your own line.',
      'Undo, restart and hints are always free.',
    ],
    privacy: [
      'Your progress is stored on this device only. There is no account and no server.',
      'If anonymous statistics are on, the game counts things like boards played and never anything that identifies you.',
    ],
    credits: ['Keeper’s Light is drawn and synthesised in code: no image files, no audio files.', 'Type: Fraunces and Figtree, both under the SIL Open Font License.'],
    version: 'Version 0.1.0',
  },
  sheet: null,
  toast: null,
  look: { highContrast: false, largeText: false, reduceMotion: false, glassCss: '#ffbf5e' },
  badges: [],
  debug: null,
};

function withSheet(sheet: Sheet, extra: Partial<AppState> = {}): AppState {
  return { ...base, ...extra, sheet };
}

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
    { name: 'session_start', props: { session_n: 3, days_since_install: 5, platform: 'web', installed: false, source: 'direct' }, at: Date.UTC(2026, 11, 12, 19, 30, 1), session: 3 },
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

const dailyDone: Sheet = {
  kind: 'daily_done',
  title: 'Night 6 is lit',
  stars: 3,
  summary: '1 try · clean line',
  streakLine: 'Six nights in a row.',
  houseLine: 'The sixth house on Skerry Wick is lit.',
  season: season(6),
  page: page(6, true),
  unlocks: [],
  chapterComplete: null,
  shareLabel: 'Share',
  watchLabel: 'One more night in Night Watch',
  doneLabel: 'Done for today',
  closing: 'That is the whole of tonight’s puzzle. The next one arrives at 00:00 UTC, in 5 h 12 min.',
};

export const FIXTURES: Record<string, () => AppState> = {
  boot: () => ({ ...base, ready: false }),
  first: () => ({
    ...base,
    bare: true,
    header: { subtitle: 'First night', streak: null },
    play: { ...base.play, hud: null, caption: { text: '', tone: 'calm' }, controls: [] },
  }),
  tonight: () => base,
  stuck: () => ({
    ...base,
    play: {
      ...base.play,
      hud: { lit: 3, lanterns: 5, covered: 17, total: 24 },
      caption: { text: 'No way on from here. Step back a tile or two.', tone: 'notice' },
      controls: [control('undo', 'Undo', 'plain', { glow: true }), control('restart', 'Restart'), control('hint', 'Hint')],
    },
  }),
  done: () => ({
    ...base,
    header: { ...base.header, streak: { nights: 6, cold: false, detail: '2 streak freezes ready. Best: 12 nights.' } },
    play: {
      ...base.play,
      hud: { lit: 5, lanterns: 5, covered: 24, total: 24 },
      caption: { text: '', tone: 'calm' },
      controls: [control('share_result', 'Share', 'plain'), control('go_watch', 'Night Watch', 'quiet')],
      done: { text: 'Tonight’s puzzle is lit. That is all for tonight.', nextAtMs: Date.now() + (5 * 60 + 12) * 60_000 - 20_000 },
    },
  }),
  watch: () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: 'Night Watch · watch 4' },
    play: {
      ...base.play,
      hud: { lit: 1, lanterns: 4, covered: 6, total: 20 },
      caption: { text: 'Bridges are crossed end to end.', tone: 'notice' },
      controls: [control('undo', 'Undo'), control('restart', 'Restart'), control('hint', 'Hint'), control('skip_watch', 'Skip', 'quiet')],
    },
  }),
  'watch-result': () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: 'Night Watch · watch 4' },
    play: {
      ...base.play,
      hud: { lit: 4, lanterns: 4, covered: 20, total: 20 },
      controls: [control('challenge_friend', 'Challenge a friend', 'plain'), control('next_watch', 'Next watch', 'primary')],
      result: { stars: 2, text: 'Lit with two steps back. Watch 4 kept.' },
    },
  }),
  'watch-locked': () => ({
    ...base,
    tab: 'watch',
    header: { ...base.header, subtitle: 'Night Watch' },
    play: {
      hud: null,
      caption: { text: '', tone: 'calm' },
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
  'sheet-prologue': () =>
    withSheet(
      { kind: 'prologue', title: 'The keeper’s journal', page: page(0), primary: 'One more night', secondary: 'Continue tomorrow' },
      { header: { subtitle: 'First night', streak: null }, bare: true },
    ),
  'sheet-daily': () => withSheet(dailyDone, { play: { ...base.play, hud: { lit: 5, lanterns: 5, covered: 24, total: 24 } } }),
  'sheet-daily-full': () =>
    withSheet({
      ...dailyDone,
      title: 'Night 7 is lit',
      stars: 2,
      summary: '2 tries · three steps back',
      streakLine: 'Seven nights in a row. A streak freeze is ready again.',
      houseLine: 'The seventh house on Skerry Wick is lit.',
      season: season(7),
      page: page(7, true),
      unlocks: ['New lamp glass: Harbour green.', 'Mirrors arrive tomorrow.'],
      chapterComplete: null,
    }),
  'sheet-daily-bare': () =>
    withSheet({ ...dailyDone, stars: 1, summary: '3 tries · one hint', streakLine: null, page: null, watchLabel: null, chapterComplete: CHAPTER_ONE.complete }),
  'sheet-challenge-intro': () =>
    withSheet({
      kind: 'challenge_intro',
      title: 'A friend’s challenge',
      body: 'A friend lit this island and sent it on. It is the same board they played. Your own Night Watch is not affected.',
      primary: 'Play it',
    }),
  'sheet-challenge-done': () =>
    withSheet({
      kind: 'challenge_done',
      title: 'Challenge lit',
      stars: 2,
      summary: '1 try · two steps back',
      shareLabel: 'Send your result back',
      watchLabel: 'Go on to Night Watch',
      closeLabel: 'Done',
    }),
  'sheet-discovery': () => withSheet({ kind: 'discovery', discovery: discovery('mirror'), primary: 'Begin' }),
  'sheet-streak': () =>
    withSheet({
      kind: 'streak_repair',
      title: 'Your streak is resting',
      body: 'You were away for four nights, longer than the freezes could cover. Light one Night Watch board and the streak of 12 nights carries on. Or start fresh; your best of 12 stays on record either way.',
      mendLabel: 'Mend it with one board',
      freshLabel: 'Start fresh',
    }),
  'sheet-reminder': () =>
    withSheet({
      kind: 'reminder_prompt',
      title: 'A reminder when the puzzle is ready',
      body: 'If you like, the game can tell you once a day that tonight’s puzzle is waiting. Nothing else, and you can switch it off in More at any time.',
      capability: 'best_effort',
      defaultTime: '19:30',
      note: 'Your browser will ask for permission next. On the web the reminder may arrive a little late.',
      acceptLabel: 'Remind me',
      declineLabel: 'No thanks',
    }),
  'sheet-survey': () =>
    withSheet({ kind: 'survey', question: 'Does Keeper’s Light make your day a little better?', yes: 'Yes', unsure: 'Not sure', no: 'No', skip: 'Skip' }),
  'sheet-share': () =>
    withSheet({
      kind: 'share_fallback',
      title: 'Copy your result',
      body: 'Copying was not allowed here. Select the text and copy it by hand.',
      text: 'Keeper’s Light · Night 6\n🏮🏮🏮🏮🏮 ★★★ · 1 try\nhttps://keeperslight.example/',
      closeLabel: 'Done',
    }),
  journal: () => ({ ...base, tab: 'journal', header: { ...base.header, subtitle: 'The keeper’s journal' }, badges: [] }),
  'journal-empty': () => ({
    ...base,
    tab: 'journal',
    header: { subtitle: 'The keeper’s journal', streak: null },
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
    island: { ...base.island, selected: { house: 3, title: 'The third house', detail: 'Night 3 · three stars · 1 try', page: 3 } },
  }),
  'island-plain': () => ({ ...base, tab: 'island', header: { ...base.header, subtitle: 'Skerry Wick' }, badges: ['journal'] }),
  more: () => ({ ...base, tab: 'more', header: { ...base.header, subtitle: 'Collection and settings' } }),
  'more-unsaved': () => ({
    ...base,
    tab: 'more',
    header: { subtitle: 'Collection and settings', streak: { nights: 0, cold: true, detail: 'No streak yet. Light tonight’s puzzle to start one.' } },
    more: {
      ...base.more,
      canInstall: false,
      progressIsSaved: false,
      reminder: {
        capability: 'calendar',
        enabled: false,
        time: '19:30',
        note: 'This browser cannot send reminders. You can add a daily entry to your own calendar instead.',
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

/** A house card for the harness's stand-in app, so that stepping through houses can be tried. */
export function fixtureHouse(house: number): NonNullable<AppState['island']['selected']> {
  const ordinals = ['first', 'second', 'third', 'fourth', 'fifth'];
  return { house, title: `The ${ordinals[house - 1] ?? `${house}th`} house`, detail: `Night ${house} · three stars · 1 try`, page: house };
}

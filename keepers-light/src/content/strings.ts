import { GAME } from '../config/game';
import type { ShareType } from '../contracts/events';
import type { ReminderCapability } from '../contracts/services';
import type { Stars } from '../contracts/save';
import type { Dir } from '../core/types';
import { CHAPTER_ONE } from './journal';

/**
 * Every player-facing sentence that is not part of the journal, the discovery notes or the lamp
 * glass list. The app (src/app) picks from here; the interface (src/ui) shows what it is given.
 *
 * House style: calm, plain, brief. No exclamation marks, no urgency, no guilt. A time is only
 * ever information ("the next island arrives at 01:00, in 7 h"), never pressure.
 */

// --- Small words ------------------------------------------------------------------------------------

const ORDINALS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth',
  'nineteenth', 'twentieth', 'twenty-first', 'twenty-second', 'twenty-third', 'twenty-fourth', 'twenty-fifth',
  'twenty-sixth', 'twenty-seventh', 'twenty-eighth',
];

/** 'first' .. 'twenty-eighth', then '29th' and so on. */
export function ordinal(n: number): string {
  const word = ORDINALS[n - 1];
  if (word) return word;
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** 'one' .. 'ten', then '11' and so on. */
function inWords(n: number): string {
  return NUMBERS[n - 1] ?? String(n);
}

/** '1 night', '5 nights'; '1 try', '3 tries'. */
export function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const nights = (n: number): string => count(n, 'night', 'nights');
const freezes = (n: number): string => count(n, 'streak freeze', 'streak freezes');

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The way a line leaves a tile, as a thumb sees it. Index is Dir: north, east, south, west. */
const WAYS: readonly string[] = ['up', 'to the right', 'down', 'to the left'];

/** 'First try · clean line', '3 tries · 2 steps back', '2 tries · 1 step back · 1 hint'. */
export function resultSummary(result: { attempts: number; undos: number; hints: number }): string {
  const parts = [result.attempts <= 1 ? 'First try' : count(result.attempts, 'try', 'tries')];
  if (result.undos === 0 && result.hints === 0) parts.push('clean line');
  if (result.undos > 0) parts.push(count(result.undos, 'step back', 'steps back'));
  if (result.hints > 0) parts.push(count(result.hints, 'hint', 'hints'));
  return parts.join(' · ');
}

const STAR_WORDS: Record<Stars, string> = { 1: 'One star', 2: 'Two stars', 3: 'Three stars' };

// --- Header -----------------------------------------------------------------------------------------

export const HEADER = {
  firstNight: 'First night',
  night: (night: number, weekday: string): string => `Night ${night} · ${weekday}`,
  /** A puzzle of an earlier night that is still being finished. */
  lateNight: (night: number, nightsAgo: number): string =>
    nightsAgo === 1 ? `Night ${night} · last night's puzzle` : `Night ${night} · an earlier night's puzzle`,
  /** The small island that comes before tonight's puzzle for a mechanic the player has not met. `title`: 'Mirrors'. */
  lesson: (title: string): string => `A small island first · ${title}`,
  watch: (n: number): string => `Night Watch · watch ${n}`,
  watchPlain: 'Night Watch',
  /**
   * The name of the lap marks beside a Night Watch subtitle. A lap is five boards
   * (src/core/recipes.ts watchLapSlot); `at` is this board's place in it, `peak` the harder one.
   */
  lapLabel: (at: number, peak: number): string => `Island ${at} of 5 in this lap. Island ${peak} asks a little more.`,
  challenge: "A friend's challenge",
  journal: "The keeper's journal",
  island: 'The island',
  more: 'Collection and settings',
};

export const STREAK_CHIP = {
  none: "No streak yet. Light tonight's puzzle to start one.",
  ended: (best: number): string => `No streak just now. Tonight's puzzle starts a new one. Best: ${nights(best)}.`,
  /** The offer to mend ends when the next daily is lit (src/meta/streak.ts completeDaily), so it says until when. */
  resting: (previous: number, best: number): string =>
    `Your streak of ${nights(previous)} is resting. Light one Night Watch island before tonight's puzzle to carry it on. Best: ${nights(best)}.`,
  /** Says what a freeze is for, in the one place the player can ask about the streak. */
  live: (current: number, ready: number, best: number): string =>
    `${capital(nights(current))} in a row. ${
      ready === 0 ? 'No streak freeze ready just now.' : `${capital(freezes(ready))} ready: a missed night will not break it.`
    } Best: ${nights(best)}.`,
};

// --- The play screen --------------------------------------------------------------------------------

export const CONTROLS = {
  undo: 'Undo',
  restart: 'Restart',
  hint: 'Hint',
  share: (wording: 'a' | 'b'): string => (wording === 'b' ? 'Send to a friend' : 'Share result'),
  /** On tonight's lit puzzle: a plain offer beside Share, never the highlighted action. */
  goWatch: 'Another island',
  goTonight: "Go to tonight's puzzle",
  nextWatch: 'Next watch',
  ownWatch: 'On to your own watch',
  challengeFriend: 'Challenge a friend',
  skip: 'Skip',
  skipLesson: "Skip to tonight's puzzle",
  /** On a friend's island in play. The island is put away; the player's own watch is as they left it. */
  leaveChallenge: 'Back to your own watch',
  /** On an empty Night Watch tab whose island could not be prepared: asks for it again. */
  tryAgain: 'Try once more',
};

export const CAPTIONS = {
  stuck: 'No way on from here. Step back a tile or two.',
  /** The first night's boards 3 and 4: Undo appeared on board 3. */
  stuckFirstNight: 'No way on from here. Undo takes a step back, as often as you like.',
  /** Under the first night's fourth board while the line is at the keeper: its first real puzzle. */
  boardFour: 'This one needs a plan. Undo is free.',
  /** The first time a line cuts tiles off, once per player (save.ftue.strandedTold). */
  stranded: 'Every tile needs the line. These can no longer be reached.',
  mirror: (must: Dir | null): string =>
    must === null ? 'A mirror turns the line. It cannot go straight on.' : `A mirror turns the line. From here it goes ${WAYS[must]}.`,
  bridgeExit: (must: Dir | null): string =>
    must === null ? 'A bridge is crossed straight on, end to end.' : `A bridge is crossed straight on. From here the line goes ${WAYS[must]}.`,
  bridgeSide: 'A bridge can only be stepped onto from one of its ends.',
  fog: 'Fog. Light the lantern beside it first.',
  /** Under a hard daily before its first move, while the player is still new to the game. */
  hardNight: "This is one of the week's harder islands. Undo and hints never run out.",
  /** Under the Night Watch island that will mend a resting streak, before its first move. */
  mendHere: 'Light this island and your streak carries on.',
  /**
   * Under tonight's puzzle while a streak rests, before its first move: lighting the puzzle first
   * starts a fresh streak and ends the offer to mend (src/meta/streak.ts completeDaily). Short
   * enough for two lines at 320 px wide with large text, so the board keeps its size when it goes.
   */
  restingStreak: 'Your streak rests. Light a Night Watch island first to carry it on.',
  /**
   * Not shown any more: a lesson island opens with its mechanic's teach line (H19). It stays only
   * because tests/unit/ui/announce.test.ts quotes it as an ordinary calm caption; it goes with that
   * line of the test (the ui brief, stage 3).
   */
  lesson: (what: string): string => `This small island is for trying ${what}. Tonight's puzzle follows.`,
  hintForward: 'Follow the glow.',
  hintStepBack: 'This line cannot be finished from here. Step back to the marked tile.',
  loadingWatch: 'Charting the next island.',
  /** In place of a Night Watch island that could not be prepared, when no other board is on the table. */
  watchUnprepared: 'This island could not be prepared.',
};

export const TONIGHT = {
  done: "Tonight's island is lit.",
};

/**
 * Under the lit fourth board at the end of the first night, where the prologue page used to open
 * on a sheet: the story's first lines, and the two ways on. The page itself waits in the journal.
 */
export const FIRST_NIGHT_END = {
  story: 'The last lantern went out at three in the morning. The keeper did not return.',
  /** The lantern-only arm tells no story. */
  plain: 'Every night brings one new island, the same for everyone.',
  tonight: "Tonight's island",
  friendsIsland: "Open your friend's island",
  /** When tonight's island is already lit: Night Watch, offered plainly to someone who does not know its name yet. */
  another: 'Another island',
  tomorrow: 'Continue tomorrow',
};

/** How a Night Watch board was lit, in a few words: 'Clean line.', 'Lit with 2 steps back.' */
function howLit(stars: Stars, result: { undos: number; hints: number }): string {
  if (stars === 3) return 'Clean line.';
  return result.hints > 0 ? `Lit with ${count(result.hints, 'hint', 'hints')}.` : `Lit with ${count(result.undos, 'step back', 'steps back')}.`;
}

export const WATCH = {
  lockedTitle: "Night Watch opens after tonight's puzzle",
  lockedBody: "Light tonight's island first. The watch will be here when you are done.",
  result: (stars: Stars, result: { undos: number; hints: number }, watchNumber: number): string =>
    `${howLit(stars, result)} Watch ${watchNumber} kept.`,
  /** In place of `result` on the last board of a lap: lap `lap` (1, 2, ...) is done. */
  lapDone: (stars: Stars, result: { undos: number; hints: number }, lap: number): string =>
    `${howLit(stars, result)} Lap ${lap} done. A good place to stop, or carry on.`,
  challengeResult: "Your friend's island is lit.",
};

// --- Toasts -----------------------------------------------------------------------------------------

export const TOASTS = {
  freezeUsed: (missed: number, streak: number): string =>
    missed === 1
      ? `You were away for a night. A streak freeze kept your ${nights(streak)}.`
      : `You were away for ${missed} nights. Streak freezes kept your ${nights(streak)}.`,
  newNight: "A new night has begun. Tonight's puzzle is ready.",
  newNightKept: 'A new night has begun. This puzzle still counts for its own night.',
  nowTonight: (night: number): string => `Now for tonight: night ${night}.`,
  challengeUnreadable: 'That challenge link could not be read, so the game opened as usual.',
  challengeWaiting: 'A friend sent you an island. It is waiting in Night Watch.',
  copied: 'Copied. Paste it wherever you like.',
  /** The next Night Watch island could not be made ready; the board on the table stays, and its button asks again. */
  watchUnprepared: 'The next island could not be prepared. Please try once more.',
  rareGlass: (name: string): string => `A rare lantern. Its glass is yours now: ${name}. You can wear it in More.`,
  streakMended: (streak: number): string => `Your streak is mended: ${nights(streak)}. Tonight's puzzle carries it on.`,
  streakFresh: (best: number): string => `A fresh start. Your best of ${nights(best)} stays on record.`,
  reminderSet: (time: string): string => `A reminder is set for ${time}. The browser decides the exact moment.`,
  reminderExact: (time: string): string => `A reminder is set for ${time}.`,
  reminderOff: 'Reminders are off.',
  reminderDenied: 'The browser did not allow notifications, so no reminder was set.',
  reminderUnsupported: 'Reminders could not be set up in this browser.',
  /** Only what is known: the file was handed to the browser, which may still have refused it without saying. */
  calendarReady: 'The calendar entry is ready. Open the file to add it to your calendar.',
  calendarFailed: 'The calendar file could not be saved here.',
  surveyThanks: 'Thank you. That helps.',
  /** `reminderOn`: a reminder is switched on in this copy, so there is a switch in More to point at. */
  surveyNo: (reminderOn: boolean): string =>
    reminderOn
      ? 'Thank you for saying so. Reminders can be switched off in More, and a night away never costs you anything.'
      : 'Thank you for saying so. A night away never costs you anything.',
  breakNote: (minutes: number): string =>
    `You have been playing for ${count(minutes, 'minute', 'minutes')}. The islands will keep, if you would like a rest.`,
  updateReady: 'A new version is ready.',
  updateAction: 'Reload',
  /** Another copy of the game saved after this one: nothing this copy does is kept until it reloads. */
  staleCopy: 'This game was continued in another tab. Reload to carry on from there.',
  staleAction: 'Reload',
  installed: `Installed. ${GAME.title} is on your home screen.`,
  erased: 'Progress erased. The game starts over from here.',
  newerSave: 'This device holds a save from a newer version of the game. It was set aside and a new one started.',
};

// --- Sheets -----------------------------------------------------------------------------------------

export const DAILY_DONE = {
  title: (night: number): string => `Night ${night} is lit`,
  streakRow: (current: number): string => `${capital(nights(current))} in a row.`,
  streakUnchanged: (current: number): string => `Your streak stays at ${nights(current)}.`,
  freezeEarned: 'A streak freeze has been earned back.',
  house: (house: number): string => `The ${ordinal(house)} house on ${CHAPTER_ONE.island} is lit.`,
  housesAllLit: `Every house on ${CHAPTER_ONE.island} is already lit.`,
  pageLabel: (n: number): string => `Page ${n}`,
  glass: (name: string): string => `New lamp glass: ${name}. You can wear it in More.`,
  watchOffer: 'One more night in Night Watch',
  /** The first done sheet: Night Watch named once, for a player who does not know it yet. */
  watchNote: 'Night Watch has more islands, as many as you like.',
  /** The first done sheet's offer of Night Watch, as plain as "Done for today" beside it. */
  another: 'Another island',
  done: 'Done for today',
  /**
   * `time`: when the next night starts on the player's own clock ('01:00', '4:00 PM'; '00:00 UTC'
   * where the browser cannot say, src/meta/calendar.ts clockTimeText). `countdown`: 'in 7 h'.
   */
  closing: (time: string, countdown: string): string => `The next island arrives at ${time}, ${countdown}.`,
  /** The sheet stayed open past 00:00 UTC: the next puzzle is already waiting under it. */
  closingReady: (night: number): string => `That was the whole of night ${night}'s puzzle. The next one is ready.`,
  lateDone: 'On to tonight',
  lateClosing: (night: number): string => `That was night ${night}, and it counts for its own night. Tonight's puzzle is waiting.`,
};

/** The island after tonight's win, before the done sheet rises over it. */
export const INTERLUDE = {
  /** The name of the layer that takes any tap or key to go on at once. */
  skip: 'Continue',
};

export const CHALLENGE = {
  introTitle: "A friend's challenge",
  introBody:
    'A friend lit this island and sent it to you. It is the same island they played. Take as long as you like; your own Night Watch is not affected.',
  introPrimary: 'Play it',
  doneTitle: "Your friend's island is lit",
  reply: 'Send your result back',
  goWatch: 'Go on to Night Watch',
  close: 'Done',
};

export const STREAK_REPAIR = {
  title: 'Your streak is resting',
  /** The offer lasts until the next daily is lit (src/meta/streak.ts completeDaily), and says so. */
  body: (previous: number, best: number): string =>
    `You were away longer than the streak freezes could cover, so your streak of ${nights(previous)} is resting. ` +
    `Light one Night Watch island before tonight's puzzle and it carries on from ${previous}. Or start fresh tonight. ` +
    `Your best, ${nights(best)}, stays on record either way.`,
  mend: 'Go to Night Watch',
  fresh: 'Start fresh',
};

export const REMINDER = {
  title: 'A reminder when the puzzle is ready',
  /**
   * What is promised depends on what a reminder is here: the game's own reminder knows when
   * tonight's puzzle is lit and has a switch in More; a calendar entry knows nothing and belongs
   * to the player's calendar.
   */
  body: (capability: ReminderCapability): string =>
    capability === 'calendar'
      ? "If you like, you can add a daily entry to your own calendar, at the time you choose. It cannot know whether tonight's puzzle is already lit, and it stays until you remove it in your calendar."
      : "If you like, the game can tell you once a day that tonight's puzzle is waiting. Nothing else, never after you have lit it, and you can switch it off in More at any time.",
  accept: (capability: ReminderCapability): string => (capability === 'calendar' ? 'Add to my calendar' : 'Remind me'),
  decline: 'Not now',
  /** What the player really gets here, said before any browser dialog. */
  note: (capability: ReminderCapability): string => {
    if (capability === 'calendar') {
      return 'This browser cannot send reminders. Instead you are handed a calendar file with the daily entry, for you to open and add to your own calendar.';
    }
    if (capability === 'best_effort') {
      return 'Your browser will ask for permission next. On the web a reminder may arrive late, or not at all on some days; it works best with the game installed.';
    }
    return 'Your device will ask for permission next.';
  },
  /** The same honesty in More, where there is no dialog to announce. */
  settingsNote: (capability: ReminderCapability): string => {
    if (capability === 'calendar') {
      return "This browser cannot send reminders. You can add a daily entry to your own calendar instead. It cannot know whether tonight's puzzle is already lit, and it stays until you remove it there.";
    }
    if (capability === 'best_effort') {
      return "One reminder a day at most, never after tonight's puzzle is lit. On the web it may arrive late, or not at all on some days; it works best with the game installed.";
    }
    return "One reminder a day at most, at the time you choose, never after tonight's puzzle is lit.";
  },
  /**
   * More's note in place of settingsNote while the browser blocks notifications for the game
   * (notificationsBlocked in src/meta/reminderPolicy.ts): it shows no dialog then, so only its
   * settings can allow them.
   */
  settingsNoteBlocked:
    "Notifications are blocked for this game in your browser's settings, so no reminder can be sent until they are allowed there.",
  calendarFilename: 'keepers-light-reminder.ics',
};

export const SURVEY = {
  question: `Does ${GAME.title} make your day a little better?`,
  yes: 'Yes',
  unsure: 'Not sure',
  no: 'No',
  skip: 'Skip',
};

/**
 * The sheet every share opens first: the text exactly as it will go out, and the ways to send it.
 * Its title names what is being sent. Under wording 'b' it reads as an invitation, as the button
 * for tonight's result does (CONTROLS.share).
 */
const SHARE_TITLES: Record<ShareType, { a: string; b: string }> = {
  daily_result: { a: 'Share result', b: 'Send to a friend' },
  watch_challenge: { a: 'Challenge a friend', b: 'Send this island to a friend' },
  challenge_reply: { a: 'Send your result back', b: 'Send your result back' },
  game_link: { a: 'Share the game', b: 'Send the game to a friend' },
};

export const SHARE = {
  title: (type: ShareType, wording: 'a' | 'b'): string => SHARE_TITLES[type][wording],
  /** Opens the device's own share sheet. */
  share: 'Share',
  copy: 'Copy the text',
  close: 'Close',
  /** Shown in the sheet once copying was refused. The text stays there, selectable. */
  copyRefused: 'Copying is not possible here, but the text above can be selected and copied by hand.',
};

// --- Journal ----------------------------------------------------------------------------------------

export const JOURNAL = {
  prologueLabel: 'Prologue',
  pageLabel: (n: number): string => `Page ${n}`,
  season: (lit: number, total: number): string => `${lit} of ${total} houses lit`,
  teaserTonight: "The next page opens when tonight's puzzle is lit.",
  teaserTomorrow: "The next page opens when tomorrow night's puzzle is lit.",
  emptyBeforeFirstNight: 'The journal is still shut. Its first page opens when the first night is done.',
  emptyNoStory: 'No pages are being added to the journal for now. Each night you light still keeps a house alight on the island.',
};

// --- Island -----------------------------------------------------------------------------------------

export const ISLAND = {
  captionNone: `Every night you light keeps one house on ${CHAPTER_ONE.island} alight. The first house is waiting.`,
  /** After "Continue tomorrow" on the first night. */
  captionFirstNight: `Every night you light keeps one house on ${CHAPTER_ONE.island} alight. Tonight's puzzle waits in the Tonight tab, for whenever you like.`,
  caption: (lit: number): string => `${capital(count(lit, 'house', 'houses'))} lit. Tap a lit house to see its night.`,
  captionAll: `Every house on ${CHAPTER_ONE.island} is lit, and the tower with them.`,
  houseTitle: (house: number): string => `The ${ordinal(house)} house`,
  houseLit: (result: { night: number; stars: Stars; attempts: number }): string =>
    `Lit on night ${result.night}. ${STAR_WORDS[result.stars]}, ${result.attempts <= 1 ? 'on the first try' : `in ${result.attempts} tries`}.`,
  houseLitNoRecord: 'Lit. The night that lit it is no longer on record.',
  houseDark: 'Dark for now. It waits for its light: each night you light keeps one more house alight.',
};

// --- More -------------------------------------------------------------------------------------------

export const MORE = {
  collectionNote: 'Lamp glass changes the colour of your line and nothing else. It is found by playing; none of it can be bought.',
  toggles: {
    sound: { label: 'Sound', help: 'Bells for lanterns, soft steps for tiles.' },
    ambience: { label: 'Sea ambience', help: 'A quiet wash of waves under the game.' },
    haptics: { label: 'Haptics', help: 'A light tap on each step, where the device allows it.' },
    contrast: { label: 'High contrast', help: 'Brighter marks and stronger outlines.' },
    text_size: { label: 'Large text', help: 'Larger type everywhere.' },
    reduce_motion: { label: 'Reduce motion', help: 'No shake, particles or slow motion.' },
    analytics: { label: 'Anonymous statistics', help: 'Counts of what happens in the game. Never anything about you.' },
  },
  howToPlay: [
    'Drag one unbroken line from the keeper over every tile. Lanterns light as the line passes.',
    'The line moves up, down, left or right. It never crosses itself, and it may end anywhere.',
    // A restart counts as one undo (src/core/run.ts restart), so it costs the third star as a step back does.
    'Undo, restart and hints are always free and never run out. Three stars for a clean line: no step back and no hint. Two for at most three steps back and no hint; a restart counts as one step back. One for any lit island.',
  ],
  /**
   * After the lines above wherever there is a streak (none in the arm without one). `maxFreezes`:
   * how many missed nights the streak freezes cover (tunable streak.maxFreezes, 1 to 10).
   */
  howToPlayStreak: (maxFreezes: number): string =>
    `Miss a night and the streak holds by itself, ${
      maxFreezes === 1 ? 'for one night: it uses a streak freeze' : `up to ${inWords(maxFreezes)} nights: each one uses a streak freeze`
    }. After a longer break, one Night Watch island lit before the next daily puzzle mends the streak.`,
  keyboard: 'Keyboard: the arrow keys or W, A, S and D draw the line. Z or Backspace steps back, R restarts, H shows a hint.',
  privacyDevice: 'There are no accounts. Your progress stays on this device and is never sent anywhere.',
  /** In its place inside a portal: the game can speak for itself only, with the portal's code on the page. */
  privacyDevicePortal: 'The game has no accounts. It keeps your progress in this browser and sends it nowhere itself.',
  /**
   * What every statistics service built into a copy receives: the fields of src/contracts/events.ts
   * and the context the game sets. Followed by one of the two sentences below.
   */
  privacyStatistics:
    "Anonymous statistics are counts of what happens in the game: which islands were started and finished, how long they took, taps on the controls, settings changed, answers given to the game's own questions, and the kind of link that opened the game. With them go a random number that stands for this copy of the game, the version of the game, how long it took to load, any error it ran into, and whether it is installed and can show reminders here.",
  /** A copy whose only statistics service is sent the game's own fields and nothing else. */
  privacyNoDeviceFacts:
    'No description of your device or browser is added: no model, no system version, no screen size, no language. Never a name, a contact or a location.',
  /** A copy with a statistics service whose own code adds these facts to what the game sends. */
  privacyDeviceFacts:
    'The statistics service used in this copy also receives the browser and system version, the kind and make of the device and the kind of connection. Never a name, a contact or a location.',
  /** The honest limit: what any request shows its receiver, whatever the game leaves out. */
  privacyAddress:
    'Every request a browser makes shows the service the internet address it comes from and the name of the browser; the game puts neither into the statistics and stores neither.',
  privacySwitch:
    'You can switch them off above at any time. A browser that sends the Global Privacy Control or Do Not Track signal is treated as having switched them off.',
  privacyOffNow: 'They are switched off now, so nothing is sent.',
  privacyNothingSent: 'This copy of the game sends nothing at all. Whatever the switch above says, every count stays in this browser.',
  /** In its place inside a portal, where "nothing at all" would not be true: the portal's own code runs on the page. */
  privacyNothingSentByGame:
    'The game itself sends no statistics from this copy. Whatever the switch above says, every count the game keeps stays in this browser.',
  /**
   * Inside a portal, always. It names everything the game hands to the portal's code (see
   * src/services/platform/crazygames.ts): loading started and stopped, play started and stopped,
   * the two moments worth celebrating, and the parameters of every invite link it asks for.
   */
  privacyPortal:
    "You are playing inside a games portal. The portal runs code of its own on this page. The game tells it when the game starts loading and when it has loaded, when an island is being played, and when tonight's island is lit or a rare lantern's glass is won. It asks the portal for the links you can send to a friend and tells it what each is for: the kind of share and, for a challenge, the island. What the portal itself collects or keeps is described in its privacy policy.",
  /** True wherever the file is hosted: the build variable may name any static host. */
  privacySettingsFile: 'The game also fetches a small settings file of its own and sends nothing with it.',
  privacyReminders: 'Reminders are off unless you turn them on.',
  /** Where a reminder is a calendar entry there is nothing of the game's to turn on or off. */
  privacyCalendar: 'This browser cannot send reminders. A calendar entry you add is kept by your calendar, not by the game.',
  privacyNothingForSale: 'Nothing is for sale, and nothing random can ever be bought.',
  credits: [
    `${GAME.title} is made in code: every picture is drawn and every sound is synthesised as you play. There are no image files and no audio files.`,
    'Built with Phaser 4 and lit-html. Type: Fraunces and Figtree, under the SIL Open Font License.',
  ],
  /** Under About, while the licence notices (the file `licenses.txt` beside the game) are being read. */
  licencesLoading: 'Opening the licence notices.',
  /** The file could not be read from inside the game (a sandboxed frame, a host that withholds it). */
  licencesMissing: 'The notices could not be opened here; they are in the file licenses.txt, beside the game.',
  version: `Version ${GAME.version}`,
};

// --- When the game cannot start ------------------------------------------------------------------------

/**
 * The page (index.html) carries its own copies of both sentences, for a failure before any code of
 * the game runs; tests/unit/services/page.test.ts holds the copies equal to these.
 */
export const BOOT = {
  failed: `${GAME.title} could not start in this browser. Reloading the page may help; your progress is not affected.`,
  /** The browser cannot read the game's code at all, so reloading would not help. */
  tooOld: `${GAME.title} needs a newer browser than this one. Your progress is not affected.`,
};

// --- Debug panel (never shown in normal play) ----------------------------------------------------------

export const DEBUG = {
  noLevel: 'no board',
  noVariants: 'no experiment enabled',
};

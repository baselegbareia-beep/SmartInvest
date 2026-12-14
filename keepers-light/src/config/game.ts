/**
 * Fixed facts about the game. Nothing here is tuned by remote config or experiments;
 * tunable values live in ./tunables.ts.
 */

export type Mechanic = 'mirror' | 'fog' | 'bridge';

export const GAME = {
  title: "Keeper's Light",
  version: '0.1.0',

  /**
   * Night 1 of the daily puzzle, 00:00 UTC. It must be a Monday: the daily puzzle gets harder from
   * Monday to Sunday and every new mechanic debuts on the easiest day. Move this to your real
   * launch Monday before a public release, then run `npm run gen:dailies`.
   */
  launchEpochUtcMs: Date.UTC(2026, 11, 7),

  /** One chapter of the journal = one season = this many daily puzzles. */
  chapterLength: 28,

  /** The season bar starts this full (endowed progress), then fills with each lit house. */
  seasonBarHeadStart: 0.1,

  /**
   * First daily night (1-based) on which each mechanic may appear, each a Monday. One new mechanic
   * a week, fog first: it is the one where lanterns matter (light first, then walk).
   */
  mechanicDebutNight: { fog: 8, mirror: 15, bridge: 22 } as Record<Mechanic, number>,

  /** Bump when generator output changes for the same seed. Part of every challenge code. */
  generatorVersion: 1,

  /** How many nights of daily puzzles are pre-generated into src/data/dailies.json. */
  pregeneratedNights: 400,

  storage: {
    save: 'kl.save.v1',
    eventLog: 'kl.events.v1',
    remoteConfig: 'kl.rc.v1',
    debug: 'kl.debug',
  },

  /** A session ends after this long hidden; coming back later starts a new one. */
  sessionGapMs: 30 * 60 * 1000,
} as const;

export const MS_PER_DAY = 86_400_000;
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

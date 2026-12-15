# Keeper's Light

A daily one-line puzzle for phones. One thumb draws one unbroken line from the keeper over every
tile of a small island; lanterns light as the line passes. One puzzle a night, the same for
everyone, harder from Monday to Sunday. An endless Night Watch for "one more". A keeper's journal
that opens a page for every night you light, and an island that gains a lit house with it.

Built from the plan "an evidence-based plan for a simple, legitimately 'addictive' mobile game":
Phaser 4 + TypeScript + Vite, shipped as an installable web app (PWA). No server, no accounts,
nothing for sale. Every picture and sound is made in code.

- `docs/DESIGN.md` is the rulebook: rules of the puzzle, every flow, every analytics event.
- `CLAUDE.md` holds the working rules for anyone (or any assistant) changing the code.
- `LICENSES.md` lists every third-party package and font and the code by others inside them
  (Matter.js and poly-decomp inside Phaser among them), and states how the art and sound are
  made; the notices themselves ship with the game as `licenses.txt` (`npm run gen:licences`) and
  can be read inside the game: More, About, Open-source licences.

## Run it

```
npm install
npm run dev            # http://localhost:5173
```

Useful addresses while developing:

- `/#debug` adds a small debug chip to the screen; tap it (or press the backquote key) for the
  panel: move the clock a day, light the current board, unlock everything, erase the save, and see
  the frame rate, the experiment arms and the last analytics events.
- `/?e2e=1` exposes `window.__kl` for tests (see DESIGN.md section 10).
- `/#watch-<code>` opens a friend's Night Watch challenge; once accepted it stays on the Night
  Watch tab across reloads until it is lit or left.

## Check it

```
npm run typecheck      # TypeScript 7
npm test               # unit tests (vitest, plain Node)
npm run test:e2e       # end-to-end tests in Chromium (Playwright); builds the game first
npm run size           # size budget of dist/
```

The generator is never changed without its tests: `tests/unit/core` proves that every generated
board is solvable by an independent solver and that the same seed gives the same board.

### End-to-end tests

`npm run test:e2e` needs nothing running and nothing set. It type-checks the project, builds the
game four times into git-ignored `dist-e2e*` folders (the web build, the CrazyGames build, the
sandboxed preview, and a web build with made-up statistics keys) and serves them on 127.0.0.1,
ports 5314 (web), 5317 (sandboxed preview) and 5318 (portal, and the keyed build under `/keyed/`).
Those ports must be free. A cold run takes about seven minutes on four cores. A type error or a
failed build is printed with its file and message, and the run stops.

- **The same answer on any date and any machine.** Every test plays a night it chose (night 3
  unless it pins another), and every build sets each build variable itself, so a filled
  `.env.local` or variables exported in the shell change nothing under test. Nothing leaves the
  machine during a run: each request to another host is answered in the test or refused, and a
  WebSocket a worker opens, which the tests' routes do not see, is refused by the dead proxy that
  every browser context, and the browser itself, has.
- **Four projects:** `sealed` (the isolation checks, run first; if one fails, the phone and desktop
  tests do not run), `phone` (390 x 844), `desktop` (keyboard) and `alone` (timing, run last, one
  test at a time, whatever the others gave: it is the teardown of `sealed`). The time limits of
  `alone` want a machine not busy with other work: on four cores they hold beside two busy
  processes, not beside three or more, and a limit missed says the load average in its message.
- **A new machine** needs the browser once: `npx playwright install chromium` (the one that
  matches the Playwright in `node_modules`).
- **Switches:** `KL_E2E_REUSE=1` uses servers already running on those ports instead of building;
  `KL_E2E_WORKERS=n` runs n tests at a time (default 3);
  `npx playwright test tests/e2e/hint.spec.ts --no-deps` runs one file without `sealed` first.
- Do not run `npm run build` while the suite is building: Vite refuses a second build of the same
  mode in the same project at the same time.

## Build it

| Command | Output | For |
|---|---|---|
| `npm run build` | `dist/` | the web: an installable PWA with a service worker, playable offline |
| `npm run build:crazygames` | `dist-crazygames/` | the CrazyGames portal: SDK script tag, no service worker; the privacy text in More says that the portal's own code runs on the page |
| `npm run build:artifact` | `dist-artifact/` | sandboxed frames and strict hosts: no service worker, no outside address at all; with no public address it offers neither "Challenge a friend" nor "Share the game", and shared results carry no link |

Every path in a build is relative, so a build can be served from any folder. For itch.io, zip the
contents of `dist-artifact/` (or `dist/`) with `index.html` at the top level.

### Build variables (all optional)

Copy `.env.example` to `.env.local`. No key is ever committed.

| Variable | Effect |
|---|---|
| `VITE_PUBLIC_URL` | the public address used in share links and the reminder calendar entry. Web: defaults to the address the game is served from. CrazyGames: used only when the portal gives no invite link; without it shared text carries no link |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | send anonymous play statistics to PostHog (loaded only when set). Events carry only the game's own fields; switch on "Discard client IP data" in the PostHog project, since each request still arrives from the player's address and names the site's origin |
| `VITE_GA_GAME_KEY`, `VITE_GA_SECRET_KEY` | send them to GameAnalytics (loaded only when both are set). Event fields arrive as custom fields; a missing numeric field means zero. Its SDK adds browser and system version, platform, device names and connection type, and the privacy text in More says so in such a build |
| `VITE_REMOTE_CONFIG_URL` | a static JSON file of tunable overrides and experiment switches; applies from the next session |

Without keys the game sends nothing anywhere. With keys it sends the events declared in
`src/contracts/events.ts` and nothing that identifies a person; the player can switch statistics
off in More, and a browser that sends the Global Privacy Control or Do Not Track signal never
loads the statistics code at all.

## Browsers

Chrome and Edge 88, Firefox 79, Safari 14.1 (iOS 14.5) or newer. That floor was found by reading
the built files, not by running those browsers; the game itself has been run only in current
Chromium.

- The scripts need class fields and logical assignment (`??=` and its kin), which Chrome and Edge
  85, Firefox 79 and Safari 14.1 can read; `build.target` is `es2022`, and no built-in newer than
  those browsers is called.
- The style sheet needs `inset` and `:is()` / `:where()` for its layout (Chrome and Edge 88).
  Newer refinements have a fallback or are only a refinement: `dvh` units fall back to `vh`,
  `color-mix()` is asked for with `@supports`, `text-wrap` is skipped.
- A browser that cannot read the scripts gets one sentence instead of an empty page: "Keeper's
  Light needs a newer browser than this one. Your progress is not affected."
- On the oldest of these browsers a few things differ, and none of them stops play:
  - the screen behind an open sheet is not made inert (that needs Chrome 102, Safari 15.5 or
    Firefox 112), but the scrim still takes every tap and the sheet keeps the Tab key to itself;
  - before Safari 15.4 and Firefox 85, on a computer, a focus that lands before the first click
    or key (a sheet that opens by itself) shows its ring (`:focus-visible`); after a click or a tap
    no ring shows there either;
  - before Safari 16 the page and its scrolling panels do not hold back the browser's own bounce
    and pull-to-refresh (`overscroll-behavior`);
  - before Chrome 105, Safari 15.4 and Firefox 121 the edge of the page keeps its normal colour in
    high contrast (`:has()`);
  - before Safari 15 and Firefox 114 a browser cannot start the board maker as a module worker, so
    boards are made on the page itself and a new one can take a moment longer. That fallback has
    been tried only by making the worker refuse in Chromium.

## The daily puzzle and the calendar

Night 1 is the UTC day of `GAME.launchEpochUtcMs` in `src/config/game.ts`, which must be a Monday.
`src/data/dailies.json` holds the pre-generated puzzles of nights 1 to 400, so every player gets
the same board whatever version they run.

Fog arrives on night 8, mirrors on night 15 and bridges on night 22 (`GAME.mechanicDebutNight`),
each on a small island; a player who joins later gets that small island first, as a lesson,
before a daily puzzle that carries a mechanic they have not met (at most two lessons in a session,
one in the session of the first night; past that, tonight's puzzle teaches the mechanic on its own
board), so the puzzle itself stays the same for everyone. (If the dailies are ever generated again
before launch, nights 8, 15 and 22 must stay small boards that carry their mechanic;
`tests/unit/meta/lessons.test.ts` checks it.)

**Before a public launch:** set the epoch to the Monday of launch week, then
`npm run gen:dailies` and commit the file (the boards do not depend on the epoch, so the hash
pinned in `tests/unit/core/data.test.ts` stays as it is). **After launch** published nights must
never change: only append (`npm run gen:dailies -- --extend`, which keeps every stored night under
the generator version that made it), and check the file with `npm run gen:dailies -- --check`.
If the generator's output changes for an existing seed, follow CLAUDE.md, "Changing the generator".

## Experiments and tuning

`src/config/tunables.ts` holds every number worth tuning; `src/config/experiments.ts` holds the
plan's seven A/B experiments (first-night script, juice, difficulty curve, Night Watch access,
journal page or lantern only, share wording, streak or none). All ship **disabled**: every player
gets the control. Switch one on through the remote config file:

```json
{ "experiments": { "juice": { "enabled": true, "weights": { "full": 50, "minimal": 50 } } },
  "tunables": { "watch.rareLanternChance": 0.2 } }
```

A player's variant is a stable hash of a random local id and the experiment key, kept in the
save; every event carries the variants, and `experiment_exposure` fires once per session.

The remote file tunes within bounds and can never cross a player-first rule: a value outside its
bounds is dropped, not clamped (the list is in `docs/DESIGN.md`, section 8). It applies from the
player's next session, never in the middle of one.

**Difficulty.** The daily puzzle cannot be tuned remotely, by design: it is stored and identical
for everyone. `watch.curve` (`saw` or `linear`) is the one remote difficulty setting of this
build. Box sizes, the wanted difficulty of each step and the length of a Night Watch lap are
constants in `src/core/recipes.ts`: changing them changes generated boards, so it needs a release
and the procedure in `CLAUDE.md` ("Changing the generator").

## Where things are

```
src/core      rules, run, generator, solver, difficulty, hints, level data access (pure)
src/meta      save, calendar, streak, progress, share text, stats, wellbeing (pure)
src/services  storage, clock, analytics, remote config, platform, reminders, sound, haptics
src/game      the Phaser canvas: board scene, island scene (contract.ts is the seam)
src/ui        the DOM interface: renders AppState, emits Intents
src/app       the controller: flows, state, wiring (state.ts is the seam)
src/content   journal, discovery notes, lamp glass, strings
src/config    fixed facts, tunables, experiments
src/data      generated dailies and the 24 hand-checked boards (JSON)
tests/unit    vitest          tests/e2e   Playwright
```

## What this build does not do (on purpose, or not yet)

- **Reminders are honest about the web.** A website without a server cannot schedule an exact
  notification. Where the browser grants Periodic Background Sync (an installed Chromium PWA) the
  game asks for a daily wake-up, which may arrive late or not at all; elsewhere it offers a daily
  calendar entry instead. Exact reminders arrive with the store wrapper (Capacitor), which the plan
  schedules after the web launch.
- **Sound is synthesised**, not sampled. The plan suggested CC0 sample libraries with a licence
  log; synthesis keeps the build free of audio files, lets every lantern ring one step higher than
  the last, and leaves nothing to license. `src/services/sfx.ts` is the only file to change if
  samples are wanted later (log each file in `LICENSES.md`).
- **Nothing is sold.** The plan defers monetisation until the retention gates are met.
- **One chapter is written** (a prologue and 28 pages). After the 28th lit daily the puzzles, the
  stars and the streak go on, every house is lit and the journal says that the next chapter is
  not written yet. A player who starts in launch week gets there four weeks after launch, so
  chapter two has a date (launch checklist, item 9).
- **No server**: no accounts, no cloud save, no global leaderboard. Sharing is a text and a link.

## Launch checklist

1. Move `GAME.launchEpochUtcMs` to launch Monday; regenerate and commit the dailies (a bare
   `npm run gen:dailies`: after the epoch has moved, `--check` and `--extend` refuse the file until
   that run has rewritten its header).
2. Create the analytics projects, put the keys in the host's build variables, and check that the
   events arrive (the plan's 27 and five more, all declared in `src/contracts/events.ts`; the
   debug panel shows what is sent). In the PostHog project switch on "Discard client IP data".
3. Host the remote config JSON (any static host) and set `VITE_REMOTE_CONFIG_URL`.
4. `npm run typecheck && npm test && npm run test:e2e && npm run build && npm run size`.
5. Try the build on a cheap Android phone and an iPhone: first board in under three seconds,
   smooth dragging, sound after the first touch, install to the home screen, play offline.
6. CrazyGames: `npm run build:crazygames`, test with the portal's SDK QA tool, then submit to
   Basic Launch. The SDK calls live in `src/services/platform/crazygames.ts`; check them against
   the current SDK documentation before submitting.
7. itch.io: upload the zipped `dist-artifact/` as an HTML5 game, portrait, 390 x 844 or "mobile friendly".
8. Decision gates from the plan (organic players): continue if D1 >= 28% and D7 >= 7%; change
   direction if D1 < 15% after two rounds of improvement.
9. Before the end of the fourth week after launch: chapter two (28 pages and their longer texts in
   `src/content/journal.ts`, and what a lit daily lights once every house is lit). Until then a
   lit daily after the 28th gives stars and the streak only.

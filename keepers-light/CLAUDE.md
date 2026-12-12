# Keeper's Light: working rules

A daily one-line puzzle game for phones. One thumb draws ONE unbroken line from the keeper over
every tile of a small island; lanterns light as the line passes. One puzzle a day (the same for
everyone), an endless Night Watch, and a keeper's journal that opens a page a day.
Phaser 4 + TypeScript + Vite PWA. No server. Everything is drawn and synthesised in code.

`docs/DESIGN.md` is the rulebook: the rules of the puzzle, every flow, every analytics event, and
who owns which folder. Read it before changing behaviour. If code and DESIGN.md disagree, fix one
of them in the same change.

## Commands

```
npm run dev            # dev server
npm run typecheck      # tsc --noEmit (TypeScript 7)
npm test               # unit tests (vitest, plain Node)
npm run test:e2e       # end-to-end tests (Playwright, Chromium is pre-installed)
npm run build          # web PWA            -> dist/
npm run build:crazygames   # CrazyGames portal -> dist-crazygames/
npm run build:artifact     # sandboxed preview -> dist-artifact/
npm run gen:dailies    # regenerate src/data/dailies.json (see "Changing the generator")
npm run gen:pack -- --check   # re-verify the 20 hand-checked boards
npm run size           # bundle size budget
```

Before calling a change done: `npm run typecheck && npm test` pass, and anything a player can see
or touch was tried in a browser at phone size (390 x 844).

## How to work here

1. **Plan before a large change.** Anything that touches more than one folder, a contract file, the
   rules, the generator or the save format gets a short written plan first.
2. **Read every diff** before it is committed. Small commits, one purpose each.
3. **The level generator is never changed without tests.** `tests/unit/core` must keep proving that
   every generated board is solvable by the independent solver, and that output is deterministic.
4. **Fun first.** The core loop (drag, light, undo) is the product. Do not add systems around it
   until it feels good; never let a feature slow the first board or the restart.

## Hard rules

- **One source of truth for legality:** `src/core/rules.ts`. The scene, solver, generator and hints
  all ask it. Never re-implement a rule elsewhere.
- **Determinism.** A seed and recipe give the same board on every device: integer arithmetic only
  in `src/core` generation and grading (no `Math.random`, no `Math.sin/log/pow`, no float
  thresholds, total-order sorts). The daily puzzle must be identical for everyone.
- **Changing the generator.** If output changes for any existing seed: bump
  `GAME.generatorVersion`, re-pin the hashes in the determinism test, and regenerate
  `src/data/dailies.json`. Published nights must never change: after launch only append
  (`npm run gen:dailies -- --extend`). (Before the first public release nothing is published:
  the version stays 1, and the pins and the dailies are simply regenerated.)
- **Contracts.** `src/contracts/*`, `src/game/contract.ts` and `src/app/state.ts` are the seams
  between folders. The canvas never touches the save or analytics; the DOM interface never holds
  game logic; `src/core` and `src/meta` never touch the DOM.
- **No assets.** No image files, no audio files, no external fonts or scripts. The game runs on
  hosts with a strict content security policy and inside sandboxed frames: every browser feature
  (storage, workers, service worker, notifications, clipboard, vibration, audio) may be missing or
  refuse, and the game must carry on.
- **Save data** lives in `localStorage` under `kl.save.v1`. Changing the meaning of a field needs a
  version bump and a migration in `src/meta/save.ts`.
- **Every analytics event** is declared in `src/contracts/events.ts` and carries nothing that
  identifies a person. No keys in the repository (they come from `VITE_*` build variables).
- **Tunables and experiments** are read through the `RemoteConfig` service, never imported directly
  by gameplay code. Experiments ship disabled.

## Player-first rules (never negotiable)

Would the player approve if they knew exactly how this works? If not, it does not ship.

- Undo, restart and hints are always free. No lives, no energy, no timers that pressure.
- Nothing random is ever sold; nothing in this build is sold at all.
- No fake scarcity, no countdown pressure, no guilt in any wording, no dark patterns.
- A clear "done for today" screen. The endless mode is an offer, never a push.
- Streak freezes are free and automatic; a broken streak can be mended by playing.
- Reminders are off by default, offered once after three daily puzzles, one a day at most, worded
  neutrally, and easy to switch off.
- Play-time statistics are visible to the player. A one-question wellbeing check once a month.
- Readable without colour: states differ by shape. High contrast, large text and reduced motion
  are real settings. Haptics and sound can be switched off.
- Player-facing text is calm, plain and brief. No exclamation marks.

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
src/data      generated dailies and the 20 hand-checked boards (JSON)
tests/unit    vitest          tests/e2e   Playwright
```

# Keeper's Light: design reference

This is the rulebook the code is built from. It turns the plan ("an evidence-based plan for a
simple, legitimately 'addictive' mobile game") into decisions precise enough to implement and test.
Where the plan is silent, the decision made here is marked **(decided here)**.

## 1. The game in one paragraph

A one-thumb puzzle. Each board is a small island of tiles. You drag ONE unbroken line from the
keeper's tile over every tile exactly once; lanterns light as the line passes. There is one daily
puzzle, the same for everyone, harder from Monday to Sunday; an endless generated Night Watch;
and a keeper's journal that opens one page per daily puzzle. Everything is drawn and synthesised
in code: no image files, no audio files.

## 2. Non-negotiables from the plan

1. **Fun first.** The core loop must feel good on a grey board. Restart in under 300 ms.
2. **Time to first fun under 10 s.** No splash, no sign-up, no permission dialog, no tutorial text.
   The first board is on screen at once and teaches by itself; a hint appears only after 5 idle seconds.
3. **One thumb, lower half of the screen.** Every touch answers with sound, haptic and motion.
4. **Undo, restart and hints are always free.**
5. **Measured from day one.** Every event in `src/contracts/events.ts` has a call site.
6. **Ethical by default.** Every return mechanism must pass: "would the player approve if they
   knew how it works?" Red lines, each enforced in code review: no payment for randomness, no fake
   timers or fake scarcity, no guilt wording, no paid unblocking, no hidden prices, no data beyond
   what the game needs. There is nothing to buy in this build at all.
7. **Player wellbeing checklist:** a "done for today" screen; every notification can be turned off;
   free streak freezes; play-time statistics visible; free undo; no paid random items; a plain
   privacy note; a one-question wellbeing check once a month.
8. **Readable without colour.** Lit and unlit lanterns, mirrors, bridges, fog and the rare lantern
   differ by shape. High-contrast mode and large text exist. Reduced motion is respected.
9. **60 fps on a cheap Android phone.** No GPU filters, no per-frame redraw of the whole board.
10. **No server.** Progress lives on the device. Sharing is a copied text and a link.

## 3. Rules

`src/core/rules.ts` is the single source of truth; its header comment states the rules. In short:

- Cover every land tile exactly once with one orthogonal line from the keeper. End anywhere.
- **Lantern:** lights when crossed. Each one rings a step higher than the last.
- **Mirror** (`/` or `\`): the line is light, so it must turn the way the mirror reflects it.
  It cannot go straight through. Entering from any side is fine; ending on a mirror is fine.
- **Bridge** (axis h or v): crossed end to end. Entered only along its axis, left straight ahead.
- **Fog:** a fogged tile is fully visible but cannot be entered. A lit lantern clears the fog on
  the eight tiles around it. Undo past the lantern and its fog returns. A lantern on a fogged tile
  is drawn above the mist, with the outline it has on a clear tile.
- A level has full information. Nothing is hidden, so a clean line is always earned by thinking.

Stars: 3 = clean line (no undo, no hint). 2 = no hint and at most three undos. 1 = lit. A restart
counts as one undo, and How to play in More says so ("a restart counts as one step back").
Counting rules live in `src/core/run.ts`. One continuous drag back is one undo however many tiles
it removes; lifting the finger ends it. A slip of the finger is forgiven: taking back the tile
just drawn within 0.8 s is not an undo. A board forgives three slips (`FORGIVEN_SLIPS`); after
that a quick step back counts like any other, so drawing a tile and taking it straight back is
never a free look ahead. The count is kept with the line in progress.

**A doomed line shows at once.** When the line cuts tiles off from its head (`Line.stranded()`),
those tiles shiver on the board straight away, so a fatal move is felt when it is made, not a
dozen tiles later. It is feedback after the move, never advice before it.

## 4. Where boards come from

| Source | What | Notes |
|---|---|---|
| `src/data/first-nights.json` | 20 hand-checked boards | 1-3 are the first-night boards (the 60-second script). 4-20 are the opening stretch of Night Watch. Base rules only. Boards 1 and 2 cannot be lost (every walk from the keeper finishes); `npm run gen:pack -- --check` refuses a pack where they can. |
| `src/data/dailies.json` | pre-generated daily puzzles, night 1 to 400, and which generator version made which nights | Written by `npm run gen:dailies`, committed. A stored night is served exactly as stored, whatever the generator would make today, so everyone gets the same board whatever app version they run. After launch the file only grows (`-- --extend`); `-- --check` verifies it. Past the end, the client generates from the same seed formula with its own generator version. |
| runtime generator | Night Watch from its 18th board on (after the 17 pack boards), and friend challenges | Generated in a Web Worker one board ahead, so the next board is always instant. Where workers are refused, the main thread makes the same board in slices of 4 ms with the event loop in between (one slice a frame for a board that was only prefetched), so no frame waits for a board. A prefetched board that is asked for before it is ready moves to the front and is finished in slices from where it was. |

**Calendar.** Night `n` = whole UTC days since `GAME.launchEpochUtcMs` + 1. The launch day is a
Monday. Difficulty by UTC weekday: Monday easiest, Sunday hardest. A player who arrives at a
weekend therefore meets the hardest islands straight after the first night; the puzzle stays the
same for everyone, so until three dailies are lit a `hard` or `expert` night says so under the
board before the first move ("This is one of the week's harder islands. Undo and hints never run
out."), unless a resting streak's line takes its place (section 6, Streak).

**Mechanics over time (decided here).** The daily puzzle is identical for everyone, so mechanics
arrive by calendar: nights 1-7 base rules, mirrors from night 8, fog from night 15, bridges from
night 22, each debuting on a Monday on a small board built around it. From night 29 any mix can
appear, more of them later in the week. A player who is there on a mechanic's first night meets
it on that small board. A player who joins later is paced; the puzzle is never changed for them:
before a daily puzzle that carries a mechanic they have not met, they first get that mechanic's
**lesson**, the small island it first appeared on (the daily puzzle of `GAME.mechanicDebutNight`),
one lesson per unmet mechanic in the order the mechanics were introduced, and then tonight's
puzzle (section 6, Lessons). The first time a mechanic is on a player's board, on its own night,
on a lesson or anywhere else, is their "discovery" (section 6). Night Watch uses only mechanics
the player has already discovered.

**Story pacing (decided here).** Journal pages and houses are personal and in order: your Nth lit
daily opens page N and lights house N, whatever the calendar says. Nobody reads the mystery out of
sequence and a missed day costs nothing. A chapter is 28 pages; the "season bar" is chapter progress
and starts 10% full.

## 5. Generator, solver, difficulty (src/core)

Path first, decorate after, so every board is solvable by construction; then an **independent**
exact solver proves it anyway and a seeded playout grades it.

1. **Shape and path.** Inside a `w x h` box choose a connected island (erode from the edges and
   corners, optionally one inner pond), then find a random Hamiltonian path over it by randomised
   depth-first search with Warnsdorff ordering, jittered, under a node budget; retry with the next
   attempt number on failure. The path's first cell is the keeper.
2. **Decorate from the path.** Lanterns at spread-out path indices (never index 0). Mirrors only on
   cells where the path turns, with the orientation that produces that turn. Bridges only on cells
   where the path runs straight, with the matching axis. Fog only on cells that lie in the 3x3 of a
   lantern the path reaches EARLIER, so the reference solution never meets fog. Never decorate the
   keeper's tile; a tile carries at most one of lantern, mirror, bridge; fog may sit on any of them.
3. **Verify.** `solver.ts`: depth-first search over `Line.check`, pruned by connectivity of the
   uncovered tiles and by dead-end counting, with a node budget. It reports solvable, the number of
   distinct solutions up to a cap, and nodes visited. It never reads `level.solution`.
4. **Grade.** `difficulty.ts`: 200 seeded playouts of a "casual walker" (uniformly random among
   legal moves that do not strand the line at once: after the move there is still a legal move,
   every uncovered tile can still be reached from the head through uncovered tiles, and at most one
   uncovered tile is a dead end; the exact definition is the header of `src/core/difficulty.ts`).
   `casualWins` out of 200 gives the tier by integer thresholds: gentle >= 120, easy 60-119,
   medium 20-59, hard 6-19, expert 0-5. `difficulty = 100 - round(100 * wins / 200)`.
5. **Aim.** Each recipe (size, island coverage, counts per mechanic, wanted tiers) is
   rejection-sampled: try attempt 0, 1, 2, ... keeping the best board so far; it is accepted as
   soon as its tier is allowed (the most wanted tier at once, each further wanted tier after two
   more attempts, or after `Recipe.tierPatience` attempts where a recipe sets it: the peak of a
   Night Watch lap sets it to its attempt limit, so `hard` is held out for); after the attempt
   limit keep the closest. The walker stops early on an attempt that can no longer replace the
   best board so far; that saves work and changes no board. A generated board that the walker
   lights almost every time is a corridor, not a puzzle: recipes cap `casualWins`
   (`Recipe.maxWins`, 180 of 200 for every daily and Night Watch recipe), so such a board is
   passed over while anything better turns up. Attempt
   numbers feed the seed, so the result is deterministic.

**Determinism is a hard requirement.** The same seed and recipe must give the same board on every
engine: integer arithmetic only in anything that affects the result (mulberry32-style PRNG with
`Math.imul` and `>>>`; Fisher-Yates shuffles; total-order comparators with index tie-breaks). No
`Math.random`, no `Math.sin/cos/log/pow`, no float thresholds, no reliance on object key order.
`GAME.generatorVersion` must be bumped whenever output changes for an existing seed; a unit test
pins hashes of a few boards to catch accidental changes. `dailies.json` records the version that
made each range of nights: nights of the current version are compared with fresh generation,
nights of older versions are pinned by hash and kept as stored (the procedure is in CLAUDE.md,
"Changing the generator"). The generator, the grading and the solver do their work a piece at a
time (`src/core/steps.ts`) so the main thread can pause between pieces; there is one
implementation, and no clock is read in generation or grading.

**Hints** (`hint.ts`): run the solver from the current line. If it can be finished, show the next
`tunables.hint.steps` tiles. If not, find the longest prefix of the line that can still be finished
and show where to step back to. Budgeted; falls back to the reference solution's common prefix.
A way on stays on the board for 4 s or until the next step. A step-back mark (the ring on the tile
to go back to, the dimmed tail, the framed tiles to take from there) has no clock: it stays until
the head is back on the marked tile, or the line grows, or the board is restarted or replaced. An
Undo that stops short of the marked tile leaves the mark in place with a shorter tail
(`src/game/board/hintLife.ts`); the caption that goes with the mark lives exactly as long. A
return to the board's tab is not a replacement: while the run is still being played and the line
is still past the marked tile, the app hands the mark back with the board (`BoardOptions.hint`),
the board draws it again from the line as it is now (a tail an Undo had shortened comes back
short), and its caption stays. Nothing is counted again; as with any caption of a board tab, its
words come back to the live region with the board, so a screen reader reads them once more. A way
on never comes back.

**Night Watch curve.** `saw`: laps of five boards: three easy, one hard, then a breather. The
three easy boards all want `easy`: the first is the lightest (the smallest island of the three,
one mechanic at most), the second and third may carry two mechanics and take a slightly fuller
island each. The fourth is the peak: it holds out for `hard` through all of its attempts and keeps
`medium` only when none gave it, on an open island that never fills its box. The fifth is one box
smaller, carries one mechanic at most and wants `gentle`, then `easy`. The lap's box grows slowly
(5x5 for two laps, 5x6 for three, then 6x6) and stops there, so boards stay 30-90 seconds; it is
the peak that grows with the box (21-23 tiles, then 23-27, then 26-32), while the easy boards stay
between 16 and 25 tiles and become more broken instead. `linear`: the same boxes without the laps
(easy, then medium, then medium and hard in turn). Boards 1-17 of a player's Night Watch come from the hand-checked pack,
in the same order whatever the curve: the two curves differ from board 18 on, so the `watch_curve`
experiment can only be read for players who got that far.

**Challenge codes** (`LevelSource.watchCode` / `parseWatchCode`, in `src/core`): a short string of
ASCII letters, digits and hyphens that encodes the generator version and the key of a Night Watch
board (run seed, position, mechanics, curve), with a check character. The link is `#watch-<code>`;
only a plain `#name` hash survives every host the game runs in.
A code containing anything but ASCII letters, digits and hyphens is refused before it is
upper-cased.

## 6. Flows (src/app)

**Boot.** Create services, load the save, freeze tunables and experiment variants for the session,
mount the DOM shell, mount the canvas, show the first board. Fire `load_time` when the first board
is interactive (the time since the page opened, less the time it spent hidden before that; the
first night's `t_ms` leave that time out too), then `session_start` (and `notif_open` when the visit came from a reminder) once
`platform.init()` has settled as well: in the same task on the web and in the artifact build,
later on a slow portal, where `load_time`, `ftue_step_1` or a quick `level_start` may come first.
That hidden time is known from the page's first moment: the page's own script in `index.html`
notes every change of visibility on the page's clock (`performance.now()`), and `main.ts` takes
that record over (which ends the noting) in the same task in which the game starts listening
itself. So the wait for the game's files counts as hidden when the page was hidden, and a hidden
stretch still going on when the controller is made counts from its own beginning. Where a host
refused that script there is no record, and only hidden time after the game started counts.
A page hidden or closed before that, with its first board ready, sends `session_start` with what
is known, then `session_end`: never two `session_start`s for one page load, never a `session_end`
without one. A page that starts in the background (a restored tab, a link opened in a new tab) is
told so before the canvas starts: `main.ts` calls `app.pageHidden()` when
`document.visibilityState` is `hidden`, so the controller learns of visibility in one way only.
Such a page, like any page whose first board becomes ready while it is hidden, has shown nobody
anything. It sends `load_time` and waits: its `session_start` goes out when it is first shown (and
`platform.init()` has settled), that showing is the page load's one session however long it
waited, never a second one, and play time and `duration_s` count from it. A page closed unseen has
neither begun nor ended a session. If another copy has saved meanwhile, it reloads once when it is
shown (section 8, Two copies). After
`session_start` the source parameters are removed from the address. Nothing may delay the first
board: no awaited network call, no sheet before it is visible.

**First night (the 60-second script).** Three boards from the pack, each loading the instant the
previous one is lit, with no sheet in between.

| Board | Size | Shows | Teaches |
|---|---|---|---|
| 1 | 3x3 box, keeper in the centre, 1 lantern: every walk from the centre finishes, so it cannot be lost | board only: no counters, no buttons, no caption, no tab bar (`AppState.bare`); the header carries just the game's name and "First night". A ghost fingertip traces a path from the first frame. | drag through every tile |
| 2 | 4x4 island of 13 tiles (two corners and one inner tile are water), the keeper inside, a lantern in each of the other two corners: every walk from the keeper finishes, so it cannot be lost either | board only. Ghost only after 5 idle seconds (`ftue.idleHintMs`), from wherever the player's line is. | longer line, more lanterns |
| 3 | 4x4 box with a tempting dead end | the Undo button appears; it glows when the line is stuck. | mistakes are free |

**The ghost** (`BoardOptions.ghost`, `src/game/board/ghost.ts`). After `ftue.idleHintMs` without
input (board 1: from the first frame) a ghost fingertip answers the line the player has drawn,
whatever it is. On the reference line, the untouched board included, it goes on along the
reference line. On any other line that can still be finished it goes on from the head along one
way to finish (the hint's search, asked for every tile that is left). On a line that cannot be
finished it goes back along the line, from the head to the last tile from which it can be: the
gesture that rescues the board. Any input sends it away and the idle wait starts again. Boards 1
and 2 cannot be lost; on board 3 the way back is what the ghost shows after a wrong start.

Events: `ftue_step_1` board 1 on screen, `ftue_step_2` first move, `ftue_step_3..5` boards 1-3 lit.
Then the **prologue sheet**: the journal's Prologue ("The last lantern went out at three in the
morning. The keeper did not return...") with **One more night** (start tonight's puzzle, after the
lessons it calls for, or the friend's challenge the game was opened with) and **Continue tomorrow** (close; tonight's board waits
untouched, no nagging). If `ftue.enabled` is false the boards are skipped and the prologue is
simply present in the journal; the first board is then tonight's puzzle, or the lesson it calls for.
The first night is over when this sheet is answered or closed. A page reloaded before that opens
on the lit third board with the sheet over it, and `ftue_step_5` is not sent again. A friend's
link that is followed while this sheet is open changes the sheet in place: from then on its main
button reads **Open your friend's island** and opens it.

**Tonight.** Load night `n` (restoring an unfinished line), or first the lesson it calls for
(Lessons, below). For every mechanic on the board the
player has not met: a **discovery sheet** first (the keeper's note, the rule in one sentence), the
`discovery` event, and a highlight on those tiles. Controls: Undo, Restart, Hint. A refused move
gives a specific bump on the board and a one-line caption (mirror, bridge, fog); a stuck line makes
Undo glow. No running clock is ever shown **(decided here: calm over pressure)**.
With a keyboard: arrow keys and WASD steer the line wherever focus is, except in a text field, a
time field, a select, or a control that uses arrow keys itself; Z or Backspace steps back, R
restarts, H hints (not while a sheet is open).

**Lessons (for a player who joined late).** Whenever tonight's puzzle is about to be shown, and it
is not lit and no line of it is in progress (a line longer than the keeper), every mechanic on it
that the player has not met and that first appeared on an earlier night gets its lesson first: the
small island of that mechanic's first night, after its discovery sheet. One lesson per mechanic,
in the order mirrors, fog, bridges. A lesson is played in the Tonight tab. The header reads "A
small island first · Mirrors"; before the first move one calm line stands under the board ("This
small island is for trying mirrors. Tonight's puzzle follows."); the controls are Undo, Restart,
Hint and a quiet **Skip to tonight's puzzle**. When it is lit there is the usual celebration and
nothing else: no sheet, no result, no house, no journal page, no streak, no "Nights lit". The next
lesson, or tonight's puzzle, glides in. A lesson is not a daily puzzle: it counts as play time,
and nothing else of it is saved but the discovery. Its line is not kept, so a page reloaded during
a lesson asks the question again: a mechanic whose sheet was confirmed is met and its lesson is
not given twice. **Skip to tonight's puzzle** leaves this lesson and every lesson still to come:
the discovery sheets of the mechanics not yet met are shown before tonight's puzzle, as always,
and no lesson is offered again in this session (a later visit offers the small islands again to a
player who has still not met the mechanic). A lesson is given only when the board of the
mechanic's first night really carries it; otherwise tonight's puzzle explains the mechanic with
its sheet. On a mechanic's own first night the daily puzzle is the lesson, as for everyone. The
first night, Night Watch and a friend's challenge are never preceded by a lesson. The
harder-island line of section 4 still shows under tonight's puzzle after the lessons.

When the last tile is covered: record the result, update the streak, open the next page, light
the next house, grant milestone glass, fire `level_complete` and `daily_complete`; after the
celebration open the **done-for-today sheet** (`done_for_today_shown`): stars, tries, what the
night earned (new lamp glass, the end of the chapter), streak, house and season bar, the new
journal page with "Read more", then **Share** (which opens the share sheet of section 8 over this
sheet and gives it back as it was), **One more night (Night Watch)** as an offer, and
**Done for today**. It closes by saying plainly that this was the whole
of tonight's puzzle and when the next arrives; while the sheet is open that time counts down minute
by minute, in step with the note under tonight's lit board. Left open past 00:00 UTC, the sheet
does not start counting down to the night after: its closing line becomes "That was the whole of
night N's puzzle. The next one is ready." and the note under the lit board says "The next puzzle
is ready"; neither ever shows 24 hours, and closing the sheet, however it is closed, brings the
new night's board at once.
Reopening the Tonight tab shows the lit board and that same note.

After **Done for today** at most ONE follow-up may appear per session, in this order of priority:
the reminder offer (section 8) if eligible, else the monthly wellbeing question if due. A stale
copy (section 8, Two copies) asks neither. The monthly question counts as asked from the moment it
is on screen, as the reminder offer does: its time is written at once, so a page closed or reloaded
with it open, or a copy that another copy saves over before it is answered, does not ask it again
within the month. An answer adds itself and its time; **Skip** and the close mark add nothing.

The game compares the night with the clock on every tick, four times a second, so a new night is
noticed within a moment of 00:00 UTC. A night that rolls over while a line is in progress may still
be finished and counts for its own night; an untouched or finished board is replaced by the new
night at once, with a short toast. An open sheet, or tonight's board while its celebration runs,
holds the change back: the new night's board comes the moment the last sheet closes, however it is
closed, and otherwise as soon as the celebration is over. A celebration the player leaves by
changing tabs is over only when they come back to Tonight, where the done-for-today sheet opens;
the new night waits until then, and comes when that sheet is closed.
A lesson belongs to no night: a new night that begins while one is on screen leaves it there with
the same short toast, and the puzzle that follows it is the one of the night it then is.
The night is read from the clock at the moment a daily is completed, so a puzzle finished just
after 00:00 UTC gets the late sheet (**On to tonight**) and no second message: the toast "A new night
has begun. This puzzle still counts for its own night.", if it is still waiting or on screen, is
taken back when the sheet opens; every other toast keeps its place, and the one behind it is shown
for its full time. A clock that moves
back is not a new night: the board of the night it now is comes without a toast, nothing is
reported as left, the streak is not touched, and a line stored for the later night stays in the
save until a new line replaces it.

**Night Watch.** Open from day one unless `watch.access` is `afterDaily`, in which case the tab
explains that it opens after tonight's puzzle and offers the way there. Controls: Undo, Restart,
Hint, Skip. A lit board shows its stars and one line in place of the caption and the controls become
**Next watch** and, where the game has a link to hand out, **Challenge a friend**; there is no
sheet, so the loop stays one tap long. A rare
lantern (chance `watch.rareLanternChance`, never before `rareLanternMinSolved` boards, only while
rare glass remains) carries one lamp glass; lighting the board keeps it (`cosmetic_unlock`), told by
a toast. `night_watch_start` fires on entering the mode with its source.
Entered from the sheet that offers to mend a resting streak (source `streak_repair`) while the
board on the table is already lit, Night Watch goes on to the next watch at once, as **Next watch**
does, with its own `night_watch_start` (source `next`). While a streak waits to be mended, a Night
Watch island says "Light this island and your streak carries on." before its first move; any other
caption the board has to show takes its place, and it is not shown once the streak is mended or
started fresh. If the next island cannot be prepared, the error is reported (`error`, where
`levels.watch`) and nothing is lost: a board on the table stays, with the toast "The next island
could not be prepared. Please try once more.", and its button asks again; a skip counts (the watch moves on by one
in the save), and is reported (`level_abandon`, reason `skipped`), only once the skipped board has
given way: the next island has arrived, a newer request has taken over, or a new night has closed
the watch in the `afterDaily` arm. It is written and reported in the same moment, once, so a board
reported skipped never comes back. With no board
on the table the tab says "This island could not be prepared." and offers **Try once more**.
A friend's island that cannot be prepared goes back to where it was before it was opened: waiting
in Night Watch. Its link counts as unread again, so following the same link asks again, and
whatever offered it offers it again. On the Night Watch tab a board already on the table comes
back with the same toast, and the tab, with its badge, asks for the friend's island when tapped;
with no board on the table the tab says "This island could not be prepared." with **Try once
more**, which asks for the friend's island. On another tab, the Night Watch badge offers it. Its
`night_watch_start` (source `challenge_link`) is recorded only when the island arrives. As the
first screen of a page load, the tab with **Try once more** is what the page shows when it is
ready.
In the `afterDaily` arm a new night closes the watch again until tonight is lit, also when one of
its boards is on the table: the board is put away with its line kept in the save and the tab shows
the locked view. A board whose celebration is running and a friend's island are left alone. A
streak waiting to be mended keeps the watch open until it is mended or **Start fresh** is chosen.

**Friend challenge.** Opening `#watch-<code>` shows a short intro sheet; the link stays in the
address until that sheet is answered, so a reload shows it again. Accepting it puts the same board
the friend played on the Night Watch tab and keeps it in the save (`save.watch.challenge`: the
code and the line so far) until it is lit or left. While it is kept, a reload opens the game on
Tonight as always and the Night Watch tab holds the friend's island with its line and without the
intro. Its controls are Undo, Restart, Hint and **Back to your own watch**, which shows the
player's own board with its own line and forgets the challenge once that board has arrived; if it
cannot be prepared, the friend's island stays on the table, still kept, with the toast "The next
island could not be prepared. Please try once more." While the watch is closed (`afterDaily`), the
challenge is forgotten at once and the tab shows the locked view. Lighting it opens a sheet of its
own (stars, tries) with **Send your result back**, **Done** and **Go on to Night Watch**. A new link
replaces a kept island only once its own intro is accepted and its island has arrived; if that
island cannot be prepared, the kept island stays as it was. A kept code that no longer decodes is
dropped without a word. None of this touches the player's own Night Watch. A brand-new player gets
the first-night boards first.
A link followed while the game is open is read at once. On the Night Watch tab, with no sheet open
and no line in progress, the friend's island is shown straight away; anywhere else it waits in
Night Watch with a badge and the toast "A friend sent you an island. It is waiting in Night
Watch." The same link can be followed again later. During the first night it waits for the
prologue sheet, whose main button then reads **Open your friend's island**, also when the link
arrives while that sheet is already open. No badge is set and no toast is shown or kept for later.

**Streak.** Counted in nights with a lit daily. Missing a night spends a freeze automatically
(`streak_freeze_used`, a calm toast on return). Two freezes at most; one is earned back at every
multiple of seven nights. If an absence outlasts the freezes the streak is "resting": on return a
sheet offers to **mend it** by lighting one Night Watch board (free, no timer, valid until the next
daily is lit, and the sheet says so: "Light one Night Watch island before tonight's puzzle and it
carries on from 7. Or start fresh tonight.") or to **start fresh**; the personal best is always
shown. While a streak rests, its chip says the same ("Your streak of 7 nights is resting. Light one
Night Watch island before tonight's puzzle to carry it on. Best: 7 nights."), and tonight's puzzle
says "Your streak rests. Light a Night Watch island first to carry it on." under the board before
its first move, in place of the harder-island line (section 4); any other caption the board has to
show takes its place, a lesson keeps its own line, and it is not shown once the streak is mended or
started fresh. In the `none` arm no streak is shown anywhere. The streak chip says what its words mean: "3 nights in a row. 2 streak freezes
ready: a missed night will not break it. Best: 5 nights." (one: "1 streak freeze ready: ..."; none:
"3 nights in a row. No streak freeze ready just now. Best: 5 nights."). How to play in More has one
line about freezes and mending, worded from `streak.maxFreezes` ("Miss a night and the streak holds
by itself, up to two nights: each one uses a streak freeze. After a longer break, one Night Watch
island lit before the next daily puzzle mends the streak."), left out in the `none` arm.

**Journal, island, collection.** The Journal lists unlocked pages (short text, "Read more" for
the longer one) and discovery notes; reading time is measured while a page is on screen
(`journal_page_view`). The Island shows 28 houses and the tower; each lit daily lights the next
house; tapping a lit house shows that night's result and a link to its page (`map_view` on open).
The collection shows lamp glass, how each is found, and lets the player wear one.

**Wellbeing.** After `wellbeing.breakReminderMinutes` of continuous play, one quiet toast per
session suggests a break. The stats screen shows play time today and in total.

## 7. Analytics: when each event fires

`session_start` carries `source` and `first_source` (section 8, Sharing).
`level_start`: once per level per session, on the first move of its board, or when the debug panel
solves it. (A board that was only shown has not been started: both play tabs always hold a board,
so "shown" would count boards the player never meant to play.)
`level_complete`: on the last tile. `level_abandon`: a started, unfinished level is skipped, replaced
by a new night, left by **Back to your own watch** or replaced by another friend's island (reason
`left`), or left when the session ends (once per level per session). A Night Watch board that is
skipped and a friend's island that is left or replaced are reported only once the board that takes
its place has arrived; if that board cannot be prepared, nothing is reported and the board stays in
play. A board already set aside is reported at once when it can no longer come back: a newer request
takes over, or a new night closes the watch in the `afterDaily` arm. A skipped Night Watch board is
written skipped in that same moment (the save's watch moves on by one), so a board reported skipped
never comes back, and a skip is written once however many requests overtake it. One set aside when
progress is erased is not reported. `restart`: Restart
pressed with a line longer than the keeper. `hint_used`: each hint.
A lesson (section 6) reports as a level of its own: `level_start`, `level_complete`,
`level_abandon`, `restart` and `hint_used` carry `mode: 'lesson'` and `id: 'lesson-<mechanic>'`
(`lesson-mirror`, `lesson-fog`, `lesson-bridge`) with the grade of the small island. Its
`discovery` carries `mode: 'lesson'` and is sent once per mechanic per player, when the note is
confirmed. A lesson that was begun is abandoned as `skipped` (**Skip to tonight's puzzle**) or
`session_end`, never `left`: a new night does not replace it. It sends no `daily_complete`, no
`done_for_today_shown` and no streak event. On a portal a lesson is a board like any other:
`gameplayStart` on its first move, `gameplayStop` when it is lit, skipped or under a sheet.
`share_click`: one per action taken on the share sheet (section 8), never for opening it:
`web_share` when the device's own share took the text, `clipboard` when a copy worked, `manual`
once when copying was refused and the note appeared. Whichever of these it was, `portal` is
reported in its place when the link in the text is the portal's own invite link.
`session_end`: page hidden or
closed; flush sinks. A stale copy (section 8, Two copies) flushes the sinks only and leaves the
stored event log alone. `settings_change`: one per changed setting, including the reminder switch and
the lamp glass; a reminder time typed with the keyboard is one change, sent when the entry is
finished (the focus leaves the field, Enter is pressed, the field rests for 1.5 s, or the page is
hidden or about to go), a time from a picker is sent at once, and a cleared time field sends none;
a calendar entry switches nothing on and sends none; the statistics switch is
applied before its own change is reported, so "off" stays on the device and "on" is the first
thing a sink hears. `journal_page_view` is not sent for a sheet that shows no page (the
lantern-only arm); discovery notes still report. `error`: `window.onerror` and unhandled rejections, message trimmed to 120
characters, no stack. `experiment_exposure`: once per session per enabled experiment.
Every event carries `app_version`, `platform` and the player's variants as context.
On a portal, `gameplayStart` is called on the first move of any board, first-night boards
included, and `gameplayStop` when a board is lit, when a sheet opens over a board, when the tab is
left and when the page is hidden.

## 8. Services (src/services, src/meta)

**Storage.** `localStorage` behind `KeyValueStore`, tested with a write at start; if it is missing
or throws, fall back to memory and say so in More ("Progress lasts for this visit only").
The save is validated on load (wrong types fall back to defaults field by field), migrated by
version, written at most every 250 ms and flushed when the page hides.
A storage that can be read but not written seeds the memory store from the keys in `GAME.storage`
and `<save>.future`, so the visit continues from the real progress; More still says progress lasts
for this visit only, and nothing on disk is touched.

*Two copies on one device.* Two copies of the game can be open at once (two tabs, or a tab and the
installed app). Each holds the whole save in memory and writes it whole, so before every write the
save store reads storage again: a save there that this copy neither read nor wrote means another
copy has saved since, and this copy is **stale**. A stale copy never writes again, so it cannot
undo a night lit elsewhere; play in it continues in memory only. The app is told once
(`SaveStore.onStale`) and asks again whenever the page comes to the front or the browser reports
that storage changed (`SaveStore.isStale`). A stale copy that comes to the front reloads at once,
so the player sees the game as the other copy left it. A copy that becomes stale while it is on
screen (two windows side by side) does not reload by itself, since two visible copies would reload
each other for ever: it shows a toast that stays, "This game was continued in another tab. Reload
to carry on from there.", with **Reload**. The notice is shown during the first night too, goes
before an update toast, and comes back when a board is lit on a stale copy (that board is not
saved, and the notice says so). Where the browser does not reload within two seconds, the copy
carries on and shows the notice. Storage that was cleared, a write the browser refused and the
in-memory fallback are not staleness.
A copy that was loaded in the background and is stale when it is first shown reloads once in the
same way and shows no notice. A stale copy does not write the stored event log either: when it is
hidden or closed it calls `Analytics.flush({ localLog: false })`, so the sinks still hear its
`session_end` and the log in storage stays the other copy's (after an erase there, the new player's
alone). Nor does it touch the reminder: it never writes the worker's copy of the reminder or
registers or removes the wake-up (save for one race: a switch turned on while the copy was still
current, whose browser dialog is answered after the other copy saved, still registers the wake-up
and writes the worker's copy, until a current copy next syncs the stored save). It asks no
follow-up after **Done for today**, and its reminder switch, calendar button and time, **Remind
me** on a reminder offer that was already open when it became stale, and the answers, **Skip** and
close mark of a monthly question that was already open then, change nothing and bring the notice
back: the sheet closes, nothing is kept, no `wellbeing_survey` is sent and no thanks is shown, and
the time field shows the kept time again. A cleared time field shows the kept time again without
the notice, as in any copy: no time was chosen. A notice that stays (this one or the update toast,
`durationMs: 0`) never hides the last control of a scrolling tab: while one is shown, More and the
Journal carry the class `is-under-notice` and end with extra room as high as the part the notice
covers (`--notice-room`, measured by `src/ui/index.ts` after each render and on resize, kept while a
sheet moves the notice to the top, none where the notice lies beside the view).

*Erase progress* (in More) starts the game over: a new anonymous player id, first night, daily
puzzles, streak, journal, discoveries, Night Watch run, lamp glass, statistics and wellbeing
answers. It keeps what the player told the game about themselves: every setting (sound, ambience,
haptics, contrast, text size, reduced motion, anonymous statistics, the reminder switch and time),
the record that the reminder was offered and how it was answered, the time of the last wellbeing
question, and where the first visit came from. It is the player's explicit wish, so it is written
even from a stale copy, which is then no longer stale. A stale copy takes the reminder switch and
time and the record of the reminder offer from the stored save, where the other copy may have
changed them and which the worker and the wake-up follow, and keeps the later of the two times of
the last wellbeing question; the other settings and where the first visit came from are kept as
this copy shows them. Where the stored save cannot be read, all that is kept is this copy's. The
local event log is emptied (`Analytics.forget`) and the page reloads, so that every later event
belongs to the new player; from the erase until the reload nothing is reported. Nothing a statistics
service kept in the browser outlives the erase. `forget()` lets every remote sink go for the rest of
the page (a running SDK is switched off through its own flag, so not even its session end leaves as
the page closes; a file still on its way is not started when it arrives), removes every
`localStorage` entry whose name begins with `GA::<this build's game key>::` (GameAnalytics keeps its
player id, session count and unsent events there; another game's entries on the same origin stay)
and writes the mark `kl.erased.v1`. The next page load removes such entries again before any service
is started, because the closing page's SDK may write some after the erase, and clears the mark.
PostHog runs with `persistence: 'memory'` and keeps nothing in the browser. The page load that
follows an erase says so once with a toast, unless it opens on a bare first night, which is its own
confirmation (`main.ts` reads the mark before the services are created and passes it as
`AppDeps.erased`). Where the save is not kept between page loads (storage refused) there is no
reload, since it would undo the settings: the page goes on as the new player and shows that toast
itself, on the same condition.

**Analytics.** A facade with sinks. `local`: ring buffer of the last 200 events (for the debug
panel and tests), always on. `console`: in development. `posthog` and `gameanalytics`: only when
their keys are set at build time (`VITE_POSTHOG_KEY`, `VITE_GA_GAME_KEY` + `VITE_GA_SECRET_KEY`)
and the browser sends neither Global Privacy Control nor Do Not Track; loaded with a dynamic
import so they cost nothing otherwise, configured for the minimum (no autocapture, no session
recording, no cookies). `remoteSinks()` names them for the whole visit whatever the switch says,
and the privacy text in More is written from it, never from what happens to be switched on.
PostHog events leave one at a time with the game's own properties plus `token`, `distinct_id`,
`$lib`, `$lib_version`, `$process_person_profile: false` and `$geoip_disable: true`, and nothing
else (an allow-list: no page address, referrer, user agent, screen, language or time zone).
GameAnalytics events carry the event's fields as custom fields (a zero or empty field is left out,
true and false go as text; at most 50 fields, names up to 64 letters, digits or underscores, text
up to 256); its SDK adds what it always adds (browser and system version, platform, device and
manufacturer names, connection type), and the privacy text says so in a build that has it.
The player's "anonymous statistics" switch stops sending at once, including events waiting for
another try. Fetching an SDK's file starts nothing: the facade starts an SDK only when it hands
it an event, and it hands over events only while the switch is on and the browser sends no
privacy signal. A file that arrives after the switch went off is kept and not started (an SDK
that starts reports the visit by itself); the first event after statistics are switched on again
starts it, never the switch itself, and events tracked before the switch went off are not sent
later. A GameAnalytics SDK that is already running is switched through its own flag at once and
not through its queue, which stands still while its first call is unanswered; that first call
leaves the moment the SDK is started. So nothing follows a switch-off: no first call, no
session-start event, no queued event. `flush()` writes the local log to storage and has the sinks
send; `flush({ localLog: false })` has the sinks send and leaves the stored log alone (a stale
copy, see Two copies). `forget()` empties the local log and its stored copy, removes the
statistics services' own entries from the browser's storage and leaves the erase mark; creating
the facade settles a mark it finds, before any sink can start (see Erase progress).

*The privacy text in More* is assembled from what this copy can really do. It opens with "There are
no accounts. Your progress stays on this device and is never sent anywhere."; inside a portal,
whose own code runs on the page, with "The game has no accounts. It keeps your progress in this
browser and sends it nowhere itself." (`MORE.privacyDevicePortal`). No remote sink: the
game sends nothing at all. Inside a portal (`platform.id` is `crazygames`) that would not be true
of the page, so the sentence reads "The game itself sends no statistics from this copy. Whatever
the switch above says, every count the game keeps stays in this browser." A remote sink: which islands were started and finished, how long they
took, taps on the controls and the kind of link that opened the game; with them a random number
that stands for this copy of the game, the version of the game, how long it took to load, any
error it ran into, and whether it is installed and can show reminders here. With PostHog alone:
"No description of your device or browser is added: no model, no system version, no screen size,
no language." With GameAnalytics: that its service also receives the browser and system version,
the kind and make of the device and the kind of connection. Always: never a name, a contact or a
location; one sentence that a request necessarily reaches the service from the player's internet
address, which the game neither sends nor stores; that the switch is above and that a browser
sending Global Privacy Control or Do Not Track is treated as having switched it off; "They are
switched off now, so nothing is sent." when the switch is off; one sentence about the settings
file when `fetchesFile` is true (it does not say where the file is hosted: that can be any static
host). Inside a portal one paragraph follows the statistics sentences and comes before the
settings-file sentence (`MORE.privacyPortal`): the portal runs code of its own on the page; the
game tells it when the game starts loading and has loaded, when an island is being played, and
when tonight's island is lit or a rare lantern's glass is won; it asks the portal for the links to
send to a friend and says what each is for (the kind of share and, for a challenge, the island);
what the portal itself collects or keeps is described in its privacy policy. The paragraph names everything
the game hands to the portal's SDK: a new SDK call needs a new clause.
Where reminders cannot work, no sentence mentions them.

**Remote config and experiments.** Effective tunables = defaults, then the cached remote file,
then the player's experiment variants. The remote file (`VITE_REMOTE_CONFIG_URL`, a static JSON)
is fetched in the background and applies from the NEXT session, so nothing changes under a player
mid-play. Unknown paths, wrong types and values outside the bounds below are dropped, never
clamped; the same check applies to experiment arms. `fetchesFile` says whether this build has a
settings address (the privacy text mentions the fetch when it has). Variant = weighted bucket of a
hash of `playerId + experiment key`, sticky in the save. Disabled experiments give the control and
log nothing.

The remote file tunes; it cannot cross a player-first rule. Bounds: `ftue.enabled` true/false;
`ftue.idleHintMs` 0 to 20000; `juice` full/minimal; `watch.curve` saw/linear; `watch.access`
always/afterDaily; `watch.rareLanternChance` 0.05 to 1; `watch.rareLanternMinSolved` 0 to 30;
`daily.reward` journal/lantern; `share.wording` a/b; `streak.mode` freeze/none;
`streak.maxFreezes` 1 to 10; `streak.freezeEveryNights` 1 to 30; `streak.repairMaxMissedNights`
1 to 365; `wellbeing.breakReminderMinutes` 10 to 240; `wellbeing.surveyIntervalDays` 28 to 35;
`wellbeing.surveyMinDailies` 1 to 30; `reminders.minDailiesBeforePrompt` 3 to 365; `hint.steps`
1 to 20.

**Platform.** Chosen at build time by `VITE_PLATFORM`: `web` (PWA: install prompt, update toast,
service worker), `crazygames` (SDK loading/gameplay/happytime hooks, portal mute, portal invite
link; no service worker), `artifact` (a sandboxed preview: no service worker, no notifications, no
downloads). Every SDK call is feature-detected and wrapped; a missing or changed SDK never breaks
the game. `Platform.shareUrl(kind, watchCode?)` returns a `ShareLink { url, portal }`: `url` is
empty where there is no link to hand out, and `portal` is true only for a link the portal's SDK
returned (`inviteLink`). The public-address fallback and every web or preview link are the game's
own (`portal: false`).
The CrazyGames SDK tag is `async`: the first board never waits for the portal's script. `init()`
waits at most 4 s for the script and 4 s for the SDK's own start; an SDK that arrives later is
still attached and told the current state. What the portal hands over late (an invite code, the
source of the visit) is read by the app again once `init()` has resolved.
If one of the game's own scripts or style sheets cannot be loaded, or one of its scripts stops
while it starts (it throws while its imports are evaluated, or an import fails), an inline script
in `index.html` shows the `BOOT.failed` sentence. If a script of the game cannot be read at all (a
syntax error: the browser is older than the bundle), or the browser knows no modules (a second,
`nomodule` script reports that), it shows the `BOOT.tooOld` sentence instead: "Keeper's Light
needs a newer browser than this one. Your progress is not affected." The note covers the page
and goes by itself as soon as the game has drawn into `#app`; the note about a missing style
sheet stays. A refused outside script, an error in code that is not a file of the game, or a file
blocked after the game has started, shows nothing. A file of the game is a file from the page's own
directory other than the page itself: code without a file of its own (an inline script, `eval`, a
timer given a string, as a browser extension or the page's host adds), which browsers report with
no address or with the page's, is never the game's. A `DOMException` named `SyntaxError` (a
selector the browser refused) is never the too-old case: from a file of the game it is
`BOOT.failed`. The inline script is written in old JavaScript
on purpose: it has to run where the game cannot. If `boot()` in `src/main.ts` throws after the game
has drawn into `#app`, the game's own note takes the place of the page's, with its words (the
too-old sentence stays the too-old sentence, otherwise `BOOT.failed`) and the same style text; the
page's script removes only its own note, so this one stays.

**Reminders.** Off by default. Offered once, after `reminders.minDailiesBeforePrompt` (3) daily
puzzles, on a sheet that explains the value before any browser permission dialog. Once that sheet
has been on screen it never returns, whatever the answer (accepted, "Not now", or closed without a
choice) and however long ago; a player who changes their mind finds reminders in More. One a day at
most, at the time the player picks, worded neutrally ("Tonight's puzzle is ready."), never after
tonight's puzzle is lit, and switchable off in Settings. A website cannot schedule an exact
notification without a server, so the service states honestly what it can do: `best_effort` where
the browser has granted Periodic Background Sync (in practice an installed Chromium PWA: the
browser wakes the service worker around that time, late or sometimes not at all), `calendar`
elsewhere (a daily calendar entry file the player adds themselves), `none` where neither works
(the feature is hidden). A native wrapper later provides `exact`. `notif_open` fires when the game
is opened from a reminder.
Where the browser has blocked notifications for the game (the capability is `best_effort` and the
browser's notification permission is `denied`), the offer is not shown and does not count as made:
the follow-up after **Done for today** goes on as if none were due, and the offer comes after a
later daily puzzle, once notifications are no longer blocked. More keeps the switch, shown off, and
its note says that notifications are blocked for the game in the browser's settings, so no reminder
can be sent until they are allowed there; switched on before that, the switch says the browser did
not allow notifications and records nothing. A reminder that was on before they were blocked stays
chosen, and is on again once they are allowed. Wherever the game speaks of a reminder as on (More's
switch, the thanks for a "No" to the monthly question), it is on only while the browser allows
notifications too. More follows a change of the browser's permissions while it is on screen.
Where the capability is `calendar`, accepting saves a daily entry into the player's own calendar
and the game switches nothing on: `settings.reminders.enabled` is not changed, only the decision
and the chosen time are kept. The entry repeats whether or not tonight's puzzle is lit and is
removed in the calendar app, not in More; the offer and More say so and do not promise "never
after you have lit it" or a switch. The entry links to the public address with
`?source=notification`.

**Sharing.** Daily result: night number, one lantern emoji per lantern on the board, stars, tries,
link. No spoilers.
Every share (the daily result, **Challenge a friend**, **Send your result back**, **Share the
game**) first opens one share sheet that shows the text exactly as it will go out. Its main button
is **Share** where the device has a share of its own (`navigator.share`), with **Copy the text**
beside it; elsewhere **Copy the text** alone. A share that went through or a copy that worked
closes the sheet (a copy says "Copied"). A cancelled share leaves the sheet as it is. A share that
fails for another reason is not offered again in that visit. A refused copy leaves the sheet open
with one sentence saying the text can be selected and copied by hand. Nothing is offered that
cannot work: **Challenge a friend** and **Share the game** appear only where the game has a link
to hand out; the daily result and the reply are always offered and end without a link where there
is none. The link is asked for when the sheet opens, not once at start.
Every link the game hands out says where it came from: `?source=share_daily`, `share_watch` (the
board's code follows in the fragment, `#watch-<code>`), `share_reply`, `share_game`, and
`?source=notification` on the reminder's link. On arrival `LaunchParams.source` is the first of
`?source=`, `?utm_source=`, `?ref=` that is a safe token (lower-cased; letters, digits, `_`, `-`;
at most 24 characters); without one: `share_watch` for a link with a watch code, `installed`,
`crazygames`, else `direct`. Nothing else of the address is recorded. The first visit's source is
kept in the save (`firstSource`) and goes out with every `session_start` as `first_source`, so a
player can be counted by where they first came from; once read, the source is removed from the
address, so a reload is not counted as another visit from a reminder or a campaign.
On CrazyGames the link is the portal's invite link with `source` and `watch` as invite parameters,
or the public address when the portal gives none; never the frame's own address. Which of the two
it is, is the platform's word (`ShareLink.portal`), never guessed from the look of the link: each
of the four shares reports `share_click` with method `portal` for an invite link, whichever button
sent it and also when the copy was refused, and with the real method (`web_share`, `clipboard`,
`manual`) for the public address.

**Licence notices.** More, under About, has a disclosure **Open-source licences**, closed by
default. On first opening the app reads `licenses.txt` beside the game (`BrowserPort.readText`,
own host only) and shows it as preformatted text in a block that scrolls; one quiet line while it
loads; where it cannot be read, one sentence says the notices are in the file `licenses.txt`
beside the game. No link, no new tab.

## 9. Presentation

**Layout.** One phone-width column (max 520 px): a slim header (title, subtitle, streak chip),
counters, the canvas stage, one caption line, the controls row in the thumb zone, a five-tab bar
(Tonight, Night Watch, Journal, Island, More). The board sits low in the stage, close to the thumb.
Single night theme by choice.
On a wide, short screen (landscape, up to 500 px high and at least 560 px wide) the tab bar is a
rail on the left, the stage fills the middle at full height, and header, counters, caption and
controls form a column on the right. On screens up to 600 px high the card of a tapped house is
docked under the map and never lies over it. Every sheet has a fixed head (title and close mark)
that its body scrolls under.

**Toasts.** A toast rests over the caption's place on the play tabs, never over the controls row:
where the row stands higher than usual (a taller tab bar with large text), the toast is lifted to
end 6 px above it, measured as drawn. The board does not move for a toast: fitting it again would
move and resize the board twice for every toast, under the player's eyes and thumb. So on small
upright phones (320 x 568, and 360 x 640 with large text) a toast of two or more lines can lie over
the board's bottom row for the seconds it shows, and a notice that stays, which is taller, lies
there until it is answered (with large text, also on a 390 x 844 phone).

While a sheet is open the toast moves to the top, clear of the sheet's buttons. When the open
sheet's head reaches into that place, the toast rests just under the head instead (6 px below it,
measured as drawn), over the start of the sheet's scrolling body and as wide as the body less 12 px
at each side; if a control in the body would start under it, the body's start is given room so that
the control begins below the toast. While the toast rests there, the body's scroll padding at its
start reaches to the toast's bottom plus 6 px, so a control reached with the keyboard is scrolled in
below the toast; the share text, reached with the keyboard, is scrolled in from its start (a tap or
a click moves nothing). A draw that changes nothing moves nothing the player scrolled: the toast's
place is measured with the room already given, and the share text is fitted again keeping its body
where it was, so the body moves only when the room itself changes (a toast that gave room arrives or
leaves). A sheet with no body, or one too short to hold the toast, keeps it at the top with its
right edge 6 px short of the close mark. A toast never covers the close mark, the sheet's actions or
a control in the body that cannot be scrolled clear; a notice that stays follows the same rules.

While a lit board shows its stars and line in the caption's place, the toast rests at the top of
the stage (8 px under its top edge, measured as drawn), so the result and the controls stay in view;
the board sits low, so on a tall phone the toast lies over open sea. While Night Watch is closed and
its cover fills the stage, the toast rests at the top of the stage in the same way, so the cover's
button stays clear; on a phone on its side it keeps to the column. A phone on its side keeps the
toast in the right-hand column: just under the header, as drawn, where it ends above the counters
and, while a lit board shows its stars and line in the column, 6 px above that result as well;
otherwise over the caption, ending just above the controls row, where that keeps the counters clear
and no result is shown there; otherwise under the header, over the counters (they are read at a
glance; the board is where the thumb works), where it still ends 6 px above any result. Only where
the column cannot hold it so does it reach across the stage at the same top, 8 px inside the
stage's left edge and the screen's right edge, over the top of the board; and only where that too
would reach the result, and the column can hold it above the controls row, does it lie in the
column over the counters after all. It never lies over the controls row.

On the Island tab the toast rests at the top of the map, 6 px under the header as drawn, clear of
the panel with the steps from house to house and of a house card with its buttons and close mark. On
a tall phone (390 x 844, 412 x 915) the top of the map is open sea. On a smaller upright phone
(320 x 568, 360 x 640, 375 x 667) the toast lies over the lighthouse and the highest houses, the
last of the chapter to be lit, which cannot be tapped under it until it leaves (a notice that stays:
until it is answered or closed); at 360 x 740 it reaches the top of the lamp, and at 390 x 844 with
large text a toast of three lines reaches the lighthouse. The panel's steps still reach every lit
house. On a phone on its side it rests in the right-hand column just under the header where it ends
6 px above the panel or the open card, and otherwise at the same top over the map alone, 8 px inside
its edges. The streak popover, which the player opened to read, lies over the toast; it closes on
any press outside it, the toast included, and the toast is whole again at once. Each place is
measured after every draw that shows a toast and on every resize while one is shown
(`src/ui/lib/notice.ts`).

**Focus.** One focus ring, 2 px fog white, shows only while the player uses the keyboard.

- The interface marks its root with the kind of the last input (`data-input` on `.kl`,
  `src/ui/lib/inputKind.ts`). A press (`pointerdown`) makes it `pointer`. A key makes it
  `keyboard`, except a modifier on its own (Shift, Control, Alt, Meta, AltGraph, Caps Lock and the
  other modifier keys) and a key held with Control, Meta or Alt (a browser's shortcut). An event a
  script makes does not count. Before any input the mark is `pointer` where the main pointer is
  coarse (a phone, a tablet), so a sheet that takes the focus on a first visit shows no ring there;
  elsewhere it is absent, and the browser decides.
- After a tap or a click no focus shows a ring, wherever it is and however it got there, a focus the
  game moves included. After a key the focus shows its ring wherever it is, one a tap left without
  it included. The one exception is a sheet that takes the focus itself because none of its buttons
  is the default (the monthly wellbeing question): it shows no ring on itself, and its buttons show
  theirs when Tab reaches them.
- Every focus `src/ui` moves goes through the tracker (`moveFocus`), which passes `focusVisible`:
  true after a key, false after a press, left out before any input.
- The ring is drawn on `:focus`. After it, `.kl:not([data-input='keyboard'])
  :focus:not(:focus-visible)` hides it where the browser says the focus need not be seen, unless a
  key was pressed last: a browser does not show again, on a key, a focus a tap left without its
  ring. `.kl[data-input='pointer'] :focus` comes last and is important, so that no rule outweighs
  it and no minifier merges it into a rule that names `:focus-visible`. A browser that does not
  know `:focus-visible` (Safari before 15.4, Firefox before 85) drops only the middle rule: it
  shows the ring after a key and none after a press.
- The stage is drawn over by its canvas, which would hide an outline, so its outline is none and
  its ring is a layer over the canvas (`.kl-stage::after`: 2 px of fog white inside the stage's
  edge, its corners rounded with the stage's, taking no pointer input), shown and hidden by the
  same three rules. Its corners, and those of a tab's and a switch's ring, are rounded only after a
  key, so a tap never clips the canvas.

**A part that cannot be drawn.** The interface runs each step of its reaction to a state change, and
each region of a draw, on its own (`src/ui/lib/guard.ts`): a step that throws (a browser call that
refuses) is reported once, thrown again from a fresh task so the page's error listener records
`error`, and the other steps and the redraw still happen.

**Palette: four colours on a dark sea.** Night sea `#0b1420` (background), slate `#1b2b42`
(tiles and raised surfaces), fog white `#e1e8ee` (text, outlines, mirrors, mist), lantern light
(amber `#ffbf5e` by default; the worn lamp glass replaces it), and sea-glass teal `#7ec4b8` for
water under bridges. Coral `#ef7d6a` appears only on destructive controls.
Type: Fraunces for the title and journal, Figtree for the interface, both bundled.

**The juice list, and where each item lives.**

| Plan item | Implementation |
|---|---|
| The line lights up gradually | each new segment grows from the previous tile over about 90 ms and brightens |
| Each lantern lights with a rising note | `sfx.lantern(n)`: a bell one pentatonic step higher per lantern; the lantern changes shape and gains a glow |
| A light haptic on every step | `haptics.step()` |
| Gentle shake and a particle burst on completion | camera shake about 120 ms; bursts from every lantern and the head, 80 particles at most |
| 200 ms slowdown at the moment of victory | time scale 0.15 on tweens and particles for 200 ms |
| Warm colour spreading over the board | tiles tint toward the glass colour in rings outward from the last tile |
| Smooth transition to the next level | the old board glides out as the new one glides in; input is live at once |

`juice: 'minimal'` and reduced motion remove shake, particles, slow motion and the wash; steps,
lanterns and refusals still answer.

**Shapes.** Keeper: a filled disc with a dark centre. Lantern: hollow diamond when dark; filled
diamond with rays and a soft glow reaching the eight neighbours when lit. Rare lantern: a
four-point star. Mirror: a thick diagonal bar. Bridge: planks and rails over water, open water on
its two sides. Fog: soft drifting mist over a still-visible tile. Head of the line: a white dot
with a ring; a small chevron shows the forced exit on a mirror or bridge.

**Renderer.** WebGL where the browser has it. Without it the engine draws on a 2D canvas and the
game plays the same; the sea is then plain, with no swell.
A board draws from two sprite sheets: the common one, shared by every board of one tile size and
look and kept for up to four sizes after its last board has gone, and a small one with the rare
lantern's three frames, painted only for a board that has one. The island picture is painted once
per board; each soft shoal and each tile face is painted once into a small canvas and set down per
tile. Canvases become textures without being read back (`src/game/shared/texture.ts`).

**What a screen reader hears.** The caption under the board is `PlayVM.caption`:
`{ text, tone, spoken, said }`. `spoken` marks the captions a screen reader must hear (every
refused move with words, a stuck line, a hint's words). `said` is a serial that rises each time
the app answers with a refusal or a hint, also when the words are the same as last time; the
interface says the same words again when `said` has risen since the state it last drew. It never
falls during a page's life and is not saved.

## 10. Testing

- **Unit (vitest):** rules, run counting, generator determinism and pinned hashes, 500 generated
  boards all proven solvable by the independent solver, grade bands, stored data validity, hints,
  streak tables, calendar edges, share text, challenge codes, experiments, config overrides,
  analytics call sites for every planned event, journal text rules. Where a fix is a single
  statement in a scene, which cannot run without the engine, a source-text check holds it
  (`tests/unit/game/wiring.test.ts`, `tests/unit/game-island/wiring.test.ts`, and the "wired in"
  blocks of `ghost.test.ts`, `hintLife.test.ts` and `atlas.test.ts`, and `sceneTiming.test.ts`,
  in `tests/unit/game`); the page's two inline scripts are run against a stand-in document
  (`tests/unit/services/page.test.ts`).
- **End to end (Playwright):** the first night with real pointer drags and the ghost's wait, the
  daily flow, sharing, Night Watch, persistence across reload, day rollover and the new night within
  a second of 00:00 UTC (tonight's board lit across it holds the new night back until its sheet is
  closed; a puzzle finished after it gets the late sheet, alone), when a board that gives way is
  reported (a skip overtaken by a friend's island included), a resting streak (the offer's words,
  the line under tonight's board, mended by an island or started fresh), challenge link, storage
  blocked, keyboard only play, two copies of the game in one browser (the stale copy's notice, and
  its reminder time field going back to the kept time), a reminder time typed with the keys reported
  once, the focus ring after a tap, a click and a key (the board's read from its pixels), slips of
  the finger, restart under 300 ms, where a toast rests, the 2D canvas without WebGL, what a build
  with statistics keys sends, the PWA offline, the portal build with a stand-in SDK, and the
  artifact build inside a sandboxed, CSP-restricted iframe. Every test plays a night it chose (night
  3 unless it pins another), so the suite gives the same answer on any date; each build sets every
  build variable itself; and nothing a test does leaves the machine (a dead proxy, on every browser
  context and on the browser itself, stands behind the routes that answer outside requests, and
  refuses a worker's WebSocket, which no route sees). How to run it: README, "End-to-end tests".
- **Test hook.** In development, debug mode (`#debug`) or with `?e2e=1`, `window.__kl` exposes:
  `ready` (promise), `state()`, `level()`, `path()`, `cellCenter(cell)` (client coordinates),
  `events()`, `setDayOffset(days)`, `solve()` and `save()`. It is not present in normal play.

## 11. Who owns what

| Folder | Role |
|---|---|
| `src/core` | rules, run, generator, solver, difficulty, hints, level data access. Pure TypeScript, no DOM. |
| `src/meta` | save, calendar, streak, progress, share text, stats, wellbeing, reminder policy. Pure. |
| `src/services` | storage, clock, analytics, remote config, platform, reminders, sound, haptics, PWA. |
| `src/game` | the Phaser canvas: board scene, island scene, effects. Talks to the app through `contract.ts`. |
| `src/ui` | the DOM interface. Renders `AppState`, emits `Intent`s (`src/app/state.ts`). |
| `src/app` | the controller: flows, state, wiring. |
| `src/content` | journal, discovery notes, lamp glass, player-facing strings. |
| `src/data` | generated and hand-checked boards (JSON). |

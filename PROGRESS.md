# Progress

All four milestones are playable. Everything here was checked by tests, scripts and bots. No
playtest by a person is recorded. The first unfinished task is at the end.

Fastest start: `npm install`, `npm run dev`, then http://localhost:5173. Try Breakwater first. Which
mode plays best has not been judged by a person.

## Done

- **Range.** Movement, gunplay, moving targets, the wake demonstrator, menus, keyboard and gamepad.
- **Breakwater.** Skirmish (best of three, optional third squad) and the rescue drill, bot squads,
  three specialists, pings, down and revive, elimination and spectating.
- **Trios.** The salt basin and its districts: launch-rail drop with a marked landing and squad
  split, loot, crates, inventory and hand-over, four salt-front phases and a final squeeze, flight
  logs and launch stations, bots that drop, loot, rotate and call people back, spectating, results
  and play again.
- **Scale.** 3 to 20 squads (9 to 60 players). From 9 squads the match plays on the 800 m Wide Basin.
  Sizes above 6 squads are labelled experimental. Cost is measured in `docs/PERFORMANCE.md`.

Changes after commit `6c34f8e`:

- **Rescue drill.** A rival can now follow the player's wake to the winch, as the covering teammate
  does. For that, one of the three opponents now starts behind a crate west of the intake ramp,
  where it used to start at the north gate, and the bot rules for chasing a wake changed (in every
  mode). The new start, far more than the rules, is what makes the drill harsher. Nothing is
  scripted. A covering teammate leaves the wake alone when badly hurt or pressed by the salt.
- **Trios.** Bot teammates stay with a player who is outside the coming circle while there is time,
  say so when they have to go, and answer a regroup call they can no longer meet "Can't, salt's
  coming".
- **Bots.** Fixed cases where a Trios bot flicked between two goals. A far enemy no longer hides a
  near one from the decision to fight.
- **Breakwater.** Specialists start a skirmish round with the ultimate 75% charged.
- **Full map.** The landing mark, squad names and district names no longer cover each other.
- **Build and tools.** The build writes `dist/THIRD-PARTY-LICENSES.md`. `npm run drill` prints the
  drill figures below, `npm run matches` also prints Breakwater round lengths, and
  `scripts/capture.mjs` retakes the pictures in the README.

## Checked

On commit `6c34f8e` plus the changes above.

### Passed

| Check | How | Result |
| --- | --- | --- |
| Type check | `npm run typecheck` | clean |
| Tests | `npm test` | 377 of 377 |
| Production build | `npm run build` | OK |
| Browser smoke test | `npm run smoke`, headless Chromium, keyboard, mouse and a simulated DualSense, outside requests blocked | passed, 113 checks; the controller walk to the winch took four of its eight tries |
| Seeded matches, no flags | Skirmish seeds 1-30; Trios seeds 1-80 (but 36) and 101-120; 12 squads seeds 1-4; 20 squads seeds 1-12 | passed |
| Pictures | `scripts/capture.mjs`, each one looked at | 4 in `docs/captures/` |

The smoke test takes shortcuts: it fast-forwards the simulation and uses the damage rules to knock
out teammates or the player, so that it reaches the rescue and the results.

### Failed or flagged

- Trios at 6 squads, seed 36: 241 s without a hit, over the 200 s the runner allows
  (`npm run matches -- --mode trios --count 1 --seed 36`).
- Trios at 6 squads, seeds 1 and 71: over in 472 s and 463 s, just short of 8 minutes.
- Breakwater rounds are far shorter than the 90 s target (see "Next").
- Rescue drill: when the scripted player shoots back, a rival rides the wake in only 9 of 200 runs.

### Not tested

- A physical DualSense or Xbox pad. Controller input is simulated: the smoke test replaces
  `navigator.getGamepads`.
- A real GPU, and so the 60 FPS target at 1080p. Browsers other than headless Chromium.
- Sound. No audio files are supplied.
- How it feels to play: movement, aim, difficulty, pacing, readability. These need people.

## Match figures

All bots, normal difficulty.

| Run | Flags | Duration, median (range) | First fight, median | Longest stretch without a hit, median (worst) | Revives, returns, salt-front deaths |
| --- | --- | --- | --- | --- | --- |
| Trios, 6 squads, seeds 1-80 | 1 | 659 s (463-707) | 93 s | 38 s (241) | 848, 60, 8 |
| Trios, 6 squads, seeds 101-120 | 0 | 654 s (510-696) | 89 s | 53 s (179) | 198, 12, 2 |
| Trios, 12 squads, seeds 1-4 | 0 | 691 s (678-692) | 30 s | 55 s (57) | 88, 7, 2 |
| Trios, 20 squads, seeds 1-12 | 0 | 688 s (671-706) | 16 s | 23 s (125) | 452, 29, 5 |

No match had an illegal return. Skirmish, seeds 1-30: all 30 finished, median 82 s (49 to 147) over
two or three rounds, squad wins 17 to 13; 63 wakes, 22 allied follows and no enemy follow.

## Rescue drill figures

`npm run drill` prints these. Seeds 1-200 on normal unless said. The players are scripted: the
walking player takes the course and never shoots; the balance player also shoots what it sees,
about as well as a fair human, and is the one `npm test` holds to bounds; the shooting player walks
the same course and shoots without stopping, with perfect aim. "Before" is commit `6c34f8e`
measured with the same script.

| Out of 200 runs | Before | Now |
| --- | --- | --- |
| Walking player: a rival rides their wake | 0 | 55 |
| Walking player: the covering teammate rides it | 192 | 191 |
| Walking player: alive at 12 s, drill won | 102, 37 | 91, 29 |
| Balance player: alive at 12 s, drill won | 103, 69 | 129, 81 |
| Shooting player: alive at 12 s, drill won | 185, 168 | 164, 159 |
| Shooting player: a rival rides their wake | 0 | 9 |
| Hard, walking player: alive at 12 s, drill won | 134, 39 | 70, 10 |
| Hard, balance player: alive at 12 s, drill won | 126, 75 | 86, 34 |
| Hard, shooting player: alive at 12 s, drill won | 150, 113 | 125, 113 |

On Hard the covering teammate now rides the wake in 124 to 150 of 200 runs (before, 180 to 183).
On seeds 201-600 the walking player's wake is ridden by a rival in 106 of 400 runs and by the
teammate in 371. A player who does nothing is first hit after a median of 12.1 s (before, 76.5 s);
of 40 such runs, 4 are never hit in 90 s (before, 11).

## Known weak points

- Breakwater rounds are short: a median of 30 s over 75 all-bot rounds (17 to 81), against a target
  of 90 s. The salt front starts at 55 s, so few rounds see it.
- The drill is harsher than before for the walking, shooting and standing players, and much harsher
  on Hard. The balance player, who stops for whoever is close, does better than before on Normal.
  The smoke test's pick-up and walk to the winch depend on timing and on the headless frame rate.
- A rival follows the player's wake in about one drill in four (55 of 200, the teammate in 191), and
  in only 9 of 200 when the player keeps firing at range on the way.
- Enemies rarely follow a wake outside the drill: none did in the 30 skirmishes above.
- Trios can go quiet for minutes: squads that have looted and are inside the circle find nothing to
  do until it closes. The first fight can come as late as 187 s.
- Dithering is found only on the seeds that are run, and each change to the bots reshuffles the
  matches, so other seeds may still have it.
- Big sizes: at 20 squads 3.8 squads are out by 100 s on average, and 96 of 720 bots never got a gun
  better than the Dart (18 of 1440 at 6 squads). The same seeds on `6c34f8e` gave 3.4 and 84. Only
  guns scale with the number of squads.

## Next: first unfinished task

**Breakwater rounds end in about 30 s, against a target of 90 s.**

```bash
npm run matches -- --mode skirmish --count 30
```

The last lines read `skirmish over 75 rounds: length median 30s, range 17-81s`. Try slowing the
opening: spawns farther apart or better covered, or bots that hold ground before committing. Done
when the median round is near 90 s, the salt front still forces a finish, `npm test` passes and
`npm run drill` still gives the figures above.

# WAKELINE (working title)

An original first-person squad shooter for desktop browsers. Short team fights on a dry ocean basin:
sprint, slide under a pipe, ride cables, and get your teammate back up. A strong slide-jump leaves a
wake, a ribbon of fast air that your squad can sprint along, and so can an enemy who saw it.

You play with two bot teammates against bots. There is no network play. The three specialists
(Skiff, Spool, Gauge) move the same way and can use any of the six guns. The title is set in one
place, `src/config/game.ts` (`GAME_TITLE`).

| | |
| --- | --- |
| ![Sliding down the intake ramp toward the pipe](docs/captures/range-slide.jpg) | ![A downed teammate behind the winch being revived](docs/captures/rescue.jpg) |
| Range: sliding down the intake ramp toward the pipe. | Rescue drill: Marlo is down behind the winch and Tansy is reviving them. |
| ![A downed teammate beside the player and two enemies by the stairs, one firing](docs/captures/squad-fight.jpg) | ![A wake ribbon along the range's wake lane](docs/captures/wake-lane.jpg) |
| Breakwater: both teammates are down, and two enemies stand by the stairs, one of them firing. | Range: the demonstrator's slide-jump has left a wake to follow. |

The pictures are of the built game in headless Chromium with software rendering, taken by
`scripts/capture.mjs`, which plays the game by script and turns the view through its debug hooks.

## Run it

Needs Node 22.12 or newer and a desktop browser with WebGL2.

```bash
npm install
npm run dev
```

Open http://localhost:5173. For the production build, `npm run build`, then `npm run preview` and
open http://localhost:4173. The game loads nothing from the network.

To start straight in a mode, add it to the address: `http://localhost:5173/?mode=drill&seed=13`.
`mode` is `range`, `skirmish`, `drill` or `trios`; `quality` is `low`, `medium` or `high`.

## Modes

| Mode | What it is |
| --- | --- |
| Range | Timed intake course with moving targets, firing range, all six guns, shield recharge, wake lane, skills yard, instant reset. |
| Breakwater | You and two bots against three, best of three, spawns swap each round. The salt front closes in from 55 s and forces a finish. |
| Rescue drill | A prepared start with a teammate down behind the winch. Revive them and keep them up for 8 s, or clear the other squad. The ending is not scripted. A rival sometimes follows your wake in; rarely if you keep them under fire. |
| Trios | Squads of three, last squad standing: 3, 4, 6, 9, 12, 16 or 20 squads (9 to 60 players). |

Choose the Trios size under Settings > Gameplay (6 squads by default). Fewer than 9 squads play on
the 550 m Basin; 9 or more play on the 800 m Wide Basin. More than 6 squads is labelled
experimental. Breakwater can add a third squad part way through (Settings > Gameplay > Third-party
attack).

## Breakwater

- **Your teammates.** They come to you when you are in a fight. If you stay put for ten seconds with
  nothing happening, they say "Moving up" and go; a call of yours (regroup, hold ground, push and so
  on) holds them to it for as long as it runs. A badly hurt teammate patches up before it goes, or
  says that it cannot.
- **Pace.** Without an edge the bots trade from cover, so the first fighter often takes most of a
  minute to fall. The salt front starts to close at 55 s. In all-bot play on normal the median round
  is 78 s.

## Trios

- **The drop.** Everyone starts on a launch rail above the basin. Mark a landing spot on the map,
  jump off and steer down; landing is always safe. Your squad jumps with you. Interact splits you
  from the squad, and again brings you back.
- **Gear.** You start with a Dart pistol, 28 light rounds and a shield. Guns, ammo, shields and
  supplies lie in the districts; sealed crates also hold attachments and larger backpacks. Look at
  something to compare it with what you carry, then Interact to take it.
- **Inventory.** Two weapon slots and a backpack of 8 stacks (11 with a large pack). The inventory
  screen takes things from within reach, drops them and hands stacks to a squadmate beside you. The
  match keeps running while it is open.
- **The salt front.** Four announced closing circles and a final squeeze. The map shows the current
  and next circle and the time left. Nothing runs past 12 minutes; bot matches mostly run 8 to 12.
  Your squad stays with you while there is time to reach the next circle, and says when it has to go.
- **Getting back in.** A downed squadmate can be revived. An eliminated one drops a flight log that
  lasts 60 s: pick it up, take it to a launch station and hold Interact for 5 s to bring them back,
  once per match each. Squads nearby are warned.
- **After your squad is out** you can spectate or skip straight to the results.

| While dropping | Keyboard and mouse | DualSense / Xbox |
| --- | --- | --- |
| Mark a landing | M, then click (or arrows and Enter) | D-pad down, then stick or D-pad and Cross / A |
| Leave the rail | Space | Cross / A |
| Steer (look down and push forward to dive faster) | WASD, mouse | Left stick, right stick |
| Split from, or rejoin, the squad | E | Square / X |

## Controls

Defaults, from `src/config/settings.ts`.

| Action | Keyboard and mouse | DualSense / Xbox |
| --- | --- | --- |
| Move, look | WASD, mouse | Left stick, right stick |
| Sprint | Left Shift (hold) | L3 / LS (toggle) |
| Jump, vault, mantle, leave a cable | Space | Cross / A |
| Crouch, slide | C (hold) | Circle / B (hold) |
| Fire | Left mouse | R2 / RT |
| Aim; raise your guard while downed | Right mouse | L2 / LT |
| Interact, revive (hold) | E | Square / X |
| Reload | R | Square / X with nothing in reach |
| Swap weapon | 1, 2 or wheel | Triangle / Y (tap) |
| Holster | H (hold) | Triangle / Y (hold) |
| Melee | V | R3 / RS |
| Tactical, ultimate | Q, Z | L1 / LB, D-pad left |
| Ping | Middle mouse or F | R1 / RB |
| Heal | 4 | D-pad up |
| Throwable | G | D-pad right |
| Map | M | D-pad down |
| Inventory | Tab | Touchpad or Create / View |
| Inspect weapon | I | not bound |
| Pause | Escape or P | Options / Menu |
| Restart the range or the drill | Backspace | Hold Create / View |
| Spectate: next, previous | Left mouse, right mouse | R1 / RB, L1 / LB |

- **Ping:** tap to mark, double tap for danger, hold for the call wheel (regroup, hold ground, push,
  ammo, defend, revive).
- **Heal and throwable:** tap for the quick choice, hold for a wheel. A tapped throwable is readied:
  Fire throws it, Aim cancels. Aimed abilities preview the same way.
- **Menus:** arrows, Enter, Escape, Q and E for tabs; controller D-pad or left stick, Cross / A,
  Circle / B, L1 and R1 for tabs.

Settings > Bindings remaps keys and buttons (restart and spectate are fixed), warns about
conflicts and keeps a profile per device. Its bumper preset puts Jump on L1 / LB and Crouch on
R1 / RB (Tactical moves to Cross / A, Ping to Circle / B). Settings also has dead zones, response
curves, sensitivity, inversion, aim slowdown (on by default for controllers; it never moves your
aim), field of view, quality and accessibility.

## Watching the bots

Turn on Settings > Gameplay > Developer overlay, or press ` or F3 in a match. The panel gives a
bot's squad, role, goal, the goal before that, the reason for the current one and who it sees, and
draws its path. It starts on a teammate. `[` and `]` look through other bots; on a controller use
Pause > Watch bots, then L1 and R1 (LB and RB). Keep it off for normal play. Settings > Video >
Performance readout shows frame rate and draw calls.

## The same seed with and without wakes

1. Settings > Gameplay: type a number in Match seed, or press Roll a fixed seed.
2. Play, for example the Rescue drill.
3. Turn Wakes off in the same panel and play the same mode again.

The same seed starts the same match: spawns, kits, loot and the bots' dice. The two runs part once
play differs. For Breakwater and the drill, the results screen lists wakes made, allied follows,
enemy follows and missed wake jumps. The range's wake lane shows time and exit speed with a wake and
alone.

## Commands

```bash
npm install                 # dependencies
npm run dev                 # development server
npm run typecheck           # TypeScript, no output files
npm test                    # unit and simulation tests (npm run test:watch to keep them running)
npm run build               # type check and production build into dist/
npm run preview             # serve dist/ on port 4173
npm run check               # type check, tests and build
```

**Browser smoke test.** Builds, serves the build locally, blocks every request that is not to
localhost and drives the game in headless Chromium by keyboard, mouse and a simulated DualSense.
Screenshots go to `artifacts/smoke/`. If Playwright has no browser yet, run
`npx playwright install chromium` once.

```bash
npm run smoke
npm run smoke -- --only=breakwater     # or range, course, trios, wide
npm run smoke -- --no-build            # reuse dist/
```

**Seeded all-bot matches.** Flags matches that do not finish, stuck or dithering bots, illegal
returns and, in Trios, a long spell without a hit. Exit code 1 if anything is flagged. For Breakwater
it also prints round lengths, how many rounds reach the salt front or are drawn, and when the first
fighter goes down.

```bash
npm run matches -- --mode skirmish --count 30
npm run matches -- --mode trios --count 20 --seed 101
npm run matches -- --mode trios --squads 20 --count 1 --seed 1
```

Options: `--mode skirmish|trios|drill`, `--count`, `--seed` (first seed), `--difficulty
easy|normal|hard`, `--squads` (Trios, default 6), `--third 1` (third squad in Breakwater),
`--events 1` (list downs, eliminations and returns).

**Rescue drill figures.** Scripted players on fixed seeds: one that only takes the course, one that
also shoots what it sees, one with instant, perfect aim and one that does nothing. The figures in
`PROGRESS.md` come from this.

```bash
npm run drill
npm run drill -- --count 400 --seed 201 --players walking
```

**Profiling.** The same crowded fight at 6, 18, 36 and 60 contestants; results in
`docs/PERFORMANCE.md`.

```bash
npm run profile                              # bot and simulation cost, no browser
npm run profile -- --match 90 --render       # also 90 s of a normal match, and frames in Chromium
```

Options: `--sizes 6,18,36,60`, `--seconds 20`, `--seed 1`, `--quality medium`, `--no-build`.

**Pictures.** `node scripts/capture.mjs` retakes the ones above (`--only=range,rescue,fight,wake`,
`--no-build`). Look at them afterwards: a change to a map or to the bots can change what they show.

## Where to tune

| File | Contents |
| --- | --- |
| `src/config/tuning.ts` | Movement, wake, vitals, healing, melee, grenades, squad, ping, salt front and Trios numbers (drop, start kit, launch stations, zone schedule) |
| `src/config/weapons.ts` | The six guns |
| `src/config/specialists.ts`, `src/config/abilities.ts` | Skiff, Spool and Gauge |
| `src/config/settings.ts` | Default settings and bindings |
| `src/config/teams.ts` | Squad colors and patterns |
| `src/ai/profile.ts` | Bot difficulty (reaction, tracking, bursts, coordination; never health or damage) |
| `src/sim/modes/` | Mode rules (Breakwater's timings and ultimate charge are at the top of `skirmish.ts`; guns per squad in Trios are in `trios-loot.ts`) |
| `src/sim/items/loot.ts`, `src/sim/items/inventory.ts` | What Trios crates and district spots hold; stack and backpack sizes |
| `src/maps/` | Map geometry, spawns, loot spots and launch stations (`basin/`, `great-basin/`, `range/`) |

## Audio

The game is silent: no audio files are supplied. To add cleared local files, put them in
`public/audio/` and list them in `public/audio/manifest.json` as `{ "cue.id": "file.ogg" }`. Cue ids
are listed in `src/audio/audio.ts`. Sounds that matter also show as direction marks on screen.

## Assets and credits

Geometry, textures, icons and interface art are generated by the code in this repository. No fonts
or audio files are bundled. See `ASSETS.md` for the register and library licenses. No license has
been chosen for this repository's own code.

## Limitations

- Controller support is checked only with a simulated gamepad, not a physical DualSense or Xbox pad.
- The game has only been drawn by a software WebGL2 renderer. Frame rate on a real GPU is unmeasured
  and the 60 FPS target at 1080p is unverified.
- No playtest by a person is recorded. Pacing and balance come from bots and scripted runs.
- Trios sizes above 6 squads are experimental.
- No audio, no rumble, no network play.
- Known weak points are listed in `PROGRESS.md`.

# WAKELINE (working title)

An original first-person squad shooter for desktop browsers. Short, restartable team fights on a dry
ocean basin: sprint, slide under pipe, ride cables, leave a wake your squad can follow, and get your
teammate back up. The longest mode drops six squads of three onto the salt basin.

The title lives in one place: `src/config/game.ts` (`GAME_TITLE`).

## Run it

Needs Node 22.12 or newer and a desktop browser with WebGL2.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5173. For the production build:

```bash
npm run build
```

```bash
npm run preview
```

Then open http://localhost:4173. The game loads nothing from the network.

## Modes

| Mode | What it is |
| --- | --- |
| Range | Intake course with moving targets, weapon swapping, shield recharge and instant reset. |
| Breakwater | You and two bot squadmates against three, best of three, with a salt front that forces a finish. |
| Rescue drill | A prepared start with a teammate down behind the winch. Get them up and keep them up, or clear the other squad. |
| Trios | Six squads of three on a 550 m basin: drop from a launch rail, loot, stay ahead of the salt front, last squad standing. About nine minutes. |

## Trios

- **The drop.** Everyone starts on a launch rail above the basin. Open the map to mark a landing
  spot, press Jump to let go and steer down; landing is always safe. Your squad jumps with you and
  lands around you. Interact splits you from the squad, and again brings you back.
- **Gear.** You start with a Dart pistol, 28 light rounds and a shield. Guns, ammo, shields,
  attachments, supplies and larger backpacks lie in the six districts and in sealed crates. Look at
  something to see how it compares with what you carry, then Interact to take it.
- **Inventory.** Two weapon slots and a backpack of 8 stacks (11 with a large pack). The inventory
  screen takes things from within reach, drops them, and hands backpack stacks to a squadmate
  beside you. The match keeps running while it is open.
- **The salt front.** Four announced closing circles and a final squeeze; the map shows the current
  and next circle and how long is left. Nothing runs past 12 minutes.
- **Getting back in.** A downed squadmate can be revived. A squadmate who is eliminated drops a
  flight log: pick it up, take it to any launch station and hold Interact for five seconds to bring
  them back, once per match each. The station is heard and marked for squads nearby.
- **After your squad is out** you can spectate the others or skip straight to the results.

| While dropping | Keyboard and mouse | Controller (default) |
| --- | --- | --- |
| Mark a landing | M, then click (or arrows and Enter) | D-pad down, then stick or D-pad and Cross / A |
| Leave the rail | Space | Cross / A |
| Steer (look down and push forward to dive faster) | WASD, mouse | Left stick, right stick |
| Split from, or rejoin, the squad | E | Square / X |

## Controls

| Action | Keyboard and mouse | Controller (default) |
| --- | --- | --- |
| Move, look | WASD, mouse | Left stick, right stick |
| Sprint | Left Shift | L3 (toggle) |
| Jump, vault, mantle | Space | Cross / A |
| Crouch, slide | C | Circle / B |
| Fire, aim | Left and right mouse | R2, L2 |
| Interact, revive (hold) | E | Square / X |
| Reload | R | Square / X |
| Weapons | 1, 2, wheel | Triangle / Y (hold to holster) |
| Melee | V | R3 |
| Tactical, ultimate | Q, Z | L1, D-pad left |
| Ping | Middle mouse or F | R1 |
| Heal, throwable | 4, G | D-pad up, D-pad right |
| Map, inventory | M, Tab | D-pad down, touchpad / View |
| Pause | Escape or P | Options |
| Inspect | I | - |

In Trios, Interact also takes loot, opens crates, picks up flight logs and calls from a launch
station. Backspace restarts the range or the drill. Every binding can be changed under Settings, with a
"jump and slide on the bumpers" controller preset, per-device profiles, deadzones, response curves,
sensitivity, aim slowdown, field of view, quality and accessibility options.

## Tests

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run smoke
```

`smoke` builds, serves the build locally, blocks every non-localhost request and drives it in a
headless Chromium (keyboard and a simulated DualSense). On a machine without Playwright's browser,
run `npx playwright install chromium` once. Screenshots land in `artifacts/smoke/`.

Seeded all-bot matches (flags matches that do not finish, stuck bots and crashes):

```bash
npm run matches -- --mode skirmish --count 10 --seed 1
```

```bash
npm run matches -- --mode trios --count 10 --seed 1
```

A Trios match also reports first pickup, first fight, the longest stretch without contact, squads
left at each salt-front phase, third parties, revives, returns, zone deaths and duration. It flags a
match that reaches the 12 minute cap, a bot that makes no progress for 20 seconds and any return
that breaks the rules. `npm run smoke -- --only=trios` runs just the Trios browser checks.

## Where to tune

| File | Contents |
| --- | --- |
| `src/config/tuning.ts` | Movement, wake, vitals, healing, melee, grenades, squad, ping, salt-front and Trios numbers (drop, kit, loot, zone schedule) |
| `src/config/weapons.ts` | The six weapons |
| `src/config/abilities.ts`, `src/config/specialists.ts` | Skiff, Spool and Gauge |
| `src/config/settings.ts` | Default settings and bindings |
| `src/ai/profile.ts` | Bot difficulty (reaction, tracking, bursts, coordination; never health or damage) |
| `src/sim/modes/` | Mode rules |
| `src/maps/` | Map geometry, loot and crate spots, launch stations (`basin/` is the Trios map) |

## Audio

The game is silent: no audio files are supplied. Drop cleared local files into `public/audio/` and
list them in `public/audio/manifest.json` as `{ "cue.id": "file.ogg" }`. Cue ids are listed in
`src/audio/audio.ts`. Sounds that matter for play also show as directional indicators on screen.

## Assets and credits

All geometry, textures, icons and interface art are generated by the code in this repository; see
`ASSETS.md`.

## Limitations

- Controller support is verified only with a simulated gamepad, not a physical DualSense or Xbox pad.
- Rendering has only run on a software WebGL2 renderer, so frame rate on a real GPU is unmeasured.
- Trios length and pacing have only been measured with bots. See `PROGRESS.md` for the known weak
  points.
- No rumble, no networked play.

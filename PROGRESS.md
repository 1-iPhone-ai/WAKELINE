# Progress

## Done and playable

- **Milestone 1, Range.** Movement, gunplay, targets, wake demonstrator, full UI, keyboard and
  gamepad input.
- **Milestone 2, Breakwater.** Skirmish (best of three) and rescue drill with bot squads, the three
  specialists, pings, down and revive, elimination and spectating.
- **Milestone 3, Trios.** Six squads of three on the salt basin and its six districts: the
  launch-rail drop with a marked landing, steering and squad split; ground loot, sealed crates,
  comparisons, inventory and hand-over; a salt front with four announced phases and a final squeeze;
  flight logs and launch stations; bots that drop, loot, rotate, recover logs and call people back;
  spectating, skip to results, placement, statistics and play again.

## Checked

- `npm run typecheck`, `npm test` and `npm run build`.
- `npm run smoke`: Range, Breakwater and Trios in headless Chromium, by keyboard and mouse and by a
  simulated DualSense, with external requests blocked. The Trios run marks a landing, drops, loots,
  uses the inventory, is eliminated, skips to the results and plays again twice. Some of it is
  scripted: it fast-forwards the simulation and knocks the player's squad out to reach the results.
- All-bot Trios matches: seeds 1-30 and 101-130 on normal, 201-210 on hard, 301-310 on easy.

| Measure | 80 matches |
| --- | --- |
| Finished with a winner inside 8 to 11 minutes | 80 (496 to 650 s; median of each set 518 to 543 s) |
| Flagged: 12 minute cap, stuck bot or illegal return | 0 |
| First pickup, first fight (medians) | 14 s, 73 to 78 s |
| Longest stretch without contact (median of each set, worst) | 187 to 309 s, 392 s |
| Landed bots that never found a real gun | 3 of 1440 |
| Downs of a bot carrying only the Dart | 4 of 1711 |
| Revives, returns, third parties | 489, 3, 41 |
| Deaths to the salt front, contested drops | 0, 0 |

- Skirmish and rescue drill: 60 seeded matches each, none flagged, with a win split within noise of
  the one before Trios.

Not checked: a physical DualSense or Xbox pad, frame rate on a real GPU, sound (none is supplied),
and how any of it feels to a person playing. No person has played a full Trios match: length and
pacing come from bots alone.

## Known weak points

- Long quiet spells. After the first fights the surviving squads often wait for the salt front, so
  the longest stretch without contact is usually three minutes and sometimes over six. Bot squads
  only go hunting late (`HUNT` and `ROAM` in `src/ai/squad.ts`).
- Bot squads each pick their own district, so they never contest a drop with each other.
- Returns are rare between bots because a squad mostly goes down together.
- The salt front has not eliminated anyone in a bot match. It pushes squads together, but its final
  squeeze is only exercised by unit tests.
- The rescue drill's keyboard check in `npm run smoke` depends on the headless frame rate. On a slow
  software renderer it also failed with the Milestone 2 code, so the walker now corrects its shorter
  leg later and gets five tries. It can still fail when bots shoot the walker every time.
- The simulation imports the bots' navigation (`src/ai/nav`) to put salt circles on reachable ground.
- The amount of loot does not scale with the number of squads.

## Next

**Milestone 4, scale profiling.** `npm run profile` (`scripts/profile.ts`) measures the same crowded
fight at 6, 18, 36 and 60 contestants; its results still have to be recorded and acted on.

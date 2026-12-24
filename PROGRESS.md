# Progress

## Done and playable

- **Milestone 1, Range.** Movement, gunplay, targets, wake demonstrator, full UI, keyboard and
  gamepad input.
- **Milestone 2, Breakwater.** Skirmish (best of three) and rescue drill with bot squads, the three
  specialists, pings, down and revive, elimination and spectating.

Checked by `npm test`, `npm run smoke` and seeded skirmish and drill matches.

Not checked: a physical controller, a real GPU, and how it feels to a person playing.

## Next

**Milestone 3, Trios** is the first unfinished task.

Reproduce: `availableModes()` in `src/app/modes.ts` has no `trios` entry, so the title does not offer
it and `npm run matches -- --mode trios` cannot run.

It needs: the basin map with six districts and doors; launch-rail dive and landing marker; loot,
containers, inventory and shield swapping; closing phases; flight logs and launch stations; bot
looting, returns and drop; spectate and results.

**Milestone 4, scale profiling** (`npm run profile` expects `scripts/profile.ts`, not yet written).

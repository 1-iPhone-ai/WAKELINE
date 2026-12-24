/**
 * The drop. A bot leading its squad picks a district, marks open ground by a crate or loot spot
 * there and lets go of the rail where it passes closest; its followers come with it. Bot squads
 * spread over the districts they can glide to, one each while there are enough to go round.
 */
import { TRIOS } from '../../config/tuning';
import { clamp, hdistance, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import type { Rng } from '../../core/rng';
import type { Command } from '../../sim/commands';
import { railDir, railLength } from '../../sim/dive';
import type { Sim } from '../../sim/sim';
import type { Actor, LaunchRail } from '../../sim/types';
import type { Area } from '../../world/map';

/** Let go this far short of the closest point: the glide carries forward anyway. */
const LEAD = 12;

/** Distance along the rail of the point closest to `p`. */
const along = (rail: LaunchRail, p: Vec3): number => {
  const d = railDir(rail);
  return (p.x - rail.a.x) * d.x + (p.z - rail.a.z) * d.z;
};

/** Height of the highest thing at (x, z). */
const top = (sim: Sim, x: number, z: number): number | null => sim.world.groundAt(x, 45, z, 60)?.y ?? null;

export class DropPlanner {
  private readonly claims = new Map<string, number>();
  private readonly plans = new Map<number, { target: Vec3; off: number }>();

  reset(): void {
    this.claims.clear();
    this.plans.clear();
  }

  /** A rider's turn: only the leader of a squad without a player decides anything. */
  ride(sim: Sim, me: Actor, allies: readonly Actor[], cmd: Command, rng: Rng): void {
    const rail = sim.rail;
    if (!rail || me.dive?.phase !== 'rail' || allies.some((a) => a.human || a.id < me.id)) return;
    let plan = this.plans.get(me.squad);
    if (!plan) {
      const target = this.choose(sim, me, rail, rng);
      // A short beat differs from squad to squad, so nobody jumps on the same frame.
      this.plans.set(me.squad, (plan = { target, off: rng.range(0.6, 2.5) }));
      cmd.actions.push({ type: 'markLanding', x: target.x, z: target.z });
      return;
    }
    const at = clamp(along(rail, plan.target) - LEAD, 0, railLength(rail));
    if (sim.time > plan.off && along(rail, me.pos) >= at) cmd.actions.push({ type: 'jumpOff' });
  }

  private choose(sim: Sim, me: Actor, rail: LaunchRail, rng: Rng): Vec3 {
    const areas = sim.map.areas;
    const dir = railDir(rail);
    const from = along(rail, me.pos);
    // How far a level glide carries from here.
    const reach = TRIOS.dive.speed * (me.pos.y / TRIOS.dive.fall);
    let best: Area | null = null;
    let bestScore = -Infinity;
    for (const area of areas) {
      const s = clamp(along(rail, area.center), from, railLength(rail));
      const d = hdistance(vec(rail.a.x + dir.x * s, 0, rail.a.z + dir.z * s), area.center);
      // A district another squad is going to is a last resort. Coming down a little short of one is
      // only a walk; far short of it is not worth choosing.
      const score = rng.next() * 0.9 - (this.claims.get(area.name) ?? 0) * 2 - d / reach / 2 - Math.max(0, d - reach) / 40;
      if (score > bestScore) {
        best = area;
        bestScore = score;
      }
    }
    if (!best) return vec();
    this.claims.set(best.name, (this.claims.get(best.name) ?? 0) + 1);
    // Open ground beside a supply spot, so the squad does not land on a roof above it. A squad
    // sharing a district takes the far end of it from whoever is there already.
    const name = best.name;
    const spots = [...rng.shuffle(sim.map.crateSpots.filter((s) => s.district === name)), ...rng.shuffle(sim.map.lootSpots.filter((s) => s.district === name))];
    const apart = (p: Vec3): number => Math.min(1000, ...[...this.plans.values()].map((o) => hdistance(o.target, p)));
    if (this.claims.get(name)! > 1) spots.sort((a, b) => apart(b.pos) - apart(a.pos));
    for (const s of spots) {
      const y = top(sim, s.pos.x, s.pos.z);
      if (y !== null && Math.abs(y - s.pos.y) < 0.6) return s.pos;
    }
    return best.center;
  }
}

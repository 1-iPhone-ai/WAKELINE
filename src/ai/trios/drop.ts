/**
 * The drop. A bot leading its squad picks a district, marks open ground by a crate or loot spot
 * there and lets go of the rail where it passes closest; its followers come with it. A squad knows
 * only what any rider knows: its place in the queue, where the rail runs and who can be seen
 * gliding. Squads tend to leave in the order they hang (the first the first district along the
 * line), with leanings of their own, and take one last look in case others got there first.
 */
import { TRIOS } from '../../config/tuning';
import { clamp, hdistance, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import type { Rng } from '../../core/rng';
import { eyePos } from '../../sim/actor';
import { sightClear } from '../../sim/combat/vision';
import type { Command } from '../../sim/commands';
import { railDir, railLength } from '../../sim/dive';
import type { Sim } from '../../sim/sim';
import type { Actor, LaunchRail } from '../../sim/types';
import type { Area } from '../../world/map';

/** Let go this far short of the closest point: the glide carries forward anyway. */
const LEAD = 12;
/** How far off a glider can still be picked out against the sky. */
const SPOTTING = 300;
/** A squad's own leaning toward one district over another. */
const LEANING = 0.9;

/** Distance along the rail of the point closest to `p`. */
const along = (rail: LaunchRail, p: Vec3): number => {
  const d = railDir(rail);
  return (p.x - rail.a.x) * d.x + (p.z - rail.a.z) * d.z;
};

/** Height of the highest thing at (x, z). */
const top = (sim: Sim, x: number, z: number): number | null => sim.world.groundAt(x, 45, z, 60)?.y ?? null;

/** Where the other squads' gliders that `me` can see look to be coming down. */
function seenLandings(sim: Sim, me: Actor): Vec3[] {
  const eye = eyePos(me);
  const out: Vec3[] = [];
  for (const o of sim.actors) {
    if (o.squad === me.squad || !o.dive || o.dive.phase === 'rail' || hdistance(o.pos, me.pos) > SPOTTING) continue;
    if (!sightClear(sim, eye, vec(o.pos.x, o.pos.y + 1, o.pos.z))) continue;
    const left = Math.max(0, o.pos.y) / TRIOS.dive.fall;
    out.push(vec(o.pos.x + o.vel.x * left, 0, o.pos.z + o.vel.z * left));
  }
  return out;
}

/** How many squads hang ahead of `me` on the rail. */
function queuePlace(sim: Sim, rail: LaunchRail, me: Actor): number {
  const mine = along(rail, me.pos);
  return new Set(sim.actors.filter((o) => o.squad !== me.squad && o.dive?.phase === 'rail' && along(rail, o.pos) > mine).map((o) => o.squad)).size;
}

const bound = (area: Area, landings: readonly Vec3[]): number => landings.filter((p) => hdistance(p, area.center) < area.radius).length;

export class DropPlanner {
  private readonly plans = new Map<number, { area: Area | null; place: number; target: Vec3; off: number; looked: boolean }>();

  reset(): void {
    this.plans.clear();
  }

  /** A rider's turn: only the leader of a squad without a player decides anything. */
  ride(sim: Sim, me: Actor, allies: readonly Actor[], cmd: Command, rng: Rng): void {
    const rail = sim.rail;
    if (!rail || me.dive?.phase !== 'rail' || allies.some((a) => a.human || a.id < me.id)) return;
    let plan = this.plans.get(me.squad);
    if (!plan) {
      const place = queuePlace(sim, rail, me);
      const { area, target } = this.choose(sim, me, rail, rng, place, seenLandings(sim, me));
      // A short beat differs from squad to squad, so nobody jumps on the same frame.
      this.plans.set(me.squad, (plan = { area, place, target, off: rng.range(0.6, 2.5), looked: false }));
      cmd.actions.push({ type: 'markLanding', x: target.x, z: target.z });
      return;
    }
    const at = clamp(along(rail, plan.target) - LEAD, 0, railLength(rail));
    if (sim.time <= plan.off || along(rail, me.pos) < at) return;
    if (!plan.looked && plan.area) {
      plan.looked = true;
      const landings = seenLandings(sim, me);
      if (bound(plan.area, landings)) {
        const other = this.choose(sim, me, rail, rng, plan.place, landings);
        if (other.area && bound(other.area, landings) < bound(plan.area, landings)) {
          plan.area = other.area;
          plan.target = other.target;
          cmd.actions.push({ type: 'markLanding', x: plan.target.x, z: plan.target.z });
          return;
        }
      }
    }
    cmd.actions.push({ type: 'jumpOff' });
  }

  private choose(sim: Sim, me: Actor, rail: LaunchRail, rng: Rng, place: number, landings: readonly Vec3[]): { area: Area | null; target: Vec3 } {
    const dir = railDir(rail);
    const from = along(rail, me.pos);
    // How far a level glide carries from here.
    const reach = TRIOS.dive.speed * (me.pos.y / TRIOS.dive.fall);
    const inOrder = [...sim.map.areas].sort((a, b) => along(rail, a.center) - along(rail, b.center));
    let best: Area | null = null;
    let bestScore = -Infinity;
    for (const [turn, area] of inOrder.entries()) {
      const s = clamp(along(rail, area.center), from, railLength(rail));
      const d = hdistance(vec(rail.a.x + dir.x * s, 0, rail.a.z + dir.z * s), area.center);
      // Somewhere others are visibly heading is a last resort. Coming down a little short of a
      // district is only a walk; far short of it is not worth choosing.
      const score = rng.next() * LEANING - Math.min(1, bound(area, landings)) * 2
        - Math.min(2, Math.abs(turn - (place % inOrder.length))) - d / reach / 2 - Math.max(0, d - reach) / 40;
      if (score > bestScore) {
        best = area;
        bestScore = score;
      }
    }
    if (!best) return { area: null, target: vec() };
    // Open ground beside a supply spot, so the squad does not land on a roof above it; where others
    // are seen coming down, the far end from them.
    const name = best.name;
    const spots = [...rng.shuffle(sim.map.crateSpots.filter((s) => s.district === name)), ...rng.shuffle(sim.map.lootSpots.filter((s) => s.district === name))];
    const apart = (p: Vec3): number => Math.min(1000, ...landings.map((l) => hdistance(l, p)));
    if (bound(best, landings)) spots.sort((a, b) => apart(b.pos) - apart(a.pos));
    for (const s of spots) {
      const y = top(sim, s.pos.x, s.pos.z);
      if (y !== null && Math.abs(y - s.pos.y) < 0.6) return { area: best, target: s.pos };
    }
    return { area: best, target: best.center };
  }
}

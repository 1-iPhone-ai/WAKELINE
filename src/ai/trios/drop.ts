/**
 * The drop. A bot leading its squad picks a district, marks open ground by a crate or loot spot
 * there and lets go of the rail where it passes closest; its followers come with it. A squad knows
 * only what any rider knows: how many squads there are, its place among them on the rail, where
 * the rail runs and who can be seen gliding. Squads tend to share out the districts in reach in
 * the order they hang (the first for the first one along the line, and so on round again), with
 * leanings of their own, and neighbours in the queue make for different spots. Where there are more
 * squads than districts, the early ones take the near side of a district and the late ones go long.
 * Each takes one last look in case more got there first than there is room for. Now and then a
 * squad minds none of this and goes where it likes, so some drops are fought over.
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
/** A glider this far down has turned toward where it means to go. */
const SETTLED = 15;
/** A squad's own leaning toward one district over another, against one place out of turn. */
const LEANING = 0.9;
/** A district this far beyond where a glide comes down is still in reach: the rest is walked. */
const WALK_IN = 80;
/** How often a squad picks its district without regard to the queue or to who else is going. */
const BOLD = 0.02;

/** Distance along the rail of the point closest to `p`. */
const along = (rail: LaunchRail, p: Vec3): number => {
  const d = railDir(rail);
  return (p.x - rail.a.x) * d.x + (p.z - rail.a.z) * d.z;
};

/** Height of the highest thing at (x, z). */
const top = (sim: Sim, x: number, z: number): number | null => sim.world.groundAt(x, 45, z, 60)?.y ?? null;

/** Where another squad's glider looks to be coming down. */
interface Landing extends Vec3 {
  squad: number;
}

/**
 * Where a glider looks to be coming down: the first district along its heading that it can still
 * reach, else as far as it would carry. (It slows as it gets there, so speed alone overshoots.)
 */
function heading(sim: Sim, o: Actor): Vec3 {
  const left = Math.max(0, o.pos.y) / TRIOS.dive.fall;
  const speed = Math.hypot(o.vel.x, o.vel.z);
  let at = vec(o.pos.x + o.vel.x * left, 0, o.pos.z + o.vel.z * left);
  if (speed < 5) return at;
  let near = Infinity;
  for (const area of sim.map.areas) {
    const dx = area.center.x - o.pos.x;
    const dz = area.center.z - o.pos.z;
    const ahead = (dx * o.vel.x + dz * o.vel.z) / speed;
    const off = Math.abs(dx * o.vel.z - dz * o.vel.x) / speed;
    if (off < area.radius * 0.6 && ahead > -area.radius && ahead < speed * left + area.radius && ahead < near) {
      near = ahead;
      at = area.center;
    }
  }
  return at;
}

/** Where the other squads' gliders that `me` can see look to be coming down. */
function seenLandings(sim: Sim, me: Actor): Landing[] {
  const eye = eyePos(me);
  const out: Landing[] = [];
  for (const o of sim.actors) {
    // One that has only just let go is still flying the rail's way, and says nothing yet.
    if (o.squad === me.squad || !o.dive || o.dive.phase === 'rail' || o.pos.y > TRIOS.rail.height - SETTLED) continue;
    if (hdistance(o.pos, me.pos) > SPOTTING) continue;
    if (!sightClear(sim, eye, vec(o.pos.x, o.pos.y + 1, o.pos.z))) continue;
    const at = heading(sim, o);
    out.push({ x: at.x, y: 0, z: at.z, squad: o.squad });
  }
  return out;
}

/** How many squads hang ahead of `me` on the rail. */
function queuePlace(sim: Sim, rail: LaunchRail, me: Actor): number {
  const mine = along(rail, me.pos);
  return new Set(sim.actors.filter((o) => o.squad !== me.squad && o.dive?.phase === 'rail' && along(rail, o.pos) > mine).map((o) => o.squad)).size;
}

/** How many squads can be seen heading for a district. */
const bound = (area: Area, landings: readonly Landing[]): number =>
  new Set(landings.filter((p) => hdistance(p, area.center) < area.radius).map((p) => p.squad)).size;

/** The districts a glide from the rail can make, in the order it passes them. */
function inReach(sim: Sim, rail: LaunchRail, reach: number): Area[] {
  const dir = railDir(rail);
  const off = (p: Vec3): number => Math.abs((p.x - rail.a.x) * dir.z - (p.z - rail.a.z) * dir.x);
  const near = sim.map.areas.filter((a) => off(a.center) <= reach + WALK_IN);
  return (near.length ? near : [...sim.map.areas]).sort((a, b) => along(rail, a.center) - along(rail, b.center));
}

interface Choice {
  area: Area | null;
  target: Vec3;
  /** Squads the queue puts ahead of this one in that district. */
  ahead: number;
}

export class DropPlanner {
  private readonly plans = new Map<number, Choice & { place: number; off: number; looked: boolean }>();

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
      const bold = rng.chance(BOLD);
      const choice = this.choose(sim, me, rail, rng, place, seenLandings(sim, me), bold);
      // A short beat differs from squad to squad, so nobody jumps on the same frame.
      this.plans.set(me.squad, (plan = { ...choice, place, off: rng.range(0.6, 2.5), looked: bold }));
      cmd.actions.push({ type: 'markLanding', x: plan.target.x, z: plan.target.z });
      return;
    }
    const at = clamp(along(rail, plan.target) - LEAD, 0, railLength(rail));
    if (sim.time <= plan.off || along(rail, me.pos) < at) return;
    if (!plan.looked && plan.area) {
      plan.looked = true;
      const landings = seenLandings(sim, me);
      if (bound(plan.area, landings) > plan.ahead) {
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

  private choose(
    sim: Sim, me: Actor, rail: LaunchRail, rng: Rng, place: number, landings: readonly Landing[], bold = false,
  ): Choice {
    const dir = railDir(rail);
    const from = along(rail, me.pos);
    // How far a level glide carries from here.
    const reach = TRIOS.dive.speed * (me.pos.y / TRIOS.dive.fall);
    const inOrder = inReach(sim, rail, reach);
    const n = inOrder.length;
    // How many squads hanging ahead should, by the queue, be heading for the same district.
    const ahead = Math.floor(place / Math.max(1, n));
    let best: Area | null = null;
    let bestScore = -Infinity;
    for (const [turn, area] of inOrder.entries()) {
      const s = clamp(along(rail, area.center), from, railLength(rail));
      const d = hdistance(vec(rail.a.x + dir.x * s, 0, rail.a.z + dir.z * s), area.center);
      // Somewhere fuller than the queue allows for is a last resort, and so is a place far out of turn.
      const manners = bold ? 0 : clamp(bound(area, landings) - ahead, 0, 1) * 2 + Math.min(3, Math.abs(turn - (place % n)));
      const score = rng.next() * LEANING - manners - d / reach / 4;
      if (score > bestScore) {
        best = area;
        bestScore = score;
      }
    }
    if (!best) return { area: null, target: vec(), ahead };

    // Open ground beside a supply spot, so the squad does not land on a roof above it.
    const name = best.name;
    const crates = sim.map.crateSpots.filter((s) => s.district === name).map((s) => s.pos);
    const loot = sim.map.lootSpots.filter((s) => s.district === name).map((s) => s.pos);
    const all = [...crates, ...loot].sort((a, b) => along(rail, a) - along(rail, b));
    const sharing = new Set(sim.actors.map((a) => a.squad)).size > n;
    const half = Math.ceil(all.length / 2);
    const mine = !sharing ? all : ahead === 0 ? all.slice(0, half) : all.slice(half);
    // Neighbours in the queue start from different ones.
    const inTurn = (list: Vec3[]): Vec3[] => [...list.slice(place % (list.length || 1)), ...list.slice(0, place % (list.length || 1))];
    const spots = [...inTurn(mine.filter((p) => crates.includes(p))), ...inTurn(mine.filter((p) => !crates.includes(p))), ...all];
    // With room to spare, keep to the far end from anyone seen coming down here.
    const apart = (p: Vec3): number => Math.min(1000, ...landings.map((l) => hdistance(l, p)));
    if (!sharing && bound(best, landings)) spots.sort((a, b) => apart(b) - apart(a));
    for (const p of spots) {
      const y = top(sim, p.x, p.z);
      if (y !== null && Math.abs(y - p.y) < 0.6) return { area: best, target: p, ahead };
    }
    return { area: best, target: best.center, ahead };
  }
}

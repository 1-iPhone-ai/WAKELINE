/** Fragmentation charges and sight-blocking clouds. */
import { DT } from '../../config/game';
import { CLOUD, FRAG } from '../../config/tuning';
import { addS, clamp, clone, distance, dot, lerpN, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import { Flag } from '../../world/brush';
import { bodyHeight, eyePos } from '../actor';
import type { Sim } from '../sim';
import type { Actor, Throwable } from '../types';

/** Radius of a canister, in flight and as it leaves the hand. */
const CAN_RADIUS = 0.08;

/**
 * Where a throw starts: a little ahead of the eye. The canister is swept out there, so it cannot
 * begin inside a wall (and so ignore it) or already on the far side of one.
 */
export function releasePoint(sim: Sim, a: Actor, dir: Vec3): Vec3 {
  let from = eyePos(a);
  // The eye eases between stances, so for a few ticks it can sit inside a low ceiling.
  if (sim.world.overlaps(from, CAN_RADIUS, CAN_RADIUS, Flag.Shot)) from = vec(a.pos.x, a.pos.y + bodyHeight(a) * 0.5, a.pos.z);
  const hit = sim.world.trace(from, addS(from, dir, 0.45), CAN_RADIUS, CAN_RADIUS, Flag.Shot);
  return hit.startSolid ? from : hit.point;
}

function physics(sim: Sim, t: Throwable): void {
  if (t.resting) return;
  t.vel.y -= (t.kind === 'frag' ? FRAG.gravity : CLOUD.gravity) * DT;
  const to = vec(t.pos.x + t.vel.x * DT, t.pos.y + t.vel.y * DT, t.pos.z + t.vel.z * DT);
  const hit = sim.world.trace(t.pos, to, CAN_RADIUS, CAN_RADIUS, Flag.Shot);
  if (hit.startSolid) {
    // Caught in geometry (a door shut on it): stay put instead of passing through.
    t.vel = vec();
    return;
  }
  if (hit.fraction >= 1) {
    t.pos = to;
    return;
  }
  t.pos = hit.point;
  const n = hit.normal;
  const vn = dot(t.vel, n);
  t.vel.x = (t.vel.x - 2 * vn * n.x) * FRAG.bounce;
  t.vel.y = (t.vel.y - 2 * vn * n.y) * FRAG.bounce;
  t.vel.z = (t.vel.z - 2 * vn * n.z) * FRAG.bounce;
  if (n.y > 0.7) {
    t.vel.x *= FRAG.friction;
    t.vel.z *= FRAG.friction;
    if (Math.abs(t.vel.y) < 1.2 && Math.hypot(t.vel.x, t.vel.z) < 1.0) {
      t.resting = true;
      t.vel = vec();
    }
  }
}

/** Fraction of a body visible from a blast center (0..1), using the same solids that stop bullets. */
export function blastExposure(sim: Sim, center: Vec3, a: Actor): number {
  const h = bodyHeight(a);
  const points = [vec(a.pos.x, a.pos.y + 0.2, a.pos.z), vec(a.pos.x, a.pos.y + h * 0.55, a.pos.z), vec(a.pos.x, a.pos.y + h - 0.15, a.pos.z)];
  return points.filter((p) => sim.world.lineClear(center, p, Flag.Shot)).length / points.length;
}

function explode(sim: Sim, t: Throwable): void {
  const c = vec(t.pos.x, t.pos.y + 0.25, t.pos.z);
  for (const a of sim.actors) {
    if (a.life === 'out') continue;
    if (a.squad === t.squad && a.id !== t.owner && !sim.options.friendlyFire) continue;
    const chest = vec(a.pos.x, a.pos.y + bodyHeight(a) * 0.55, a.pos.z);
    const d = distance(c, chest);
    if (d > FRAG.radius) continue;
    const exposure = blastExposure(sim, c, a);
    if (exposure <= 0) continue;
    let amount = lerpN(FRAG.maxDamage, FRAG.minDamage, clamp(d / FRAG.radius, 0, 1)) * (0.4 + 0.6 * exposure);
    if (a.id === t.owner) amount *= FRAG.selfScale;
    sim.damage({ victim: a.id, attacker: t.owner, amount, source: 'frag', part: 'body', pos: chest, from: clone(c) });
  }
  for (const d of sim.devices) {
    // Like bullets and melee, a frag spares its own squad's gadgets while friendly fire is off.
    if (d.squad === t.squad && !sim.options.friendlyFire) continue;
    if (distance(c, d.pos) < FRAG.radius * 0.8 && sim.world.lineClear(c, d.pos, Flag.Shot)) {
      d.hp = 0;
      sim.emit({ t: 'device', device: d.id, kind: d.kind, phase: 'destroyed', pos: clone(d.pos), squad: d.squad });
    }
  }
  for (const door of sim.doors) {
    const def = sim.map.doors[door.id]!;
    if (!door.broken && distance(c, vec(def.center.x, def.center.y + 1, def.center.z)) < 2.8) sim.setDoor(door.id, true, true);
  }
  sim.emit({ t: 'explosion', pos: c, owner: t.owner });
}

export function updateThrowables(sim: Sim): void {
  if (sim.throwables.length) {
    const keep: Throwable[] = [];
    for (const t of sim.throwables) {
      physics(sim, t);
      if (sim.time + 1e-6 < t.fuseAt) {
        keep.push(t);
        continue;
      }
      if (t.kind === 'frag') explode(sim, t);
      else {
        const pos = vec(t.pos.x, t.pos.y + 1.0, t.pos.z);
        sim.clouds.push({ id: sim.id(), pos, radius: CLOUD.radius, born: sim.time, until: sim.time + CLOUD.duration });
        sim.emit({ t: 'cloud', pos, owner: t.owner });
      }
    }
    sim.throwables = keep;
  }
  if (sim.clouds.length) sim.clouds = sim.clouds.filter((c) => c.until > sim.time);
}

/**
 * The signature mechanic. A strong slide-jump leaves a short ribbon of directional air that
 * anyone except its creator can sprint along. Gust lanes share the same boost (no stacking).
 */
import { DT } from '../config/game';
import { MOVE, WAKE } from '../config/tuning';
import type { Vec3 } from '../core/math';
import { clone, closestSegmentT, distance, flatForward, hdir, hdistance, hlength, lerp, vec } from '../core/math';
import { Flag } from '../world/brush';
import type { Sim } from './sim';
import type { Actor, Wake } from './types';

export const GUST_LENGTH = 20;
export const GUST_RADIUS = 1.6;

/** True when a slide-jump right now would launch a wake (drives the reticle chevron). */
export function wakeReady(sim: Sim, a: Actor): boolean {
  const m = a.move;
  return (
    sim.options.wakes && a.life === 'alive' && m.sliding && m.slideDist >= WAKE.armSlideDistance &&
    hlength(a.vel) > WAKE.triggerSpeed && sim.time >= a.wakeReadyAt && !m.needsReground && overheadClear(sim, a.pos)
  );
}

function overheadClear(sim: Sim, feet: Vec3): boolean {
  const top = vec(feet.x, feet.y + MOVE.standHeight, feet.z);
  return sim.world.lineClear(top, vec(top.x, top.y + WAKE.overheadClearance, top.z), Flag.Solid);
}

/** Called on the slide-jump tick. */
export function launchWake(sim: Sim, a: Actor): Wake | null {
  const m = a.move;
  if (!sim.options.wakes) return null;
  if (m.slideDist < WAKE.armSlideDistance || hlength(a.vel) <= WAKE.triggerSpeed) return null;
  if (sim.time < a.wakeReadyAt || m.needsReground || !overheadClear(sim, a.pos)) return null;
  // Keep only the last few meters of the slide.
  const trail = [...m.trail, clone(a.pos)];
  const points: Vec3[] = [trail[trail.length - 1]!];
  let length = 0;
  for (let i = trail.length - 2; i >= 0 && length < WAKE.pastTrail; i--) {
    const p = trail[i]!;
    const next = points[0]!;
    const d = distance(p, next);
    if (d < 0.05) continue;
    if (length + d > WAKE.pastTrail) points.unshift(lerp(next, p, (WAKE.pastTrail - length) / d));
    else points.unshift(p);
    length += d;
  }
  if (points.length < 2) {
    const dir = flatForward(a.yaw);
    points.unshift(vec(a.pos.x - dir.x, a.pos.y, a.pos.z - dir.z));
  }
  const wake: Wake = {
    id: sim.id(), creator: a.id, squad: a.squad, points, born: sim.time, until: sim.time + WAKE.duration,
    growing: true, length: 0, riders: [],
  };
  sim.wakes.push(wake);
  a.wakeReadyAt = sim.time + WAKE.cooldown;
  sim.metrics.wakeCreated++;
  sim.emit({ t: 'wakeStart', wake: wake.id, creator: a.id, pos: clone(a.pos) });
  return wake;
}

/** Which way the ribbon set out: its direction over its first few metres. */
function headingOf(points: readonly Vec3[]): Vec3 {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += hdistance(points[i - 1]!, points[i]!);
    if (length >= WAKE.headingSpan) return hdir(points[0]!, points[i]!);
  }
  return hdir(points[0]!, points[points.length - 1]!);
}

function grow(sim: Sim, w: Wake): void {
  const creator = sim.actor(w.creator);
  if (!creator || creator.life !== 'alive' || creator.move.mantle || creator.move.cable || creator.move.forced) {
    w.growing = false;
    return;
  }
  const last = w.points[w.points.length - 1]!;
  const pos = creator.pos;
  if (sim.time - w.born > 0.15 && hlength(creator.vel) < WAKE.obstructionSpeed) {
    w.growing = false;
    return;
  }
  const d = distance(last, pos);
  if (d < WAKE.pointSpacing) return;
  let next = clone(pos);
  if (w.length + d > WAKE.forwardLength) next = lerp(last, pos, (WAKE.forwardLength - w.length) / d);
  // Never pass through solid obstacles.
  const from = vec(last.x, last.y + 0.6, last.z);
  const to = vec(next.x, next.y + 0.6, next.z);
  if (!sim.world.lineClear(from, to, Flag.Solid)) {
    w.growing = false;
    return;
  }
  // A hard reversal: a sharp kink, or having come round too far from where the ribbon set out.
  const step = hdir(last, next);
  const against = (d: Vec3) => hlength(d) > 0 && hlength(step) > 0 && d.x * step.x + d.z * step.z < Math.cos(WAKE.reversalAngle);
  if (w.points.length >= 2 && (against(hdir(w.points[w.points.length - 2]!, last)) || against(headingOf(w.points)))) {
    w.growing = false;
    return;
  }
  w.points.push(next);
  w.length += distance(last, next);
  if (w.length >= WAKE.forwardLength - 1e-3) w.growing = false;
}

export interface RideCandidate {
  kind: 'wake' | 'gust';
  id: number;
  dir: Vec3;
  dist: number;
}

/** The ribbon or gust the actor is currently moving along, if any. */
export function findRide(sim: Sim, a: Actor): RideCandidate | null {
  const v = a.vel;
  const speed = hlength(v);
  if (speed < 3) return null;
  const vx = v.x / speed;
  const vz = v.z / speed;
  const f = flatForward(a.yaw);
  let best: RideCandidate | null = null;
  const consider = (kind: 'wake' | 'gust', id: number, p0: Vec3, p1: Vec3, radius: number) => {
    const t = closestSegmentT(vec(p0.x, 0, p0.z), vec(p1.x, 0, p1.z), vec(a.pos.x, 0, a.pos.z));
    const c = lerp(p0, p1, t);
    const h = hdistance(c, a.pos);
    if (h > radius || Math.abs(c.y - a.pos.y) > WAKE.entryElevation) return;
    const dir = hdir(p0, p1);
    if (vx * dir.x + vz * dir.z < WAKE.entryFacingDot || f.x * dir.x + f.z * dir.z < 0.5) return;
    if (!best || h < best.dist) best = { kind, id, dir, dist: h };
  };
  for (const w of sim.wakes) {
    if (w.creator === a.id) continue;
    for (let i = 0; i + 1 < w.points.length; i++) consider('wake', w.id, w.points[i]!, w.points[i + 1]!, WAKE.entryRadius);
  }
  for (const d of sim.devices) {
    if (d.kind !== 'gust' || !d.dir) continue;
    const end = d.end ?? vec(d.pos.x + d.dir.x * GUST_LENGTH, d.pos.y, d.pos.z + d.dir.z * GUST_LENGTH);
    consider('gust', d.id, d.pos, end, GUST_RADIUS);
  }
  return best;
}

function updateRider(sim: Sim, a: Actor): void {
  const m = a.move;
  if (a.life !== 'alive' || !m.sprinting) return;
  const ride = findRide(sim, a) as RideCandidate | null;
  if (!ride) return;
  if (!m.boost || m.boost.sourceId !== ride.id || m.boost.until < sim.time) {
    m.boost = { source: ride.kind, sourceId: ride.id, dir: ride.dir, until: sim.time + 0.12, jumpUsed: false };
  } else {
    m.boost.until = sim.time + 0.12;
    m.boost.dir = ride.dir;
  }
  m.needsReground = true;
  m.regroundTimer = 0;
  if (ride.kind === 'wake') {
    const w = sim.wakes.find((x) => x.id === ride.id)!;
    if (!w.riders.includes(a.id)) {
      w.riders.push(a.id);
      const allied = w.squad === a.squad;
      if (allied) sim.metrics.wakeAlliedFollows++;
      else sim.metrics.wakeEnemyFollows++;
      a.stats.wakeFollows++;
      sim.emit({ t: 'wakeRide', wake: w.id, rider: a.id, allied });
    }
  }
}

/** Jumping while boosted adds a limited forward impulse, once per boost. */
export function applyBoostJump(sim: Sim, a: Actor): void {
  const b = a.move.boost;
  if (!b || b.jumpUsed || b.until < sim.time - DT) return;
  b.jumpUsed = true;
  const before = hlength(a.vel);
  a.vel.x += b.dir.x * WAKE.jumpImpulse;
  a.vel.z += b.dir.z * WAKE.jumpImpulse;
  const after = hlength(a.vel);
  const cap = Math.max(before, WAKE.jumpImpulseCap);
  if (after > cap) {
    a.vel.x *= cap / after;
    a.vel.z *= cap / after;
  }
  a.move.boostJumpFrom = clone(a.pos);
  if (b.source === 'wake') sim.emit({ t: 'wakeJump', wake: b.sourceId, rider: a.id });
}

export function updateWakes(sim: Sim): void {
  if (sim.wakes.length) {
    for (const w of sim.wakes) if (w.growing) grow(sim, w);
    sim.wakes = sim.wakes.filter((w) => w.until > sim.time);
  }
  for (const a of sim.actors) {
    const m = a.move;
    updateRider(sim, a);
    if (m.boost && m.boost.until < sim.time) m.boost = null;
    if (m.needsReground) {
      if (m.grounded && !m.boost) m.regroundTimer += DT;
      else m.regroundTimer = 0;
      if (m.regroundTimer >= WAKE.regroundTime) m.needsReground = false;
    }
  }
}

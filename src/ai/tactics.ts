/**
 * Spatial questions bots ask about the static world: can a shot get there, is this spot hidden,
 * can I walk to it, where can I fight from. Threat positions passed in are remembered ones.
 */
import { MOVE } from '../config/tuning';
import type { Vec3 } from '../core/math';
import { clamp, closestSegmentT, distance, hdir, hdistance, lerp, lerpN, vec } from '../core/math';
import type { Rng } from '../core/rng';
import { cloudBlocks, sightClear } from '../sim/combat/vision';
import { clearAt } from '../sim/movement';
import type { Sim } from '../sim/sim';
import type { Circle, Zone } from '../sim/types';
import { Flag } from '../world/brush';

export const STAND_EYE = 1.55;

export const up = (p: Vec3, h: number): Vec3 => vec(p.x, p.y + h, p.z);

/** Rotate a horizontal direction; positive angles turn left, like yaw. */
export function turned(d: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return vec(d.x * c + d.z * s, 0, -d.x * s + d.z * c);
}

/** A round from `eye` would reach `point` and nothing blinds the shooter. */
export const canShoot = (sim: Sim, eye: Vec3, point: Vec3): boolean =>
  sim.world.lineClear(eye, point, Flag.Shot) && !cloudBlocks(sim, eye, point);

export const exposed = (sim: Sim, eyes: readonly Vec3[], point: Vec3): boolean => eyes.some((e) => canShoot(sim, e, point));

/** Metres of the segment from `a` to `b` that a sphere of radius `r` at `c` would cover. */
export function chord(c: Vec3, r: number, a: Vec3, b: Vec3): number {
  const len = distance(a, b);
  if (len < 1e-6) return 0;
  const mid = ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y) + (c.z - a.z) * (b.z - a.z)) / len;
  const off = distance(a, c) ** 2 - mid * mid;
  if (off >= r * r) return 0;
  const half = Math.sqrt(r * r - off);
  return Math.max(0, Math.min(len, mid + half) - Math.max(0, mid - half));
}

/** Walkable ground with room to stand near reference height `refY`. */
export function standPoint(sim: Sim, x: number, refY: number, z: number): Vec3 | null {
  const g = sim.world.groundAt(x, refY + 1.3, z, 3);
  if (!g || g.normal.y < MOVE.walkableNormalY) return null;
  const p = vec(x, g.y + 0.01, z);
  return clearAt(sim, p, MOVE.standHeight) ? p : null;
}

/** Somewhere to stand at or around `p` that is still inside the circle. */
export function footingIn(sim: Sim, circle: Circle, p: Vec3, heights: readonly number[]): Vec3 | null {
  for (const r of [0, 2, 4]) {
    for (let i = 0; i < (r ? 8 : 1); i++) {
      const a = (i * Math.PI) / 4;
      for (const y of heights) {
        const q = standPoint(sim, p.x + Math.cos(a) * r, y, p.z + Math.sin(a) * r);
        if (q && !outside(circle, q, 0)) return q;
      }
    }
  }
  return null;
}

const HALF = (MOVE.standHeight - 0.5) / 2;

/** An unbroken, unobstructed straight walk (no gaps, walls or ledges). */
export function walkable(sim: Sim, a: Vec3, b: Vec3): boolean {
  const steps = Math.max(1, Math.ceil(hdistance(a, b) / 1.2));
  let y = a.y;
  let prev = up(a, 0.5 + HALF);
  for (let i = 1; i <= steps; i++) {
    const p = lerp(a, b, i / steps);
    const g = sim.world.groundAt(p.x, y + 0.8, p.z, 2);
    if (!g) return false;
    y = g.y;
    const next = vec(p.x, y + 0.5 + HALF, p.z);
    const hit = sim.world.trace(prev, next, MOVE.radius - 0.05, HALF, Flag.Solid);
    if (hit.fraction < 1 || hit.startSolid) return false;
    prev = next;
  }
  return Math.abs(y - b.y) < 0.8;
}

/**
 * The circle to be inside: the next one once the front is about to move. The last one closes to a
 * point, which nobody can be inside, so then it stays the circle as it now stands.
 */
export function safeCircle(sim: Sim, lookahead: number): Circle | null {
  const z = sim.zone;
  if (!z || !z.active) return null;
  // Breakwater is fought over while the front comes in: the ground to hold is what the front will
  // not have reached yet, not the little circle it ends on.
  if (sim.rules.mirrored) return circleAt(z, sim.time + lookahead);
  return z.shrinkStart !== Infinity && sim.time > z.shrinkStart - lookahead && z.next.r > 1 ? z.next : z.current;
}

/** The circle the front will have reached at `time`, never less than a few metres across. */
function circleAt(z: Zone, time: number): Circle {
  if (time <= z.shrinkStart) return z.from;
  const u = z.shrinkEnd > z.shrinkStart ? clamp((time - z.shrinkStart) / (z.shrinkEnd - z.shrinkStart), 0, 1) : 1;
  return { x: lerpN(z.from.x, z.next.x, u), z: lerpN(z.from.z, z.next.z, u), r: Math.max(4, lerpN(z.from.r, z.next.r, u)) };
}

export const outside = (c: Circle | null, p: Vec3, margin: number): boolean =>
  c !== null && Math.hypot(p.x - c.x, p.z - c.z) > c.r - margin;

/** Pull a point inside a circle. */
export function into(c: Circle, p: Vec3, margin: number): Vec3 {
  const d = Math.hypot(p.x - c.x, p.z - c.z);
  const max = Math.max(0, c.r - margin);
  if (d <= max) return p;
  return vec(c.x + ((p.x - c.x) / d) * max, p.y, c.z + ((p.z - c.z) / d) * max);
}

/** How many squadmates are (or are heading) within 2.5 m: avoid stacking up. */
export function crowd(p: Vec3, others: readonly Vec3[]): number {
  let n = 0;
  for (const o of others) if (hdistance(o, p) < 2.5 && Math.abs(o.y - p.y) < 2) n++;
  return n;
}

export interface SpotOptions {
  /** Squadmate positions and destinations. */
  others: readonly Vec3[];
  zone: Circle | null;
  rng: Rng;
  /** Enemy Crosswind lanes known of, end to end: bad places to stand. */
  lanes?: readonly (readonly [Vec3, Vec3])[];
  /** Other hostile eyes to keep out of while fighting one place from a firing spot. */
  hide?: readonly Vec3[];
}

const inLane = (p: Vec3, [a, b]: readonly [Vec3, Vec3]): boolean =>
  hdistance(p, lerp(a, b, closestSegmentT(a, b, p))) < 2.5 && Math.abs(p.y - a.y) < 2;

const penalty = (p: Vec3, o: SpotOptions): number =>
  crowd(p, o.others) * 3 + (outside(o.zone, p, 1) ? 25 : 0) + (o.lanes?.some((l) => inLane(p, l)) ? 4 : 0);

/** Nearest reachable spot where a crouched body is hidden from every threat eye. */
export function findCover(sim: Sim, from: Vec3, threats: readonly Vec3[], o: SpotOptions): Vec3 | null {
  let best: Vec3 | null = null;
  let bestScore = -Infinity;
  const jitter = o.rng.next() * 0.78;
  for (const r of [1.6, 3, 4.8, 7, 10]) {
    for (let i = 0; i < 8; i++) {
      const a = jitter + (i * Math.PI) / 4;
      const p = standPoint(sim, from.x + Math.cos(a) * r, from.y, from.z + Math.sin(a) * r);
      if (!p || Math.abs(p.y - from.y) > 1.6 || exposed(sim, threats, up(p, 0.85))) continue;
      // Half cover (stand to shoot, duck to hide) beats a blind wall.
      let score = -r * 0.7 + (exposed(sim, threats, up(p, STAND_EYE)) ? 2.5 : 1) - penalty(p, o);
      if (score <= bestScore) continue;
      if (!walkable(sim, from, p)) score -= 5;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (best && bestScore > -r * 0.7) break;
  }
  return best;
}

/**
 * A spot around `center` with a clear shot at the target's remembered position, preferring
 * half cover, the wanted range, a short walk and space from squadmates.
 */
export function firingSpot(
  sim: Sim, center: Vec3, from: Vec3, target: Vec3, prefer: number, o: SpotOptions,
): Vec3 | null {
  let best: Vec3 | null = null;
  let bestScore = -Infinity;
  const head = up(target, 1.35);
  const eye = up(target, STAND_EYE);
  const jitter = o.rng.next() * 0.78;
  for (const r of [0, 3.5, 7]) {
    const n = r === 0 ? 1 : 8;
    for (let i = 0; i < n; i++) {
      const a = jitter + (i * Math.PI) / 4;
      const p = standPoint(sim, center.x + Math.cos(a) * r, center.y, center.z + Math.sin(a) * r);
      if (!p) continue;
      const d = hdistance(p, target);
      let score = -Math.abs(d - prefer) * 0.16 - hdistance(from, p) * 0.18 - penalty(p, o) - (d < 5 ? 3 : 0);
      if (score + 2.5 <= bestScore || !canShoot(sim, up(p, STAND_EYE), head)) continue;
      if (!canShoot(sim, eye, up(p, 0.85))) score += 2.5;
      for (const e of o.hide ?? []) if (canShoot(sim, e, up(p, 1.2))) score -= 2;
      if (score > bestScore && !walkable(sim, from, p)) score -= 3;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
  }
  return best;
}

/** A position off to one side of the enemy, seen from where the squad is. */
export function flankPoint(sim: Sim, target: Vec3, from: Vec3, side: number, range: number): Vec3 | null {
  const d = hdir(target, from);
  for (const angle of [1.45, 1.05, 0.7]) {
    const r = turned(d, angle * side);
    const p = standPoint(sim, target.x + r.x * range, target.y, target.z + r.z * range);
    if (p) return p;
  }
  return null;
}

/** The nearest hidden spot with a clear line to a downed ally, for towing them out. */
export function towSpot(sim: Sim, from: Vec3, ally: Vec3, threats: readonly Vec3[]): Vec3 | null {
  const chest = up(ally, 0.56);
  let best: Vec3 | null = null;
  let bestD = Infinity;
  for (const r of [5, 9]) {
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const p = standPoint(sim, ally.x + Math.cos(a) * r, ally.y, ally.z + Math.sin(a) * r);
      if (!p || Math.abs(p.y - ally.y) > 1.5 || hdistance(from, p) >= bestD) continue;
      // The cable needs a clear run and the rigger a clear sight of the ally, clouds included.
      const eye = up(p, STAND_EYE);
      if (exposed(sim, threats, up(p, 1.2)) || !sightClear(sim, eye, chest) || !sim.world.lineClear(eye, chest, Flag.Shot)) continue;
      best = p;
      bestD = hdistance(from, p);
    }
  }
  return best;
}

/** A side of a downed ally to kneel at: hidden from the threats if possible, else nearest. */
export function reviveSpot(
  sim: Sim, from: Vec3, ally: Vec3, threats: readonly Vec3[], bodies: readonly Vec3[] = [],
): { pos: Vec3; safe: boolean } | null {
  let best: { pos: Vec3; safe: boolean } | null = null;
  let bestScore = -Infinity;
  const toward = hdir(ally, from);
  for (let i = 0; i < 8; i++) {
    const d = turned(toward.x || toward.z ? toward : vec(1, 0, 0), (i * Math.PI) / 4);
    const p = standPoint(sim, ally.x + d.x * 1.2, ally.y, ally.z + d.z * 1.2);
    if (!p || Math.abs(p.y - ally.y) > 1 || !sim.world.lineClear(up(p, 1.55), up(ally, 0.56), Flag.Shot)) continue;
    // Somebody standing there would only push the reviver off it.
    if (bodies.some((b) => hdistance(b, p) < MOVE.separationRadius)) continue;
    const safe = !exposed(sim, threats, up(p, 1.2));
    const score = (safe ? 6 : 0) - hdistance(from, p);
    if (score > bestScore) {
      bestScore = score;
      best = { pos: p, safe };
    }
  }
  return best;
}

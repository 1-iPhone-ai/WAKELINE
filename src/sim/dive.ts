/**
 * The launch rail and the dive. Divers are moved here (movement.ts skips them), swept as a
 * standing capsule so they can never end up inside geometry; landing is always safe.
 */
import { DT } from '../config/game';
import { MOVE, TRIOS } from '../config/tuning';
import { WEAPONS } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { addS, clamp, clone, copy, dot, set, vec } from '../core/math';
import type { Rng } from '../core/rng';
import { Flag } from '../world/brush';
import type { MapDef } from '../world/map';
import { newMoveState } from './actor';
import type { Sim } from './sim';
import type { Actor, LaunchRail } from './types';

const R = MOVE.radius;
const HALF = MOVE.standHeight / 2;

/** Highest top of anything solid. */
export function roofline(map: MapDef): number {
  let top = 0;
  for (const b of map.brushes) if (b.flags & Flag.Solid && b.max.y > top) top = b.max.y;
  return top;
}

/** The closest point to (x, z) that a body can occupy without leaving the map. */
export function inMap(map: MapDef, x: number, z: number, margin = R + 0.6): { x: number; z: number } {
  const { min, max } = map.bounds;
  return { x: clamp(x, min.x + margin, max.x - margin), z: clamp(z, min.z + margin, max.z - margin) };
}

/** A room to stand in with feet at `feet`. */
export function roomToStand(sim: Sim, feet: Vec3): boolean {
  return !sim.world.overlaps(vec(feet.x, feet.y + HALF + 0.02, feet.z), R - 0.02, HALF, Flag.Solid);
}

// ---------------------------------------------------------------- the rail

/**
 * A straight line across the map, high above everything, near but not through the middle.
 * It starts a queue's length along, so every rider begins over the map.
 */
export function newRail(map: MapDef, rng: Rng, riders: number): LaunchRail {
  const { min, max } = map.bounds;
  const w = max.x - min.x;
  const d = max.z - min.z;
  const angle = rng.range(0, Math.PI * 2);
  const ux = Math.cos(angle);
  const uz = Math.sin(angle);
  const off = rng.range(-0.18, 0.18) * Math.min(w, d);
  const cx = (min.x + max.x) / 2 - uz * off;
  const cz = (min.z + max.z) / 2 + ux * off;
  let t0 = -Infinity;
  let t1 = Infinity;
  const clip = (at: number, dir: number, lo: number, hi: number): void => {
    if (Math.abs(dir) < 1e-9) return;
    const a = (lo - at) / dir;
    const b = (hi - at) / dir;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  };
  const m = TRIOS.rail.margin;
  clip(cx, ux, min.x + w * m, max.x - w * m);
  clip(cz, uz, min.z + d * m, max.z - d * m);
  const y = Math.max(TRIOS.rail.height, roofline(map) + TRIOS.rail.clearance);
  const queue = Math.min(riders * TRIOS.rail.spacing, (t1 - t0) * 0.5);
  return {
    a: vec(cx + ux * t0, y, cz + uz * t0), b: vec(cx + ux * t1, y, cz + uz * t1),
    speed: TRIOS.rail.speed, startTime: -queue / TRIOS.rail.speed,
  };
}

export const railLength = (r: LaunchRail): number => Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);

export function railDir(r: LaunchRail): Vec3 {
  const len = railLength(r) || 1;
  return vec((r.b.x - r.a.x) / len, 0, (r.b.z - r.a.z) / len);
}

export const railEnded = (r: LaunchRail, time: number): boolean => r.speed * (time - r.startTime) >= railLength(r);

/** Feet position of rider number `index`: single file behind the front, hanging below the line. */
export function riderSpot(r: LaunchRail, time: number, index: number): Vec3 {
  const front = clamp(r.speed * (time - r.startTime), 0, railLength(r));
  const s = Math.max(0, front - index * TRIOS.rail.spacing);
  const d = railDir(r);
  return vec(r.a.x + d.x * s, r.a.y - MOVE.cableHang, r.a.z + d.z * s);
}

// ---------------------------------------------------------------- the dive

/**
 * About how far a level glide carries from `height` above the ground, for a diver already sinking at
 * `sinking`: the fall gathers speed, is steady until the flare, then slows toward the touch-down
 * speed all the way down (see `fallStep`).
 */
export function glideReach(height: number, sinking = 0): number {
  const D = TRIOS.dive;
  const slowing = (D.fall - D.flareFall) / D.flareHeight;
  const flared = Math.log(1 + (slowing * clamp(height, 0, D.flareHeight)) / D.flareFall) / slowing;
  const gathering = height > D.flareHeight ? (D.fall - clamp(sinking, 0, D.fall)) ** 2 / (2 * MOVE.gravity * D.fall) : 0;
  return D.speed * (flared + Math.max(0, height - D.flareHeight) / D.fall + gathering);
}

export interface Steer {
  /** Wanted horizontal velocity. */
  x: number;
  z: number;
  /** 0 is a level glide, 1 a steep dive. */
  steep: number;
}

/** Height of the feet above whatever is directly below. */
export function altitude(sim: Sim, p: Vec3): number {
  const g = sim.world.groundAt(p.x, p.y + 0.1, p.z, Math.max(1, p.y + 0.1 - sim.map.killY));
  return g ? p.y - g.y : p.y - sim.map.killY;
}

/** Stand a diver on the surface they reached. */
export function touchDown(sim: Sim, a: Actor, normal: Vec3): void {
  a.dive = null;
  set(a.vel, 0, 0, 0);
  a.move = newMoveState(a.pos);
  copy(a.move.groundNormal, normal);
  const w = a.weapons[a.active];
  if (w) a.readyAt = sim.time + WEAPONS[w.id].drawTime;
  sim.emit({ t: 'sound', actor: a.id, kind: 'land', pos: clone(a.pos), loud: 14 });
}

/** Advance one diver by a tick. Returns true once they are standing. */
export function fallStep(sim: Sim, a: Actor, steer: Steer): boolean {
  const D = TRIOS.dive;
  const v = a.vel;
  let fall = D.fall + (D.diveFall - D.fall) * steer.steep;
  const height = altitude(sim, a.pos);
  if (height < D.flareHeight) fall = D.flareFall + (fall - D.flareFall) * Math.max(0, height / D.flareHeight);
  v.y = v.y > -fall ? Math.max(-fall, v.y - MOVE.gravity * DT) : Math.min(-fall, v.y + D.brake * DT);
  const dx = steer.x - v.x;
  const dz = steer.z - v.z;
  const d = Math.hypot(dx, dz);
  const k = d > D.accel * DT ? (D.accel * DT) / d : 1;
  v.x += dx * k;
  v.z += dz * k;
  // Never glide off the map.
  const lo = inMap(sim.map, -Infinity, -Infinity);
  const hi = inMap(sim.map, Infinity, Infinity);
  v.x = clamp(v.x, Math.min(0, (lo.x - a.pos.x) / DT), Math.max(0, (hi.x - a.pos.x) / DT));
  v.z = clamp(v.z, Math.min(0, (lo.z - a.pos.z) / DT), Math.max(0, (hi.z - a.pos.z) / DT));
  return sweep(sim, a);
}

/** Swept move that slides off walls and steep faces and lands on the first walkable surface. */
function sweep(sim: Sim, a: Actor): boolean {
  const c = vec(a.pos.x, a.pos.y + HALF, a.pos.z);
  const v = a.vel;
  let time = DT;
  for (let bump = 0; bump < 4 && time > 1e-6; bump++) {
    const tr = sim.world.trace(c, addS(c, v, time), R, HALF, Flag.Solid);
    if (tr.startSolid && tr.fraction <= 0) {
      c.y += 0.05;
      continue;
    }
    if (tr.fraction > 0) copy(c, tr.point);
    if (tr.fraction >= 1) break;
    if (tr.normal.y >= MOVE.walkableNormalY && v.y <= 0) {
      set(a.pos, c.x, c.y - HALF, c.z);
      touchDown(sim, a, tr.normal);
      return true;
    }
    time -= time * tr.fraction;
    const into = dot(v, tr.normal);
    if (into < 0) set(v, v.x - tr.normal.x * into * 1.001, v.y - tr.normal.y * into * 1.001, v.z - tr.normal.z * into * 1.001);
  }
  set(a.pos, c.x, c.y - HALF, c.z);
  if (v.y > 0) return false;
  // Coming to rest on an edge counts as landing.
  const down = sim.world.trace(c, vec(c.x, c.y - 0.06, c.z), R, HALF, Flag.Solid);
  if (down.startSolid || down.fraction >= 1 || down.normal.y < MOVE.walkableNormalY) return false;
  a.pos.y -= 0.06 * down.fraction;
  touchDown(sim, a, down.normal);
  return true;
}

/** The nearest clear, walkable spot to `p` (roofs included): the net under a wedged dive. */
export function safeSpot(sim: Sim, p: Vec3): Vec3 | null {
  const top = Math.max(p.y, roofline(sim.map) + 2);
  for (const r of [0, 1.5, 3, 5, 8, 12, 18, 26, 40]) {
    for (let i = 0; i < (r === 0 ? 1 : 8); i++) {
      const angle = (i / 8) * Math.PI * 2;
      const at = inMap(sim.map, p.x + Math.cos(angle) * r, p.z + Math.sin(angle) * r);
      const g = sim.world.groundAt(at.x, top, at.z, top - sim.map.killY);
      if (!g || g.normal.y < MOVE.walkableNormalY) continue;
      const feet = vec(at.x, g.y + 0.02, at.z);
      if (roomToStand(sim, feet)) return feet;
    }
  }
  return null;
}

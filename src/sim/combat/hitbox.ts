/** Hit volumes, synchronized with stance. Renderers pose characters to match these. */
import type { Vec3 } from '../../core/math';
import { addS, flatForward, vec } from '../../core/math';
import { Flag } from '../../world/brush';
import type { CollisionWorld } from '../../world/collision';
import { bodyHeight } from '../actor';
import type { Actor } from '../types';

export interface HitVolumes {
  head: { x: number; y: number; z: number; r: number };
  body: { x: number; z: number; y0: number; y1: number; r: number };
}

export function hitVolumes(a: Actor): HitVolumes {
  if (a.life === 'downed') {
    const f = flatForward(a.yaw);
    return {
      head: { x: a.pos.x + f.x * 0.45, y: a.pos.y + 0.58, z: a.pos.z + f.z * 0.45, r: 0.17 },
      body: { x: a.pos.x, z: a.pos.z, y0: a.pos.y + 0.28, y1: a.pos.y + 0.45, r: 0.36 },
    };
  }
  const h = bodyHeight(a);
  const headY = a.pos.y + h - 0.17;
  return {
    head: { x: a.pos.x, y: headY, z: a.pos.z, r: 0.17 },
    body: { x: a.pos.x, z: a.pos.z, y0: a.pos.y + 0.28, y1: Math.max(a.pos.y + 0.3, headY - 0.36), r: 0.3 },
  };
}

/** Distance along a unit ray to a sphere, or Infinity. */
export function raySphere(o: Vec3, d: Vec3, cx: number, cy: number, cz: number, r: number): number {
  const ox = o.x - cx;
  const oy = o.y - cy;
  const oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  if (c > 0 && b > 0) return Infinity;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  return Math.max(0, -b - Math.sqrt(disc));
}

function rayVerticalCapsule(o: Vec3, d: Vec3, x: number, z: number, y0: number, y1: number, r: number): number {
  let best = Math.min(raySphere(o, d, x, y0, z, r), raySphere(o, d, x, y1, z, r));
  const ox = o.x - x;
  const oz = o.z - z;
  const a = d.x * d.x + d.z * d.z;
  if (a > 1e-9) {
    const b = ox * d.x + oz * d.z;
    const c = ox * ox + oz * oz - r * r;
    const disc = b * b - a * c;
    // With the far crossing behind the origin the ray is heading away, and both roots are negative.
    // Only an origin inside the cylinder may be clamped to t = 0.
    if (disc >= 0 && Math.sqrt(disc) >= b) {
      const t = Math.max(0, (-b - Math.sqrt(disc)) / a);
      const y = o.y + d.y * t;
      if (y >= y0 && y <= y1) best = Math.min(best, t);
    }
  }
  return best;
}

export interface ActorRayHit {
  t: number;
  part: 'head' | 'body';
}

/**
 * First intersection of a unit ray with an actor within maxDist. Shots pass the world as well,
 * because a downed player's head reaches past their collision radius and can poke through cover.
 */
export function rayActor(o: Vec3, d: Vec3, maxDist: number, a: Actor, world?: CollisionWorld): ActorRayHit | null {
  const dx = a.pos.x - o.x;
  const dz = a.pos.z - o.z;
  const along = dx * d.x + (a.pos.y + 0.9 - o.y) * d.y + dz * d.z;
  if (along < -2 || along > maxDist + 2) return null;
  const v = hitVolumes(a);
  let th = raySphere(o, d, v.head.x, v.head.y, v.head.z, v.head.r);
  if (world && a.life === 'downed' && th <= maxDist) {
    // The head counts only where nothing solid separates the struck point from the body.
    if (!world.lineClear(vec(a.pos.x, v.head.y, a.pos.z), addS(o, d, th), Flag.Shot)) th = Infinity;
  }
  const tb = rayVerticalCapsule(o, d, v.body.x, v.body.z, v.body.y0, v.body.y1, v.body.r);
  if (th <= maxDist && th <= tb + 0.18) return { t: th, part: 'head' };
  if (tb <= maxDist) return { t: tb, part: 'body' };
  return null;
}

export const chestPos = (a: Actor): Vec3 => vec(a.pos.x, a.pos.y + bodyHeight(a) * 0.62, a.pos.z);
export const headPos = (a: Actor): Vec3 => {
  const v = hitVolumes(a).head;
  return vec(v.x, v.y, v.z);
};

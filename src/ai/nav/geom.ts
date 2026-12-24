/** Brush queries the navigation builder needs on top of CollisionWorld. */
import { MOVE } from '../../config/tuning';
import type { Brush } from '../../world/brush';

/** Vertical speed a jump starts with and the time until feet return to `rise` above takeoff. */
export function flightTime(rise: number): number {
  const disc = MOVE.jumpSpeed * MOVE.jumpSpeed - 2 * MOVE.gravity * rise;
  return disc < 0 ? NaN : (MOVE.jumpSpeed + Math.sqrt(disc)) / MOVE.gravity;
}

/** Normal Y of the face found by the last successful restOn call. */
export const REST = { ny: 1 };

/**
 * Feet height at which a body of footprint radius `r` rests on top of `b` at (x, z), using the
 * same offset planes as CollisionWorld (r = 0 gives the plain surface). NaN outside.
 */
export function restOn(b: Brush, x: number, z: number, r: number): number {
  if (x < b.min.x - r || x > b.max.x + r || z < b.min.z - r || z > b.max.z + r) return NaN;
  const p = b.planes;
  let top = Infinity;
  let topNy = 0;
  let bottom = -Infinity;
  for (let i = 0; i < p.length; i += 4) {
    const ny = p[i + 1] as number;
    const h = (p[i + 3] as number) - (p[i] as number) * x - (p[i + 2] as number) * z;
    if (ny > 1e-6) {
      const y = (h + r * (1 - ny)) / ny;
      if (y < top - 1e-9 || (y < top + 1e-9 && ny > topNy)) {
        top = y;
        topNy = ny;
      }
    } else if (ny < -1e-6) {
      const y = h / ny;
      if (y > bottom) bottom = y;
    } else if (h + r < -1e-9) return NaN;
  }
  if (top === Infinity || top < bottom - 1e-6) return NaN;
  REST.ny = topNy;
  return top;
}

/** Does the 2D segment (ax,az)-(bx,bz) touch the brush's XZ bounds grown by `pad`? */
export function segmentTouches(b: Brush, ax: number, az: number, bx: number, bz: number, pad: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  if (Math.abs(dx) < 1e-9) {
    if (ax < b.min.x - pad || ax > b.max.x + pad) return false;
  } else {
    let u = (b.min.x - pad - ax) / dx;
    let v = (b.max.x + pad - ax) / dx;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
  }
  if (Math.abs(dz) < 1e-9) {
    if (az < b.min.z - pad || az > b.max.z + pad) return false;
  } else {
    let u = (b.min.z - pad - az) / dz;
    let v = (b.max.z + pad - az) / dz;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
  }
  return t0 <= t1;
}

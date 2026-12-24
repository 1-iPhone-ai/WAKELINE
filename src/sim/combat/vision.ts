/** Line of sight shared by bots, pings, abilities and aim assistance. */
import { CLOUD } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { distance } from '../../core/math';
import { Flag } from '../../world/brush';
import type { Sim } from '../sim';

/** Meters of the segment that run inside sight-blocking clouds. */
export function cloudDepth(sim: Sim, from: Vec3, to: Vec3): number {
  if (sim.clouds.length === 0) return 0;
  const len = distance(from, to);
  if (len < 1e-6) return 0;
  const dx = (to.x - from.x) / len;
  const dy = (to.y - from.y) / len;
  const dz = (to.z - from.z) / len;
  let total = 0;
  for (const c of sim.clouds) {
    const ox = from.x - c.pos.x;
    const oy = from.y - c.pos.y;
    const oz = from.z - c.pos.z;
    const b = ox * dx + oy * dy + oz * dz;
    const q = ox * ox + oy * oy + oz * oz - c.radius * c.radius;
    const disc = b * b - q;
    if (disc <= 0) continue;
    const s = Math.sqrt(disc);
    const t0 = Math.max(0, -b - s);
    const t1 = Math.min(len, -b + s);
    if (t1 > t0) total += t1 - t0;
  }
  return total;
}

export const cloudBlocks = (sim: Sim, from: Vec3, to: Vec3): boolean => cloudDepth(sim, from, to) > CLOUD.opaqueDepth;

export function sightClear(sim: Sim, from: Vec3, to: Vec3): boolean {
  return sim.world.lineClear(from, to, Flag.Sight) && !cloudBlocks(sim, from, to);
}

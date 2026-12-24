/** Bot navigation: a graph baked from the map, and followers that walk it with normal commands. */
import type { MapDef } from '../../world/map';
import { bake } from './build';
import type { NavMesh } from './mesh';

export type * from './types';
export type { NavMesh } from './mesh';
export { createFollower } from './follower';

const cache = new WeakMap<MapDef, NavMesh>();

/** The navigation graph of a map, baked once per map object. */
export function buildNav(map: MapDef): NavMesh {
  let nav = cache.get(map);
  if (!nav) cache.set(map, (nav = bake(map)));
  return nav;
}

/** Walking length of a path that starts at `from` (for comparing options). */
export function pathLength(from: { x: number; y: number; z: number }, path: readonly { pos: { x: number; y: number; z: number } }[]): number {
  let total = 0;
  let p = from;
  for (const w of path) {
    total += Math.hypot(w.pos.x - p.x, w.pos.y - p.y, w.pos.z - p.z);
    p = w.pos;
  }
  return total;
}

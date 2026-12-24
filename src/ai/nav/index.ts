/** Placeholder navigation; the AI work replaces it. */
import type { MapDef } from '../../world/map';
import type { NavGraph, NavStats, PathFollower } from './types';

export type * from './types';

export function buildNav(_map: MapDef): NavGraph {
  return { findPath: () => null, nearest: () => null };
}

export function createFollower(_nav: NavGraph, _stats?: NavStats): PathFollower {
  return {
    setDestination() {},
    destination: () => null,
    path: () => [],
    step: () => ({ moving: false, arrived: true, faceYaw: null, travelYaw: null, stalled: false }),
  };
}

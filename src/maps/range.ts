/** Placeholder range floor; the intake course replaces it. */
import { vec } from '../core/math';
import type { MapDef } from '../world/map';
import { MapBuilder } from '../world/map';

export function buildRangeMap(): MapDef {
  const b = new MapBuilder('range', 'Range', { min: vec(-30, -10, -30), max: vec(30, 20, 30) });
  b.box(-30, -1, -30, 30, 0, 30, 'salt');
  b.spawn('player', 0, 0.01, 0, 0);
  return b.build();
}

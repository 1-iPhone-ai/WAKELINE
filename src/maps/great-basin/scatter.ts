/**
 * The open salt of the outer ring. The inner basin keeps its own scatter, less the pieces that
 * would fall under an outer district or way; the ring beyond gets landmarks and cover of its own,
 * laid with a fixed seed like the inner one.
 */
import { Rng } from '../../core/rng';
import type { Plot } from '../basin/kit';
import type { Point, Rect, Segment } from '../basin/layout';
import { mound, piece, wreck } from '../basin/scatter';
import {
  BLADES, LOFT, OUTER_CAUSEWAYS, OUTER_GALLERIES, OUTER_MOUNDS, OUTER_STATIONS, OUTER_TRENCHES, OUTER_WRECKS, PONTOON, QUAY, STEPWELL, TANKS,
} from './layout';

const SEED = 0x0a17;
const SPACING = 16;
const TRIES = 14_000;
/** The ring runs from where the inner scatter stops to just short of the cliffs. */
const INNER = 254;
const LIMIT = 378;

const BUILT: readonly Rect[] = [QUAY, TANKS, LOFT, BLADES, STEPWELL, PONTOON].map((d) => d.footprint);

/** Distance from (x, z) to the nearest point of a box of half-sizes hx by hz round (cx, cz). */
const toBox = (x: number, z: number, cx: number, cz: number, hx: number, hz: number): number =>
  Math.hypot(Math.max(Math.abs(x - cx) - hx, 0), Math.max(Math.abs(z - cz) - hz, 0));

/** Does a segment pass within `gap` of the box? Sampled every metre. */
function near({ a, b }: Segment, x: number, z: number, hx: number, hz: number, gap: number): boolean {
  // Most segments are nowhere near.
  if (x + hx + gap < Math.min(a[0], b[0]) || x - hx - gap > Math.max(a[0], b[0])) return false;
  if (z + hz + gap < Math.min(a[1], b[1]) || z - hz - gap > Math.max(a[1], b[1])) return false;
  const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let i = 0; i <= steps; i++) {
    if (toBox(a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps, x, z, hx, hz) < gap) return true;
  }
  return false;
}

const overlaps = (r: Rect, x: number, z: number, hx: number, hz: number, margin: number): boolean =>
  x + hx > r.x0 - margin && x - hx < r.x1 + margin && z + hz > r.z0 - margin && z - hz < r.z1 + margin;

/** Would something hx by hz (half-sizes) at (x, z) stand on anything the outer ring builds? */
export function underOuter(x: number, z: number, hx: number, hz: number): boolean {
  return (
    BUILT.some((r) => overlaps(r, x, z, hx, hz, 0)) ||
    OUTER_CAUSEWAYS.some((s) => near(s, x, z, hx, hz, 8)) ||
    OUTER_GALLERIES.some((s) => near(s, x, z, hx, hz, 5)) ||
    OUTER_TRENCHES.some((t) => t.legs.some((r) => overlaps(r, x, z, hx, hz, 3))) ||
    OUTER_STATIONS.some(([sx, sz]) => toBox(sx, sz, x, z, hx, hz) < 6.5) ||
    OUTER_MOUNDS.some(([mx, mz, axis, length]) =>
      overlaps(rectOf(mx, mz, axis, length / 2, 7), x, z, hx, hz, 2))
  );
}

const rectOf = (x: number, z: number, axis: 'x' | 'z', along: number, across: number): Rect => {
  const hx = axis === 'x' ? along : across;
  const hz = axis === 'z' ? along : across;
  return { x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz };
};

const nearWreck = (x: number, z: number): boolean =>
  OUTER_WRECKS.some(([wx, wz, axis]) => overlaps(rectOf(wx, wz, axis, 18, 9), x, z, 0, 0, 0));

/** Mounds, wrecks and loose cover round the ring, kept apart from the `inner` pieces. */
export function ringScatter(p: Plot, inner: readonly Point[]): void {
  for (const [x, z, axis, length] of OUTER_MOUNDS) mound(p, x, z, axis, length);
  for (const [x, z, axis] of OUTER_WRECKS) wreck(p, x, z, axis);
  const rng = new Rng(SEED);
  const placed: Point[] = [...inner];
  for (let i = 0; i < TRIES; i++) {
    const x = rng.range(-LIMIT, LIMIT);
    const z = rng.range(-LIMIT, LIMIT);
    if (Math.max(Math.abs(x), Math.abs(z)) < INNER) continue;
    if (placed.some(([px, pz]) => Math.abs(px - x) < SPACING && Math.hypot(px - x, pz - z) < SPACING)) continue;
    if (nearWreck(x, z) || underOuter(x, z, 3.5, 3.5)) continue;
    placed.push([x, z]);
    piece(p, rng, x, z);
  }
}

/**
 * What lies on the open salt: a few landmarks (salt mounds and the ribs of old hulls), then
 * loose cover scattered so that no flat is wide enough to be featureless. The seed is fixed:
 * every build lays the same pieces, and they keep off districts and routes.
 */
import { vec } from '../../core/math';
import { Rng } from '../../core/rng';
import { MapBuilder } from '../../world/map';
import { Plot, SLICK } from './kit';
import { CAUSEWAYS, CRADLE, FANS, GALLERIES, HULK, KILN, LANES, MARKET, SLUICE, STATIONS, TRENCHES, YARD } from './layout';
import type { Point, Rect, Segment } from './layout';

const SEED = 0x5a17;
/** How close two loose pieces may come, how many places are tried, and how far out. */
const SPACING = 16;
const TRIES = 9000;
const LIMIT = 252;

/** Long mounds with walkable flanks: low high ground out in the open. x, z, axis of the crest, length. */
export const MOUNDS: readonly (readonly [number, number, 'x' | 'z', number])[] = [
  [-12, -80, 'x', 22], [82, 32, 'z', 20], [-78, 56, 'x', 20], [18, 92, 'z', 18],
  [-214, -206, 'x', 30], [222, -218, 'z', 30], [214, 204, 'x', 28], [-214, 208, 'z', 30],
  [-237, -62, 'z', 34], [238, 66, 'z', 26],
];
/** Rows of hull ribs: x, z, axis of the keel. */
export const WRECKS: readonly (readonly [number, number, 'x' | 'z'])[] = [[-150, -235, 'x'], [150, 236, 'x'], [-238, 148, 'z'], [236, -140, 'z']];

const within = (r: Rect, x: number, z: number, margin: number): boolean =>
  x > r.x0 - margin && x < r.x1 + margin && z > r.z0 - margin && z < r.z1 + margin;

function segmentDistance({ a, b }: Segment, x: number, z: number): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

const BUILT: readonly Rect[] = [YARD, KILN, SLUICE, MARKET, FANS, CRADLE].map((d) => d.footprint);

function free(x: number, z: number): boolean {
  return (
    !BUILT.some((r) => within(r, x, z, 3)) &&
    !within(HULK, x, z, 4) &&
    !CAUSEWAYS.some((s) => segmentDistance(s, x, z) < 11.5) &&
    !LANES.some((s) => segmentDistance(s, x, z) < 9.5) &&
    !GALLERIES.some((s) => segmentDistance(s, x, z) < 8.5) &&
    !TRENCHES.some((t) => t.legs.some((r) => within(r, x, z, 6.5))) &&
    !STATIONS.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 10)
  );
}

export function mound(p: Plot, x: number, z: number, axis: 'x' | 'z', length: number): void {
  const half = length / 2;
  const top = 2.6;
  if (axis === 'x') {
    p.ramp(x - half, z - 7, x + half, z - 1, 0, top, 'z+', 'salt');
    p.box(x - half, 0, z - 1, x + half, top, z + 1, 'salt');
    p.ramp(x - half, z + 1, x + half, z + 7, 0, top, 'z-', 'salt');
    p.block(x - half / 2, z, 2.4, 1.1, 0.8, 'ceramic', top);
    p.block(x + half / 2, z, 0.8, 1.6, 1.6, 'ceramic', top);
  } else {
    p.ramp(x - 7, z - half, x - 1, z + half, 0, top, 'x+', 'salt');
    p.box(x - 1, 0, z - half, x + 1, top, z + half, 'salt');
    p.ramp(x + 1, z - half, x + 7, z + half, 0, top, 'x-', 'salt');
    p.block(x, z - half / 2, 0.8, 1.1, 2.4, 'ceramic', top);
    p.block(x, z + half / 2, 1.6, 1.6, 0.8, 'ceramic', top);
  }
}

/** Five pairs of standing ribs either side of a fallen keel. */
export function wreck(p: Plot, x: number, z: number, axis: 'x' | 'z'): void {
  const alongX = axis === 'x';
  const at = (u: number, v: number): [number, number] => (alongX ? [x + u, z + v] : [x + v, z + u]);
  for (let i = -2; i <= 2; i++) {
    const height = 6.5 - Math.abs(i) * 1.1;
    for (const side of [-1, 1]) {
      const [px, pz] = at(i * 7, side * 5);
      p.block(px, pz, 0.9, height, 0.9, 'rust', 0, SLICK);
      const [bx, bz] = at(i * 7, side * 3.6);
      p.panel(bx, height + 0.3, bz, alongX ? 0.6 : 3.4, 0.5, alongX ? 3.4 : 0.6, 'rust');
    }
  }
  p.block(x, z, alongX ? 20 : 1.4, 1.2, alongX ? 1.4 : 20, 'steel');
}

export function piece(p: Plot, rng: Rng, x: number, z: number): void {
  const kind = rng.int(9);
  const axis = rng.chance(0.5) ? 'x' : 'z';
  const yaw = rng.range(0, Math.PI);
  switch (kind) {
    case 0:
    case 1:
      p.boulder(x, z, yaw, rng.range(1.2, 2));
      break;
    case 2:
      p.container(x, z, axis, rng.pick(['rust', 'teal', 'steel'] as const), rng.chance(0.25) ? 1.4 : 2.6);
      break;
    case 3:
      p.pipeRun(x, z, axis, rng.range(5, 9), rng.range(0.6, 0.85));
      break;
    case 4:
      // A broken corner of wall.
      p.lowWall(x, z, 5, 'x', 'ceramic', 0, 1.1);
      p.lowWall(x + 2.75, z + 2.25, 4, 'z', 'ceramic', 0, 2.2);
      break;
    case 5:
      // A salt husk with a step up: low high ground.
      p.block(x, z, 4, 2.4, 3.4, 'ceramic');
      p.block(x - 2.6, z, 1.2, 1.2, 2, 'salt');
      break;
    case 6:
      p.obox(x, 0.6, z, rng.range(3.5, 6), 1.2, 1.2, yaw, 'salt');
      p.obox(x, 1.6, z, 1.6, 0.8, 1.1, yaw, 'ceramic');
      break;
    case 7:
      // Dumped freight.
      p.block(x, z, 1.6, 1.5, 1.6, 'crate');
      p.block(x + (axis === 'x' ? 1.7 : 0), z + (axis === 'z' ? 1.7 : 0), 1.3, 1, 1.3, 'crate');
      break;
    default:
      p.block(x, z, 1.8, 1.2, 1.8, 'steel');
      p.sail(x, 1.2, z, rng.range(6, 13), yaw, rng.chance(0.6) ? 'saffron' : 'cloth');
  }
}

/**
 * Lay the mounds, wrecks and loose pieces, and return where the loose pieces went. A wider map
 * can `omit` what would fall under its own districts and routes (hx and hz are half-sizes): an
 * omitted piece still takes its turn of the random numbers, so every other piece stays put.
 */
export function scatter(p: Plot, omit: (x: number, z: number, hx: number, hz: number) => boolean = () => false): Point[] {
  const sink = new Plot(new MapBuilder('omitted', 'omitted', { min: vec(), max: vec() }), p.ox, p.oz, []);
  for (const [x, z, axis, length] of MOUNDS) {
    if (!omit(x, z, axis === 'x' ? length / 2 : 7, axis === 'z' ? length / 2 : 7)) mound(p, x, z, axis, length);
  }
  for (const [x, z, axis] of WRECKS) {
    if (!omit(x, z, axis === 'x' ? 15 : 5, axis === 'z' ? 15 : 5)) wreck(p, x, z, axis);
  }
  const taken = (x: number, z: number): boolean =>
    MOUNDS.some(([mx, mz, axis, length]) => Math.abs(x - mx) < (axis === 'x' ? length / 2 : 7) + 4 && Math.abs(z - mz) < (axis === 'z' ? length / 2 : 7) + 4) ||
    WRECKS.some(([wx, wz, axis]) => Math.abs(x - wx) < (axis === 'x' ? 18 : 9) && Math.abs(z - wz) < (axis === 'z' ? 18 : 9));

  // Random places kept apart from one another: an even spread with no rows in it.
  const rng = new Rng(SEED);
  const placed: [number, number][] = [];
  for (let i = 0; i < TRIES; i++) {
    const x = rng.range(-LIMIT, LIMIT);
    const z = rng.range(-LIMIT, LIMIT);
    if (!free(x, z) || taken(x, z) || placed.some(([px, pz]) => Math.abs(px - x) < SPACING && Math.hypot(px - x, pz - z) < SPACING)) continue;
    placed.push([x, z]);
    piece(omit(x, z, 3.5, 3.5) ? sink : p, rng, x, z);
  }
  return placed;
}

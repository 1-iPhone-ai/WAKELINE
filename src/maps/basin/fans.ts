/**
 * Salt Fans: a long ridge of packed salt with open slopes on both sides, a cut through its
 * middle under a bridge, and slow fans turning on masts above. Long sight lines, little cover.
 */
import { arch, door, slit } from './kit';
import type { Plot } from './kit';

const SIDES = [-1, 1] as const;
const TOP = 6;
/** Half-length of the ridge, half-width of its crest, and where the slopes meet the floor. */
const LENGTH = 34;
const CREST = 5;
const FOOT = 19;

/** Height of the slope surface at x. */
const slope = (x: number): number => (TOP * (FOOT - Math.abs(x))) / (FOOT - CREST);

export function fans(p: Plot): void {
  ridge(p);
  cover(p);
  terrace(p);
  bunkers(p);
  loot(p);
  skyline(p);
}

function ridge(p: Plot): void {
  for (const z of SIDES) {
    p.box(-CREST, 0, z * 3.5, CREST, TOP, z * LENGTH, 'salt');
    p.ramp(-FOOT, z * 3.5, -CREST, z * LENGTH, 0, TOP, 'x+', 'salt');
    p.ramp(CREST, z * 3.5, FOOT, z * LENGTH, 0, TOP, 'x-', 'salt');
  }
  // The bridge over the cut, and a door that closes its eastern mouth.
  p.box(-CREST, TOP - 0.4, -3.5, CREST, TOP, 3.5, 'deck');
  p.wall('z', 4.6, -3.5, 3.5, 0, 3, [door(0, 1.8)], 'steel');
}

/** A block set into a slope: it stands proud of the surface by about a metre. */
function slopeBlock(p: Plot, x: number, z: number, mat: 'ceramic' | 'rust' | 'concrete'): void {
  const uphill = Math.abs(x) - 0.6;
  p.box(x - 0.6, 0, z - 1.3, x + 0.6, slope(uphill) + 1, z + 1.3, mat);
}

/** Sparse cover: blocks up the slopes, low walls and fan housings on the crest and the flats. */
function cover(p: Plot): void {
  for (const s of SIDES) {
    slopeBlock(p, s * 14.5, -26, 'ceramic');
    slopeBlock(p, s * 9, -15, 'concrete');
    slopeBlock(p, s * 13.5, -8, 'rust');
    slopeBlock(p, s * 11, 9, 'ceramic');
    slopeBlock(p, s * 15, 19, 'concrete');
    slopeBlock(p, s * 9.5, 28, 'ceramic');
    // Fan housings and parapet stubs along the crest.
    p.pipe(0, TOP + 1.1, s * 22, 1.5, 2.2, 'y', 'steel');
    p.block(s * 4.4, s * 9, 0.6, 1.1, 5, 'ceramic', TOP);
    p.block(-s * 4.4, s * 30, 0.6, 1.1, 4, 'ceramic', TOP);
    p.block(s * 2, s * 14, 2.6, 1.1, 0.6, 'ceramic', TOP);
    p.lowWall(s * 2, s * 42, 5, 'x', 'ceramic');
    p.lowWall(s * 24, s * 30, 4, 'z', 'ceramic');
    p.boulder(s * 14, s * 42, s * 0.7, 1.6);
    p.block(s * 25, -s * 3, 1, 1.2, 4, 'concrete');
  }
}

/** A flat-topped spur to the east, with a ramp at each end. */
function terrace(p: Plot): void {
  p.box(26, 0, -12, 38, 3, 12, 'salt');
  p.ramp(30, -21, 34, -12, 0, 3, 'z+', 'deck');
  p.ramp(30, 12, 34, 21, 0, 3, 'z-', 'deck');
  p.lowWall(27, 0, 6, 'z', 'ceramic', 3);
  p.lowWall(34, -6, 4, 'x', 'ceramic', 3);
  p.lowWall(34, 6, 4, 'x', 'ceramic', 3);
  p.block(36, 0, 2.4, 2, 2.4, 'rust', 3);
}

/** Two salt bunkers west of the ridge, each with a step up to its roof. */
function bunkers(p: Plot): void {
  p.house(-37, -21, -27, -9, 2.9, { e: [door(-15)], w: [arch(-15)], n: [slit(-32)], s: [slit(-32)] }, 'concrete');
  p.house(-37, 9, -27, 21, 2.9, { e: [arch(15)], w: [door(15)], n: [slit(-32)], s: [slit(-32)] }, 'concrete');
  p.block(-32, -15, 3, 1.1, 1, 'crate');
  p.block(-32, 15, 3, 1.1, 1, 'crate');
  p.block(-25.7, -10, 1.6, 1.3, 1.6, 'crate');
  p.block(-25.7, 10, 1.6, 1.3, 1.6, 'crate');
}

function loot(p: Plot): void {
  p.loot(0, -29, TOP);
  p.loot(0, 26, TOP);
  p.loot(0, 0, TOP);
  p.loot(-1, 1.5);
  p.loot(-30, -17);
  p.loot(-30, 17);
  p.loot(32, -1, 3);
  p.loot(35, -9, 3);
  p.loot(1, -39);
  p.loot(-1, 39);
  p.loot(-23, 0);
  p.loot(23, -28);
  p.loot(23, 28);
  p.crate(-34.5, -18);
  p.crate(-34.5, 18);
  p.crate(31, 8, 3);
  p.crate(0, -16, TOP);
}

/** Fans on tall masts: the district's silhouette. */
function skyline(p: Plot): void {
  const masts: readonly [number, number, number, number][] = [[0, -22, TOP + 2.2, 12], [0, 22, TOP + 2.2, 12], [28, -36, 0, 10], [-28, 38, 0, 10]];
  for (const [x, z, base, size] of masts) {
    if (base === 0) p.block(x, z, 2, 1.2, 2, 'steel');
    const hub = base + size * 0.75;
    p.panel(x, (base + hub) / 2, z, 0.5, hub - base, 0.5, 'steel');
    p.drum(x, hub, z, 1.2, 1.2, 'saffron');
    p.vane(x + 0.8, hub, z, size, Math.PI / 2);
  }
  p.banner(-CREST - 0.1, 4.6, 0, 4, 2, Math.PI / 2, 'saffron');
  p.sail(-40, 0, 0, 12, 0.2);
  p.sail(42, 0, -26, 10, 2.9);
  for (const z of SIDES) p.lamp(0, TOP + 0.4, z * 3.6, 0.3, 'teal');
}

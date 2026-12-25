/**
 * Dry Market: close interiors. A domed hall split into stall aisles, shops around it with three
 * metre alleys between them, and the roofs above for anyone who wants the angle.
 */
import { SLICK, arch, door, slit } from './kit';
import type { Plot } from './kit';

const SIDES = [-1, 1] as const;

export function market(p: Plot): void {
  hall(p);
  stalls(p);
  shops(p);
  squares(p);
  loot(p);
  skyline(p);
}

function hall(p: Plot): void {
  // The walls stop under the roof slabs: two faces in one plane flicker.
  p.house(-16, -12, 16, 12, 4, {
    n: [door(-9), arch(0), door(9)],
    s: [door(-9), arch(0), door(9)],
    w: [door(-5), door(6)],
    e: [door(-6), door(5)],
  }, 'ceramic', null);
  // The roof, open in the middle over the skylight.
  p.box(-16, 4, -12, 16, 4.3, -3, 'roof');
  p.box(-16, 4, 3, 16, 4.3, 12, 'roof');
  p.box(-16, 4, -3, -3, 4.3, 3, 'roof');
  p.box(3, 4, -3, 16, 4.3, 3, 'roof');
  for (const s of SIDES) {
    p.wall('z', s * 5.5, -11.6, 11.6, 0, 3.2, [arch(-7), door(0), arch(7)], 'concrete');
    // Ramps up the ends of the hall, parapets to fight behind, and the two lesser domes.
    p.ramp(s * 16, -2.2, s * 24, 1.2, 0, 4.3, s < 0 ? 'x+' : 'x-', 'deck');
    p.box(s * 15.7, 4.3, -12, s * 16, 5.2, -5, 'tile', SLICK);
    p.box(s * 15.7, 4.3, 4, s * 16, 5.2, 12, 'tile', SLICK);
    p.block(s * 7, -11.85, 6, 0.9, 0.3, 'tile', 4.3, SLICK);
    p.block(s * 7, 11.85, 6, 0.9, 0.3, 'tile', 4.3, SLICK);
    p.pipe(s * 10.5, 4.85, s * 6.5, 1.6, 1.1, 'y', 'tile', SLICK);
  }
}

/** Counters and crates in the aisles. */
function stalls(p: Plot): void {
  for (const s of SIDES) {
    for (const z of [-7.6, 1.4]) p.block(s * 11.5, z, 3, 1.1, 0.8, 'rust');
    p.block(s * 14.4, 9.6, 1.6, 1.1, 1.6, 'crate');
    p.block(s * 7.2, -9.6, 1.4, 2.1, 1.4, 'crate');
    p.block(0, s * 8, 5, 1.1, 0.8, 'rust');
    p.banner(s * 11, 2.7, 0, 5, 0.9, Math.PI / 2, s < 0 ? 'saffron' : 'ceramic');
  }
}

/** Six shops in two rows and four at the ends, with crates that step up to their roofs. */
function shops(p: Plot): void {
  for (const [x, i] of [[-15, 0], [0, 1], [15, 2]] as const) {
    p.house(x - 4, -24, x + 4, -16, 3, { s: [door(x - 1)], n: [arch(x + 1.5)], w: i === 1 ? [slit(-20)] : [], e: i === 0 ? [slit(-20)] : [] }, i === 1 ? 'concrete' : 'ceramic');
    p.house(x - 4, 16, x + 4, 24, 3, { n: [door(x + 1)], s: [arch(x - 1.5)], e: i === 1 ? [slit(20)] : [], w: i === 2 ? [slit(20)] : [] }, i === 1 ? 'ceramic' : 'concrete');
    p.block(x + 2, -21.5, 2.2, 1.1, 0.8, 'crate');
    p.block(x - 2, 21.5, 2.2, 1.1, 0.8, 'crate');
  }
  for (const s of SIDES) {
    for (const z of SIDES) {
      const cx = s * 29.5;
      p.house(cx - 3.5, z * 12 - 4, cx + 3.5, z * 12 + 4, 3, {
        ...(s < 0 ? { e: [door(z * 12)], w: [arch(z * 13)] } : { w: [door(z * 12)], e: [arch(z * 13)] }),
        ...(z < 0 ? { n: [slit(cx)] } : { s: [slit(cx)] }),
      }, 'concrete');
    }
    p.block(s * 6.5, -20, 1.2, 1.2, 1.2, 'crate');
    p.block(s * 8.5, 20, 1.2, 1.2, 1.2, 'crate');
    p.block(s * 29.5, 0, 1.3, 1.2, 1.3, 'crate');
  }
}

/** A stall square to the north and a dry cistern to the south. */
function squares(p: Plot): void {
  for (const s of SIDES) {
    p.block(s * 7, -31, 4, 1.1, 1.2, 'rust');
    p.block(s * 18, -34, 1.6, 1.6, 4, 'crate');
    p.block(s * 26, -26, 3, 2.4, 3, 'ceramic');
    p.lowWall(s * 9, 31, 5, 'z', 'tile');
    p.block(s * 24, 32, 3, 2.4, 2, 'teal');
    p.block(s * 34, 24, 2, 1.1, 5, 'concrete');
    p.block(s * 35, -24, 2.4, 1.4, 2.4, 'crate');
    for (const x of [-10, 10]) p.block(x + s * 2.4, -31.2, 0.25, 2.6, 0.25, 'steel', 0, SLICK);
  }
  p.pipe(0, 0.5, 31, 2.8, 1, 'y', 'tile');
  p.block(0, 31, 0.6, 3.4, 0.6, 'steel', 1, SLICK);
  for (const x of [-10, 10]) p.banner(x, 2.95, -31.2, 6, 0.6, 0, 'saffron');
}

/** Domes over the hall, awnings over the alleys and pennant masts at the corners. */
function skyline(p: Plot): void {
  p.drum(0, 4.6, -8, 8, 0.6, 'teal');
  p.drum(0, 5.5, -8, 6.8, 1.4, 'ceramic');
  p.drum(0, 6.6, -8, 4.8, 0.9, 'ceramic');
  p.drum(0, 7.4, -8, 2.6, 0.7, 'ceramic');
  p.drum(0, 8.9, -8, 0.3, 2.4, 'steel');
  p.lamp(0, 10.3, -8, 0.5, 'saffron');
  for (const s of SIDES) {
    p.drum(s * 10.5, 5.7, s * 6.5, 2.4, 0.6, 'ceramic');
    p.drum(s * 10.5, 6.2, s * 6.5, 1.4, 0.4, 'ceramic');
    for (const x of [-9, 9]) p.panel(x, 2.8, s * 14, 5, 0.08, 3.4, s < 0 ? 'saffron' : 'cloth', x < 0 ? 0.1 : -0.1);
    p.sail(s * 22.5, 0, -28, 14, s < 0 ? 0.3 : 2.8);
    p.sail(s * 21, 0, 27, 12, s < 0 ? -0.4 : -2.7);
    for (const x of [-22.5, -21]) p.lamp(s * -x, 3, 0, 0.3, 'teal');
  }
}

function loot(p: Plot): void {
  p.loot(-11, -3.5);
  p.loot(11, 4);
  p.loot(0, -4);
  p.loot(0, 4.5);
  p.loot(-10, 7.5, 4.3);
  p.loot(10, -7.5, 4.3);
  p.loot(-15, -20);
  p.loot(0, -20);
  p.loot(15, -20);
  p.loot(-15, 20);
  p.loot(15, 20);
  p.loot(-29.5, -12);
  p.loot(29.5, 12);
  p.loot(0, -28.5);
  p.crate(-11, 8);
  p.crate(11, -9.8);
  p.crate(0, 19);
  p.crate(-29.5, 12);
}

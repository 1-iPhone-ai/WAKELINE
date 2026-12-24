/**
 * Brine Tanks: an evaporator farm. Four great round tanks, joined top to top by sloping pipe
 * bridges into a high ring, round a pump house; pipes, saddles and salt pans on the floor.
 */
import { SLICK, arch, door } from '../basin/kit';
import type { Plot } from '../basin/kit';

const SIDES = [-1, 1] as const;
/** The two taller tanks, and the two lower ones. */
const HIGH = 4.2;
const LOW = 3.2;

export function tanks(p: Plot): void {
  drums(p);
  bridges(p);
  pumpHouse(p);
  floor(p);
  loot(p);
  skyline(p);
}

/** x, z, radius, height. */
const TANKS: readonly (readonly [number, number, number, number])[] = [
  [-24, -22, 7, HIGH],
  [22, -24, 6, LOW],
  [24, 20, 7.5, HIGH],
  [-22, 22, 6, LOW],
];

function drums(p: Plot): void {
  for (const [x, z, r, h] of TANKS) {
    p.pipe(x, h / 2, z, r, h, 'y', 'ceramic');
    p.drum(x, h - 0.35, z, r * 2 + 0.3, 0.3, 'teal');
  }
  // A ramp up the outer face of each.
  p.ramp(-38, -23.5, -31, -20.5, 0, HIGH, 'x+', 'deck');
  p.ramp(20.5, -37, 23.5, -30, 0, LOW, 'z+', 'deck');
  p.ramp(31.5, 18.5, 39, 21.5, 0, HIGH, 'x-', 'deck');
  p.ramp(-23.5, 28, -20.5, 35, 0, LOW, 'z-', 'deck');
  // Parapets on the outward side of each top.
  p.block(-24, -28.3, 6, 0.9, 0.4, 'steel', HIGH);
  p.block(27.3, -24, 0.4, 0.9, 5, 'steel', LOW);
  p.block(24, 26.7, 6, 0.9, 0.4, 'steel', HIGH);
  p.block(-27.3, 22, 0.4, 0.9, 5, 'steel', LOW);
  for (const [x, z, , h] of TANKS) p.block(x, z, 1.6, 1.2, 1.6, 'rust', h);
}

/** A high ring: each bridge climbs from a low tank to a tall one. */
function bridges(p: Plot): void {
  p.ramp(-17, -24, 16, -21, LOW, HIGH, 'x-', 'deck');
  p.ramp(21, -18, 24, 12.5, LOW, HIGH, 'z+', 'deck');
  p.ramp(-16, 20.5, 16.5, 23.5, LOW, HIGH, 'x+', 'deck');
  p.ramp(-24, -15, -21, 16, LOW, HIGH, 'z-', 'deck');
}

function pumpHouse(p: Plot): void {
  p.house(-7, -6, 7, 6, 3.4, { w: [door(0)], e: [door(0)], n: [arch(-3.5)], s: [arch(3.5)] }, 'concrete');
  p.ramp(2, -13, 5, -6, 0, 3.4, 'z+', 'deck');
  p.block(-3.5, 2.4, 2.6, 1.1, 1, 'rust');
  p.block(4, -2.4, 1.2, 1.1, 2.4, 'steel');
  for (const s of SIDES) p.box(s * 6.7, 3.4, -5.9, s * 7, 4.3, 0, 'ceramic', SLICK);
}

/** Low pipes to slide under, pipe runs for cover and shallow pans painted on the salt. */
function floor(p: Plot): void {
  for (const z of [-15.5, 15.5]) {
    p.pipe(0, 1.5, z, 0.25, 8, 'x', 'pipe', SLICK);
    for (const s of SIDES) p.block(s * 4.2, z, 0.3, 1.75, 0.3, 'steel', 0, SLICK);
  }
  p.pipeRun(-37, 4, 'z', 8, 0.8);
  p.pipeRun(36, -5, 'z', 8, 0.8);
  p.pipeRun(-7, 33, 'x', 7, 0.7);
  p.pipeRun(7, -34, 'x', 7, 0.7);
  for (const s of SIDES) {
    p.block(s * 12, s * 9, 2.4, 1.2, 1.6, 'crate');
    p.block(s * 34, s * 34, 3, 2.4, 3, 'ceramic');
    p.block(s * 34, s * -34, 2.2, 1.4, 2.2, 'crate');
    p.lowWall(s * 13, s * -2, 6, 'z', 'ceramic');
    p.lowWall(s * 30, s * -2, 5, 'z', 'concrete');
    p.lowWall(s * 9, s * 26, 5, 'x', 'concrete');
    for (const [x, z] of [[0, 30], [36, 8]] as const) {
      p.water(s * x, 0.03, s * z, 9, 6);
      p.paint(s * x, s * z, 10, 7, 'marker', 0, 0, 0.04);
    }
  }
}

function loot(p: Plot): void {
  p.loot(-24, -19, HIGH);
  p.loot(22, -21, LOW);
  p.loot(24, 23, HIGH);
  p.loot(-22, 25, LOW);
  p.loot(-3, -2);
  p.loot(3, 3);
  p.loot(0, 0, 3.4);
  p.loot(0, -28);
  p.loot(0, 28);
  p.loot(-35, -8);
  p.loot(35, 6);
  p.loot(-12, 11);
  p.loot(12, -11);
  p.loot(-33, 30);
  p.loot(33, -30);
  p.crate(0, -10);
  p.crate(-33, 14);
  p.crate(33, -14);
  p.crate(-21.5, -22, HIGH);
}

/** Tall flues over the pans and a wind rotor on each low tank. */
function skyline(p: Plot): void {
  for (const s of SIDES) {
    const [x, z] = s < 0 ? [-22, 22] : [22, -24];
    p.panel(x, LOW + 5, z, 0.45, 10, 0.45, 'steel');
    p.drum(x, LOW + 10, z, 1.2, 1.2, 'saffron');
    p.vane(x + 0.7, LOW + 10, z, 9, Math.PI / 2 + s * 0.3);
    p.drum(s * 30, 8, s * 38, 2.4, 16, 'rust');
    p.drum(s * 30, 15, s * 38, 2.7, 0.7, 'saffron');
    p.sail(s * -40, 0, s * 38, 11, s < 0 ? 0.6 : 2.5);
  }
}

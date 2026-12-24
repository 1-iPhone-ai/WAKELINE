/**
 * Blade Field: where the power fleet left its worn rotor blades. Long blades lie about as walls,
 * two hub decks stand on stilts with a cable between them, and a repair bay is sunk in the middle.
 */
import { SLICK, arch, door, slit } from '../basin/kit';
import type { Plot } from '../basin/kit';

const SIDES = [-1, 1] as const;
const NORTH = 4;
const SOUTH = 3;
const BAY = 2.2;

export function blades(p: Plot): void {
  decks(p);
  fallen(p);
  bay(p);
  sheds(p);
  loot(p);
  skyline(p);
}

/** A hub deck on four stilts, with a ramp up from two sides. */
function decks(p: Plot): void {
  p.box(-13, NORTH - 0.3, -34, -3, NORTH, -24, 'deck');
  p.ramp(-29, -31, -13, -27, 0, NORTH, 'x+', 'ceramic');
  p.ramp(-10, -24, -6, -16, 0, NORTH, 'z-', 'deck');
  p.box(10, SOUTH - 0.3, 18, 22, SOUTH, 30, 'deck');
  p.ramp(22, 22, 32, 26, 0, SOUTH, 'x-', 'ceramic');
  p.ramp(14, 10, 18, 18, 0, SOUTH, 'z+', 'deck');
  for (const [x0, z0, x1, z1, top] of [[-13, -34, -3, -24, NORTH], [10, 18, 22, 30, SOUTH]] as const) {
    for (const x of [x0 + 0.5, x1 - 0.5]) {
      for (const z of [z0 + 0.5, z1 - 0.5]) p.block(x, z, 0.6, top - 0.3, 0.6, 'steel');
    }
  }
  p.lowWall(-8, -33.75, 6, 'x', 'ceramic', NORTH);
  p.lowWall(-3.25, -28, 4, 'z', 'ceramic', NORTH);
  p.lowWall(16, 29.75, 6, 'x', 'ceramic', SOUTH);
  p.lowWall(10.25, 25, 4, 'z', 'ceramic', SOUTH);
  p.cable(-5, NORTH + 2.4, -26, 12, SOUTH + 2.4, 20);
}

/** Lying blades: tall ones to break sight, low ones to vault; a hub stands at each root. */
function fallen(p: Plot): void {
  const lay: readonly (readonly [number, number, number, number, number])[] = [
    // x, z, length, yaw, height
    [-26, -2, 22, 0.5, 2.4],
    [24, -8, 20, -0.7, 2.4],
    [-8, 30, 18, 0.15, 1.1],
    [33, -36, 14, 1.2, 2.4],
    [3, -16, 11, -0.2, 1.1],
    [-24, 35, 14, -1.1, 2.4],
  ];
  for (const [x, z, length, yaw, height] of lay) {
    p.obox(x, height / 2, z, length, height, 0.8, yaw, 'ceramic');
    // The root flange, at the west end of the blade.
    const rx = x - Math.cos(yaw) * (length / 2 + 0.9);
    const rz = z + Math.sin(yaw) * (length / 2 + 0.9);
    p.pipe(rx, 1.3, rz, 1.1, 2.6, 'y', 'steel');
    p.drum(rx, 2.75, rz, 1.4, 0.3, 'saffron');
  }
  p.pipe(-32, 1.2, -16, 2.2, 2.4, 'y', 'rust');
  p.pipe(30, 1, 10, 1.8, 2, 'y', 'rust');
}

/** A sunken repair bay: a ramp out at each end and a plate across it. */
function bay(p: Plot): void {
  p.pit(-6, -6, 10, 8, BAY);
  p.ramp(-6, -6, -1, -1, -BAY, 0, 'x-', 'concrete', SLICK);
  p.ramp(5, 3, 10, 8, -BAY, 0, 'x+', 'concrete', SLICK);
  p.box(0, -0.25, -6, 4, 0, 8, 'deck', SLICK);
  p.block(-3.5, 6, 2.6, 1.2, 1.4, 'crate', -BAY);
  p.block(7.5, -4.5, 2.6, 1.2, 1.4, 'crate', -BAY);
}

function sheds(p: Plot): void {
  p.house(-40, 10, -30, 22, 3.2, { e: [door(16)], s: [arch(-35)], n: [slit(-35)] }, 'concrete');
  p.house(26, -26, 36, -14, 3.2, { w: [door(-20)], s: [arch(31)], e: [slit(-20)] }, 'teal');
  p.block(-37, 16, 1.2, 1.1, 2.6, 'rust');
  p.block(33.5, -20, 1.2, 1.1, 2.6, 'rust');
  for (const s of SIDES) {
    p.block(s * 16, s * -4, 2.4, 1.2, 2.4, 'crate');
    p.lowWall(s * 32, s * 36, 6, 'x', 'concrete');
    p.lowWall(s * 39, s * -2, 6, 'z', 'concrete');
    p.boulder(s * 37, s * -38, s * 0.8, 1.6);
    p.lowWall(s * 13, s * 39, 5, 'x', 'ceramic');
  }
}

function loot(p: Plot): void {
  p.loot(-9, -28, NORTH);
  p.loot(16, 24, SOUTH);
  p.loot(-34, 16);
  p.loot(31, -20);
  p.loot(2, 1, -BAY);
  p.loot(3, 5, -BAY);
  p.loot(-26, -21);
  p.loot(-16, 24);
  p.loot(6, -34);
  p.loot(34, -3);
  p.loot(-3, 38);
  p.loot(16, -2);
  p.loot(-34, -34);
  p.loot(36, 33);
  p.loot(-16, 8);
  p.crate(-6, -31, NORTH);
  p.crate(-34, 19.5);
  p.crate(31, -16.5);
  p.crate(7.5, -1.5, -BAY);
}

/** Two rotors still turning on their masts, and one blade propped on end. */
function skyline(p: Plot): void {
  for (const s of SIDES) {
    const [x, z] = s < 0 ? [-32, -16] : [30, 10];
    p.panel(x, 9, z, 0.6, 13, 0.6, 'steel');
    p.drum(x, 15.6, z, 1.4, 1.4, 'saffron');
    p.vane(x + 0.9, 15.6, z, 13, Math.PI / 2 + s * 0.4);
    p.sail(s * 42, 0, s * 28, 11, s < 0 ? 0.3 : 2.8);
  }
  p.panel(-8, 14, -36, 1.2, 24, 0.5, 'ceramic', 0.2);
  p.lamp(-8, 26.4, -36, 0.5, 'saffron');
}

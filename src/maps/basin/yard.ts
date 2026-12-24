/**
 * Breakwater Yard: a generator yard that remixes the skirmish map. South to north: the glass
 * control room on stilts, the intake ramp and its pipe, the drainage gap, the turbine deck and
 * cargo winch, the upper walkway and the covered service tunnel.
 */
import { GLASS, SLICK, arch, door } from './kit';
import type { Plot } from './kit';

const SIDES = [-1, 1] as const;

export function yard(p: Plot): void {
  controlRoom(p);
  intake(p);
  drainage(p);
  turbines(p);
  winch(p);
  walkway(p);
  tunnel(p);
  flanks(p);
  loot(p);
  skyline(p);
}

/** Glass room at y = 4: ramps east and west, a balcony north (mantled from the intake head). */
function controlRoom(p: Plot): void {
  p.box(-7, 3.4, 26, 7, 4, 34, 'deck');
  p.box(-5, 3.4, 22, 5, 4, 26, 'deck');
  for (const s of SIDES) {
    p.block(s * 6.4, 26.4, 0.4, 3.4, 0.4, 'steel');
    p.block(s * 6.4, 33.6, 0.4, 3.4, 0.4, 'steel');
    p.ramp(s * 7, 28, s * 15, 31, 0, 4, s < 0 ? 'x+' : 'x-', 'deck');
    // North wall with the balcony door; a firing window each side.
    p.box(s * 0.8, 5, 26.1, s * 3, 6.4, 26.3, 'glass', GLASS);
    p.box(s * 4.6, 5, 26.1, s * 7, 6.4, 26.3, 'glass', GLASS);
    p.box(s * 6.7, 5, 26.4, s * 6.9, 6.4, 28.7, 'glass', GLASS);
    p.box(s * 6.7, 5, 30.3, s * 6.9, 6.4, 33.6, 'glass', GLASS);
  }
  p.wall('x', 26.2, -7, 7, 4, 5, [door(0)], 'ceramic');
  p.wall('z', -6.8, 26.4, 33.6, 4, 5, [door(29.5)], 'ceramic');
  p.wall('z', 6.8, 26.4, 33.6, 4, 5, [door(29.5)], 'ceramic');
  p.wall('x', 33.8, -7, 7, 4, 5, [], 'ceramic');
  p.box(-7, 5, 33.7, 7, 6.4, 33.9, 'glass', GLASS);
  p.box(-7.2, 6.4, 25.8, 7.2, 6.7, 34.2, 'roof', SLICK);
  p.box(-2, 4, 31.4, 2, 4.95, 32.2, 'steel');
  p.block(0, 29.5, 5, 2.2, 3, 'steel');
}

/** Intake head, the ramp north off it, and the pipe you slide under at its foot. */
function intake(p: Plot): void {
  p.box(-7, 0, 18, 7, 2.4, 22, 'deck');
  p.ramp(-3, 6, 3, 18, 0, 2.4, 'z+', 'deck');
  for (const s of SIDES) {
    p.ramp(s * 7, 19, s * 12, 22, 0, 2.4, s < 0 ? 'x+' : 'x-', 'deck');
    p.box(s * 3, 0, 6, s * 3.2, 0.9, 18, 'ceramic', SLICK);
    p.ramp(s * 3, 6, s * 3.2, 18, 0.9, 3.3, 'z+', 'ceramic', SLICK);
    // Glass screens either side of the ramp head: cover from the deck without blinding you.
    p.box(s * 3.2, 2.4, 18.1, s * 6.8, 4.4, 18.4, 'glass', GLASS);
    p.block(s * 3.8, 3.6, 0.3, 1.9, 0.4, 'steel', 0, SLICK);
  }
  p.pipe(0, 1.5, 3.6, 0.25, 7.6, 'x', 'pipe', SLICK);
}

/** A 4.6 m gap: jump it, use a footbridge, or take the ramps out of either end. */
function drainage(p: Plot): void {
  p.pit(-28, -8, 28, -3.4, 2.4);
  p.ramp(-28, -8, -21, -3.4, -2.4, 0, 'x-', 'concrete', SLICK);
  p.ramp(21, -8, 28, -3.4, -2.4, 0, 'x+', 'concrete', SLICK);
  for (const s of SIDES) {
    p.box(s * 15.8, -0.25, -8, s * 18.2, 0, -3.4, 'deck', SLICK);
    p.railing(s * 15.85, -8, s * 15.85, -3.4, 0);
    p.railing(s * 18.15, -8, s * 18.15, -3.4, 0);
  }
}

/** Two turbine housings and staggered generator blocks, with windbreaks on the flanks. */
function turbines(p: Plot): void {
  for (const s of SIDES) {
    p.pipe(s * 13, 1.4, -17, 2.4, 2.8, 'y', 'steel');
    p.block(s * 9.8, -17, 1.8, 1.2, 2, 'crate');
    p.block(s * 13, -17, 0.4, 5.8, 0.4, 'steel', 2.8, SLICK);
    p.block(s * 6.6, -11.5, 2.6, 1.1, 1, 'ceramic');
    p.block(s * 9, -23, 2.4, 1.1, 1, 'ceramic');
    p.block(s * 20, -13.5, 2.2, 2, 1.2, 'ceramic');
    p.box(s * 26, 0, -25, s * 26.6, 2.8, -15, 'ceramic');
  }
}

/** The cargo winch in open deck, with cover on its north and east faces only. */
function winch(p: Plot): void {
  p.box(1.4, 0, -17.6, 4.6, 0.9, -16.4, 'steel');
  p.box(1.4, 0.9, -17.5, 1.75, 2.1, -16.5, 'saffron');
  p.box(4.25, 0.9, -17.5, 4.6, 2.1, -16.5, 'saffron');
  p.pipe(3, 1.35, -17, 0.55, 2.5, 'x', 'rust');
  p.box(4.6, 0, -17.6, 5.4, 1.8, -15.2, 'rust');
  p.box(6.25, 0, -18.55, 6.55, 4.6, -18.25, 'steel', SLICK);
}

/** Catwalk at y = 3.2 over the north edge of the deck, a ramp up at each end. */
function walkway(p: Plot): void {
  p.box(-18, 3, -29, 18, 3.2, -26, 'deck');
  for (const s of SIDES) {
    p.ramp(s * 18, -29, s * 25, -26, 0, 3.2, s < 0 ? 'x+' : 'x-', 'deck');
    p.railing(s * 8, -26.05, s * 9.95, -26.05, 3.2);
    p.railing(s * 12.05, -26.05, s * 18, -26.05, 3.2);
    p.box(s * 10, 3.2, -26.4, s * 12, 4.3, -26, 'ceramic');
    p.block(s * 9, -26.3, 0.5, 3, 0.5, 'steel');
    p.block(s * 17.7, -26.3, 0.5, 3, 0.5, 'steel');
  }
  p.block(0, -26.3, 0.5, 3, 0.5, 'steel');
  p.box(-18, 3.2, -29.1, 18, 4.6, -29, 'glass', GLASS);
}

/** The covered east-west route, with doors and offset baffles so nothing sees straight through. */
function tunnel(p: Plot): void {
  p.box(-28, 3, -39, 28, 3.4, -33, 'concrete', SLICK);
  p.wall('x', -33.25, -28, 28, 0, 3, [door(-21.5, 1.8), arch(0), door(21.5, 1.8)], 'concrete');
  p.wall('x', -38.75, -28, 28, 0, 3, [arch(-14.5, 3), arch(14.5, 3)], 'concrete');
  for (const s of SIDES) {
    p.box(s * 7.2, 0, -38.5, s * 7.8, 3, -35.8, 'steel', SLICK);
    p.box(s * 17.5, 0, -36.2, s * 18.1, 3, -33.5, 'steel', SLICK);
    p.block(s * 9.6, -37.9, 1.2, 1.2, 1.2, 'crate');
    p.block(s * 5.6, -34.1, 1.2, 1.2, 1.2, 'crate');
    // A step up outside, onto the tunnel roof.
    p.block(s * 25, -32.3, 1.5, 1.45, 1.4, 'crate');
  }
}

/** Freight and blocks east and west, so no lane runs the length of the yard. */
function flanks(p: Plot): void {
  for (const s of SIDES) {
    p.container(s * 34, -12, 'z', s < 0 ? 'teal' : 'rust');
    p.container(s * 33, 8, 'x', 'rust');
    p.container(s * 36, 25, 'z', 'steel');
    p.block(s * 24, -1, 0.8, 2, 4.4, 'concrete');
    p.block(s * 20, 10, 2.2, 1.1, 2.2, 'crate');
    p.block(s * 20, 12, 2.2, 2.2, 1.6, 'crate');
    p.lowWall(s * 12, 8, 4.5, 'x', 'concrete');
    p.block(s * 27, 33, 2.4, 2.2, 2.4, 'ceramic');
    p.lowWall(s * 14, 37, 4, 'x');
    p.block(s * 38, -30, 2.2, 1.4, 2.2, 'crate');
  }
  p.block(0, 39, 3, 1.1, 1.4, 'ceramic');
}

function loot(p: Plot): void {
  p.loot(-4.6, 29.5, 4);
  p.loot(4.6, 29.5, 4);
  p.loot(-4.8, 29.5);
  p.loot(0, 20, 2.4);
  p.loot(7.6, -14.4);
  p.loot(-14.5, -27.5, 3.2);
  p.loot(14.5, -27.5, 3.2);
  p.loot(-11.6, -36);
  p.loot(11.6, -36);
  p.loot(-19, -20.5);
  p.loot(0, -5.7, -2.4);
  p.loot(30, 2);
  p.loot(-30, 2);
  p.loot(-28, 27);
  p.crate(-4.5, 32, 4);
  p.crate(23.5, -36.5);
  p.crate(-6, -20);
  p.crate(-30, 16);
  p.paint(0, -1.2, 44, 0.3, 'saffron');
  p.paint(0, 16, 0.4, 3, 'teal', 0, 2.4);
}

/** Turbine rotors, the winch crane, tunnel lamps and the control room's sail. */
function skyline(p: Plot): void {
  for (const s of SIDES) {
    p.vane(s * 13, 9.4, -17, 8, s * 0.35);
    p.drum(s * 13, 2.86, -17, 3.6, 0.12, 'teal');
    p.sail(s * 40, 0, -20, 13, s < 0 ? 0.3 : 2.8);
    p.sail(s * 7.6, 6.7, 33.6, 6, s < 0 ? 0.8 : 2.3);
  }
  p.panel(4.6, 5, -17.6, 4.8, 0.3, 0.35, 'saffron', 0.42);
  p.panel(3, 3.8, -17, 0.05, 2.1, 0.05, 'dark');
  p.roller(3, 4.9, -17, 0);
  for (let x = -24; x <= 24; x += 8) p.lamp(x, 2.9, -36, 0.3, 'marker');
  // A tall mast over the yard with its beacon.
  p.panel(-22, 11, -30, 0.5, 16, 0.5, 'steel');
  p.lamp(-22, 19.2, -30, 0.6, 'saffron');
}

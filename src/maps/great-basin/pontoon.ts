/**
 * Pontoon Reach: a floating dock left high and dry. Decks on legs joined by gangways, with room
 * to pass underneath; a dry channel through the middle and a beached tug at the south-east end.
 */
import { SLICK, arch, door, slit } from '../basin/kit';
import type { Plot } from '../basin/kit';

const DECK = 2.4;
const CHANNEL = 2.4;
const CABIN = 5.2;

/** x0, z0, x1, z1 of each pontoon. */
const PONTOONS: readonly (readonly [number, number, number, number])[] = [
  [-36, -30, -18, -14],
  [-8, -28, 12, -16],
  [18, -24, 36, -6],
  [-34, 12, -14, 28],
  [2, 14, 26, 30],
];

export function pontoon(p: Plot): void {
  decks(p);
  gangways(p);
  ramps(p);
  channel(p);
  tug(p);
  shacks(p);
  loot(p);
  skyline(p);
}

function decks(p: Plot): void {
  for (const [x0, z0, x1, z1] of PONTOONS) {
    p.box(x0, DECK - 0.3, z0, x1, DECK, z1, 'deck');
    for (const x of [x0 + 0.6, x1 - 0.6]) {
      for (const z of [z0 + 0.6, z1 - 0.6]) p.block(x, z, 0.5, DECK - 0.3, 0.5, 'steel', 0, SLICK);
    }
    // Freight under the deck: cover for whoever passes beneath.
    p.block((x0 + x1) / 2, (z0 + z1) / 2, 2.6, 1.2, 1.6, 'crate');
  }
  p.lowWall(-27, -29.75, 8, 'x', 'ceramic', DECK);
  p.lowWall(2, -27.75, 8, 'x', 'ceramic', DECK);
  p.lowWall(35.75, -15, 6, 'z', 'ceramic', DECK);
  p.lowWall(-33.75, 20, 6, 'z', 'ceramic', DECK);
  p.lowWall(8, 29.75, 7, 'x', 'ceramic', DECK);
  p.block(-24, -22, 1.6, 1.2, 1.6, 'teal', DECK);
  p.block(-2, -20, 2.4, 1.2, 1.2, 'teal', DECK);
  p.block(24, -14, 1.6, 1.4, 3, 'teal', DECK);
  p.block(-20, 18, 2.6, 1.2, 1.4, 'teal', DECK);
  p.block(12, 18, 1.4, 1.4, 2.6, 'teal', DECK);
}

function gangways(p: Plot): void {
  const span = (x0: number, z0: number, x1: number, z1: number): void => {
    p.box(x0, DECK - 0.3, z0, x1, DECK, z1, 'deck');
    if (x1 - x0 > z1 - z0) {
      p.railing(x0, z0 + 0.05, x1, z0 + 0.05, DECK);
      p.railing(x0, z1 - 0.05, x1, z1 - 0.05, DECK);
    } else {
      p.railing(x0 + 0.05, z0, x0 + 0.05, z1, DECK);
      p.railing(x1 - 0.05, z0, x1 - 0.05, z1, DECK);
    }
  };
  span(-18, -24, -8, -21);
  span(12, -22, 18, -19);
  span(-14, 19, 2, 22);
  span(29, -6, 32, 4);
}

/** A ramp up to each end of the chain of decks, and one in the middle. */
function ramps(p: Plot): void {
  p.ramp(-43, -24, -36, -20, 0, DECK, 'x+', 'deck');
  p.ramp(36, -17, 43, -13, 0, DECK, 'x-', 'deck');
  p.ramp(0, -16, 4, -10, 0, DECK, 'z-', 'deck');
  p.ramp(-26, 28, -22, 35, 0, DECK, 'z-', 'deck');
  p.ramp(26, 20, 33, 24, 0, DECK, 'x-', 'deck');
}

/** The dry channel: ramps out at both ends, plates across and water in the bottom. */
function channel(p: Plot): void {
  p.pit(-40, -6, 22, 4, CHANNEL);
  p.ramp(-40, -6, -33, 4, -CHANNEL, 0, 'x-', 'concrete', SLICK);
  p.ramp(15, -6, 22, 4, -CHANNEL, 0, 'x+', 'concrete', SLICK);
  for (const x of [-24, -4]) {
    p.box(x, -0.25, -6, x + 4, 0, 4, 'deck', SLICK);
    p.railing(x + 0.05, -6, x + 0.05, 4, 0);
    p.railing(x + 3.95, -6, x + 3.95, 4, 0);
  }
  p.pipe(-14, -CHANNEL + 1.5, -1, 0.25, 10, 'z', 'pipe', SLICK);
  p.block(-29, 1.5, 3, 1.2, 2, 'crate', -CHANNEL);
  p.block(7, -3.5, 3, 1.2, 2, 'crate', -CHANNEL);
  p.water(-9, -CHANNEL + 0.02, -1, 40, 4);
}

/** The beached tug: a deck level with the pontoons and a wheelhouse roof above it. */
function tug(p: Plot): void {
  p.box(26, 0, 4, 44, DECK, 14, 'rust');
  p.ramp(38, 14, 42, 20, 0, DECK, 'z-', 'deck');
  p.house(29, 6, 36, 12, CABIN, { w: [door(9)], e: [slit(9)], n: [arch(32.5)] }, 'teal', 'roof', DECK);
  p.ramp(36, 6.5, 42, 9, DECK, CABIN, 'x-', 'deck');
  p.block(40, 12.5, 2.4, 1.2, 1.4, 'steel', DECK);
}

function shacks(p: Plot): void {
  p.house(16, 22, 24, 29, CABIN, { w: [door(25.5)], n: [arch(20)], e: [slit(25.5)] }, 'concrete', 'roof', DECK);
  // A ramp onto the shack roof and a high walk from there to the tug's wheelhouse.
  p.ramp(8, 27, 16, 29.4, DECK, CABIN, 'x+', 'deck');
  p.box(24, CABIN - 0.3, 22, 31, CABIN, 24, 'deck');
  p.box(29, CABIN - 0.3, 12, 31, CABIN, 22, 'deck');
  p.railing(24, 23.95, 30.95, 23.95, CABIN);
  p.railing(30.95, 12, 30.95, 23.95, CABIN);
  p.house(-44, 8, -37, 18, 3, { e: [door(13)], n: [slit(-40.5)] }, 'concrete');
  p.block(-8, 9, 3, 1.1, 1.4, 'crate');
  p.block(10, 8, 1.4, 2.2, 3, 'rust');
  p.block(-10, 33, 3, 1.1, 1.4, 'crate');
  p.block(12, -34, 6, 2.6, 2.4, 'teal');
  p.block(-22, -35, 3, 1.1, 1.4, 'crate');
  p.lowWall(34, 30, 6, 'x', 'concrete');
  p.lowWall(-38, 30, 6, 'x', 'concrete');
}

function loot(p: Plot): void {
  p.loot(-30, -18, DECK);
  p.loot(-22, -27, DECK);
  p.loot(-4, -24, DECK);
  p.loot(8, -19, DECK);
  p.loot(30, -20, DECK);
  p.loot(30, -10, DECK);
  p.loot(-28, 16, DECK);
  p.loot(-18, 24, DECK);
  p.loot(7, 26, DECK);
  p.loot(19, 24, DECK);
  p.loot(31, 8, DECK);
  p.loot(-30, -22);
  p.loot(-18, -1, -CHANNEL);
  p.loot(11, 0, -CHANNEL);
  p.loot(-6, 33);
  p.loot(-42, -10);
  p.crate(-24, -18, DECK);
  p.crate(22, -10, DECK);
  p.crate(10, 24, DECK);
  p.crate(-10, -1, -CHANNEL);
}

/** Mooring masts, the tug's funnel and a flag. */
function skyline(p: Plot): void {
  p.drum(33, CABIN + 2, 9, 1.8, 4, 'rust');
  p.drum(33, CABIN + 3.6, 9, 2, 0.6, 'saffron');
  for (const [x, z] of [[-42, -32], [6, -36], [40, -32], [-16, 34]] as const) {
    p.panel(x, 7, z, 0.4, 14, 0.4, 'steel');
    p.lamp(x, 14.3, z, 0.45, 'saffron');
    p.banner(x + 1.3, 12.4, z, 2.4, 1.4, 0, 'saffron');
  }
  p.sail(-44, 0, 36, 13, 0.4);
  p.sail(44, 0, 36, 10, 2.7);
}

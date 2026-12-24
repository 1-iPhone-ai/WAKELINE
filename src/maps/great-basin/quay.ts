/**
 * Gantry Quay: a container quay. Rows of freight make long alleys, ramps lead from one box to two
 * high, a crane catwalk crosses at the top level and a dry dock with footbridges lies to the east.
 */
import { SLICK, door, slit, arch } from '../basin/kit';
import type { Plot } from '../basin/kit';
import type { Material } from '../../world/brush';

const SIDES = [-1, 1] as const;
/** One freight box high, and two. */
const ONE = 2.6;
const TWO = 5.2;
const DEPTH = 2.4;
const WIDTH = 4.8;

export function quay(p: Plot): void {
  stacks(p);
  crane(p);
  dock(p);
  office(p);
  aprons(p);
  loot(p);
  skyline(p);
}

/** A run of freight along z, centred on x, one or two boxes high. */
function row(p: Plot, x: number, z0: number, z1: number, height: number, low: Material, high: Material): void {
  p.box(x - WIDTH / 2, 0, z0, x + WIDTH / 2, ONE, z1, low);
  if (height > ONE) p.box(x - WIDTH / 2, ONE, z0, x + WIDTH / 2, height, z1, high);
}

/** Two rows with a nine-metre alley between them. A ramp leads up to each roof from its end. */
function stacks(p: Plot): void {
  row(p, -30, -32, -20, ONE, 'rust', 'teal');
  row(p, -30, -14, -2, TWO, 'teal', 'rust');
  row(p, -30, -2, 8, ONE, 'steel', 'teal');
  row(p, -30, 16, 28, ONE, 'rust', 'teal');
  row(p, -16, -30, -18, ONE, 'teal', 'rust');
  row(p, -16, -18, -6, TWO, 'rust', 'steel');
  row(p, -16, 0, 12, ONE, 'steel', 'rust');
  row(p, -16, 18, 30, ONE, 'teal', 'rust');
  // Ground to one high.
  p.ramp(-31.2, -37, -28.8, -32, 0, ONE, 'z+', 'deck');
  p.ramp(-31.2, 28, -28.8, 33, 0, ONE, 'z-', 'deck');
  p.ramp(-31.2, 8, -28.8, 13.5, 0, ONE, 'z-', 'deck');
  p.ramp(-17.2, -35, -14.8, -30, 0, ONE, 'z+', 'deck');
  p.ramp(-17.2, 12, -14.8, 17, 0, ONE, 'z-', 'deck');
  // One high to two, on half of the lower box.
  p.ramp(-30, -2, -27.6, 3.5, ONE, TWO, 'z-', 'deck');
  p.ramp(-18.4, -23.5, -16, -18, ONE, TWO, 'z+', 'deck');
}

/** The catwalk crosses the quay at two boxes high; legs and beams make the gantry overhead. */
function crane(p: Plot): void {
  p.box(-13.6, TWO - 0.3, -12, 20, TWO, -9, 'deck');
  p.ramp(20, -12, 28.5, -9, 0, TWO, 'x-', 'deck');
  p.railing(-13.55, -11.95, 19.5, -11.95, TWO);
  p.railing(-13.55, -9.05, 19.5, -9.05, TWO);
  for (const x of [-8, 14]) {
    for (const z of [-16, -5]) p.block(x, z, 0.9, 12, 0.9, 'saffron', 0, SLICK);
    p.panel(x, 12.4, -10.5, 1, 1, 12, 'saffron');
  }
  p.panel(3, 13.2, -10.5, 30, 0.7, 0.7, 'steel');
  p.panel(8, 10.5, -10.5, 0.12, 4.6, 0.12, 'dark');
  p.panel(8, 8, -10.5, 3, 0.4, 2, 'rust');
  p.cable(18, TWO + 2.5, -10, 24, 2.8, 24);
  p.block(24, 24, 0.6, 3.1, 0.6, 'steel', 0, SLICK);
}

/** A dry dock to the east: ramps out at both ends, two footbridges and pipes to slide under. */
function dock(p: Plot): void {
  p.pit(30, -34, 40, 30, DEPTH);
  p.ramp(30, -34, 40, -27, -DEPTH, 0, 'z-', 'concrete', SLICK);
  p.ramp(30, 23, 40, 30, -DEPTH, 0, 'z+', 'concrete', SLICK);
  for (const z of [-4, 12]) {
    p.box(30, -0.25, z, 40, 0, z + 2.5, 'deck', SLICK);
    p.railing(30, z + 0.05, 40, z + 0.05, 0);
    p.railing(30, z + 2.45, 40, z + 2.45, 0);
  }
  p.pipe(35, -DEPTH + 1.5, -15, 0.25, 10, 'x', 'pipe', SLICK);
  p.block(37.5, 5, 4, 1.2, 1.6, 'crate', -DEPTH);
  p.block(32.5, -22, 3, 1.2, 1.6, 'crate', -DEPTH);
  p.water(35, -DEPTH + 0.02, -10, 9, 10);
}

/** The dock office, with a ramp up to its roof. */
function office(p: Plot): void {
  p.house(16, 6, 24, 14, 3.2, { w: [door(10)], s: [arch(20)], n: [slit(19)] }, 'concrete');
  p.ramp(24, 8, 29.2, 10.5, 0, 3.2, 'x-', 'deck');
  p.block(17.6, 12.4, 1.6, 1.1, 1.4, 'rust');
}

/** Freight left about the open ends, and a line of it beyond the dock. */
function aprons(p: Plot): void {
  p.container(-2, 30, 'x', 'rust');
  p.container(10, 37, 'x', 'teal', 1.4);
  p.container(-24, 38, 'x', 'steel');
  p.container(2, -28, 'x', 'teal');
  p.container(16, -34, 'x', 'rust', 1.4);
  p.container(-4, 4, 'z', 'steel');
  p.container(6, 18, 'z', 'rust', 1.4);
  p.container(-40, -18, 'z', 'teal');
  p.container(-40, 10, 'z', 'rust');
  p.lowWall(8, -2, 5, 'x', 'concrete');
  p.lowWall(-4, -20, 5, 'z', 'concrete');
  p.block(22, -22, 2.2, 2.2, 2.2, 'crate');
  p.block(19.6, -22, 1.6, 1.1, 1.6, 'crate');
  for (const z of [-22, -2, 18]) p.lowWall(43, z, 6, 'z', 'ceramic');
  for (const x of [-23.6, -22.4]) p.chevron(x, -6, x < -23 ? 0 : Math.PI, 'saffron', 0.05);
  p.paint(-23, 0, 0.3, 60, 'saffron');
  for (const s of SIDES) p.paint(s * 41.2, 0, 0.3, 62, 'teal');
}

function loot(p: Plot): void {
  p.loot(-23, -26);
  p.loot(-23, 22);
  p.loot(-30, -26, ONE);
  p.loot(-30, -10, TWO);
  p.loot(-16, -14, TWO);
  p.loot(-16, 6, ONE);
  p.loot(3, -10.5, TWO);
  p.loot(20, 9);
  p.loot(19.5, 11.5, 3.2);
  p.loot(34, -18, -DEPTH);
  p.loot(35, 18, -DEPTH);
  p.loot(-38, 0);
  p.loot(0, 16);
  p.loot(6, -20);
  p.crate(-23, -6);
  p.crate(20, 11);
  p.crate(-30, -5, TWO);
  p.crate(33, 4, -DEPTH);
}

/** Crane booms and floodlight masts. */
function skyline(p: Plot): void {
  p.panel(14, 17, -16, 0.6, 10, 0.6, 'saffron');
  p.panel(4, 21.6, -16, 24, 0.6, 0.6, 'saffron', 0.06);
  p.panel(-6, 19, -16, 0.1, 5, 0.1, 'dark');
  p.lamp(14, 22.6, -16, 0.55, 'saffron');
  for (const s of SIDES) {
    p.panel(s * 40, 8, s * 36, 0.45, 16, 0.45, 'steel');
    p.lamp(s * 40, 16.3, s * 36, 0.5, 'marker');
    p.sail(s * 43, 0, s * -30, 11, s < 0 ? 0.4 : 2.7);
  }
}

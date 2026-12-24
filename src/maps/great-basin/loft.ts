/**
 * Sail Loft: two long sailmakers' halls with flat roofs, a bridge between them and annexes at the
 * sides; a drying court of tall frames and a sunken dye vat in the middle.
 */
import { SLICK, arch, door, slit } from '../basin/kit';
import type { Plot } from '../basin/kit';

const SIDES = [-1, 1] as const;
const ROOF = 5;
const VAT = 1.6;

export function loft(p: Plot): void {
  halls(p);
  roofs(p);
  annexes(p);
  court(p);
  yards(p);
  loot(p);
  skyline(p);
}

function halls(p: Plot): void {
  p.house(-30, -30, 30, -16, ROOF, {
    s: [arch(-20), door(-7), arch(7), door(20)],
    n: [door(-18), slit(-5), slit(5), door(18)],
    w: [door(-19)],
    e: [door(-23)],
  }, 'concrete');
  p.house(-30, 14, 30, 28, ROOF, {
    n: [arch(-20), door(-7), arch(7), door(20)],
    s: [door(-18), slit(-5), slit(5), door(18)],
    w: [door(21)],
    e: [door(18)],
  }, 'ceramic');
  // Each hall in three bays, with a wide opening from one to the next.
  for (const x of [-10, 10]) {
    p.wall('z', x, -29.6, -16.4, 0, ROOF - 0.3, [arch(-23, 3.2)], 'ceramic');
    p.wall('z', x, 14.4, 27.6, 0, ROOF - 0.3, [arch(21, 3.2)], 'concrete');
  }
  // Cutting tables.
  p.block(-20, -25.5, 4, 1.1, 1.2, 'crate');
  p.block(0, -20.5, 5, 1.1, 1, 'rust');
  p.block(20, -25.5, 4, 1.1, 1.2, 'crate');
  p.block(-20, 17.5, 4, 1.1, 1.2, 'crate');
  p.block(0, 18, 5, 1.1, 1, 'rust');
  p.block(20, 23.5, 4, 1.1, 1.2, 'crate');
}

/** A ramp to each roof, a bridge between them and low parapets along the outer edges. */
function roofs(p: Plot): void {
  p.ramp(-40, -28, -30, -24, 0, ROOF, 'x+', 'deck');
  p.ramp(30, 22, 40, 26, 0, ROOF, 'x-', 'deck');
  p.box(-1.5, ROOF - 0.3, -16, 1.5, ROOF, 14, 'deck');
  p.railing(-1.45, -16, -1.45, 14, ROOF);
  p.railing(1.45, -16, 1.45, 14, ROOF);
  for (const [z, inner] of [[-30, -29.7], [27.7, 28]] as const) {
    for (const [x0, x1] of [[-30, -14], [-7, 7], [14, 30]] as const) p.box(x0, ROOF, z, x1, ROOF + 0.9, inner, 'ceramic', SLICK);
  }
  p.block(-14, -20, 1.6, 1.1, 1.6, 'teal', ROOF);
  p.block(14, -23, 1.6, 1.4, 2.6, 'teal', ROOF);
  p.block(-14, 23, 1.6, 1.4, 2.6, 'teal', ROOF);
  p.block(14, 18, 1.6, 1.1, 1.6, 'teal', ROOF);
  // A line down from the north roof to the east side.
  p.cable(23, ROOF + 2.6, -18, 43, 2.6, -10);
  p.block(43, -10, 0.6, 2.9, 0.6, 'steel', 0, SLICK);
}

function annexes(p: Plot): void {
  p.house(-42, -6, -34, 6, 3, { e: [door(0)], w: [slit(0)], s: [arch(-38)] }, 'teal');
  p.house(34, -6, 42, 6, 3, { w: [door(0)], e: [slit(0)], n: [arch(38)] }, 'teal');
  for (const s of SIDES) p.block(s * 40, s * -2.6, 1.4, 1.1, 2.4, 'crate');
}

/** Drying frames hung with cloth, staggered so no line runs the length of the court, and the vat. */
function court(p: Plot): void {
  const frames: readonly (readonly [number, number, number])[] = [
    [-22, -13, -5], [-22, 3, 11], [-12, -8, 0], [-12, 6, 12], [12, -13, -6], [12, -1, 8], [22, -8, 0], [22, 4, 12],
  ];
  for (const [x, z0, z1] of frames) {
    p.box(x - 0.15, 0, z0, x + 0.15, 2.9, z1, 'cloth', SLICK);
    for (const z of [z0, z1]) p.block(x, z, 0.4, 3.2, 0.4, 'steel', 0, SLICK);
  }
  p.pit(-6, -8, 6, 0, VAT);
  p.ramp(-6, -8, -1, 0, -VAT, 0, 'x-', 'concrete', SLICK);
  p.ramp(1, -8, 6, 0, -VAT, 0, 'x+', 'concrete', SLICK);
  p.water(0, -VAT + 0.02, -4, 2, 8);
  p.lowWall(-7, 6, 5, 'x', 'concrete');
  p.lowWall(7, 9.5, 5, 'x', 'concrete');
  p.block(5.5, -12, 2.4, 1.2, 1.6, 'crate');
  p.block(-5.5, 11, 2.4, 1.2, 1.6, 'crate');
  for (const x of [-22, -12, 12, 22]) p.banner(x, 4.4, 1, 0.2, 2.2, 0, x % 4 === 0 ? 'saffron' : 'cloth');
}

/** Bales and carts outside the halls. */
function yards(p: Plot): void {
  for (const s of SIDES) {
    p.block(s * 12, -34, 3, 1.1, 1.4, 'crate');
    p.block(s * 26, -34.5, 2.2, 1.6, 2.2, 'rust');
    p.block(s * 12, 32.5, 3, 1.1, 1.4, 'crate');
    p.block(s * 26, 33, 2.2, 1.6, 2.2, 'rust');
    p.lowWall(s * 38, s * 15, 6, 'z', 'concrete');
    p.lowWall(s * 34, s * -15, 5, 'x', 'concrete');
    p.block(s * 42, s * 32, 2.4, 2.4, 2.4, 'ceramic');
  }
}

function loot(p: Plot): void {
  p.loot(-22, -21);
  p.loot(0, -26);
  p.loot(22, -21);
  p.loot(-22, 23);
  p.loot(0, 23);
  p.loot(22, 19);
  p.loot(-38, 1);
  p.loot(38, -1);
  p.loot(-12, -22, ROOF);
  p.loot(12, 21, ROOF);
  p.loot(0, -1, ROOF);
  p.loot(-17, 0);
  p.loot(0, -4, -VAT);
  p.loot(0, -34);
  p.loot(0, 33);
  p.loot(24, -24, ROOF);
  p.crate(-25, -20);
  p.crate(25, 24.5);
  p.crate(-38, 3.5);
  p.crate(17, 6);
}

/** Masts hung with finished sails: the district's silhouette. */
function skyline(p: Plot): void {
  for (const s of SIDES) {
    p.sail(s * 43, 0, s * 26, 17, s < 0 ? 0.3 : 2.8);
    p.sail(s * 32, 0, s * -36, 14, s < 0 ? 2.6 : 0.5);
    p.panel(s * 26, ROOF + 4.5, -16.2, 0.35, 9, 0.35, 'steel');
    p.banner(s * 26, ROOF + 6, -16.2, 4.5, 5, 0, 'saffron');
    p.panel(s * 26, ROOF + 3.5, 14.2, 0.35, 7, 0.35, 'steel');
    p.banner(s * 26, ROOF + 5, 14.2, 3.5, 4, 0, 'cloth');
  }
  p.lamp(0, ROOF + 0.9, -16, 0.3, 'teal');
}

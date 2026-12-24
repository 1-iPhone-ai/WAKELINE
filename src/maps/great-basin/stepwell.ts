/**
 * Stepwell: a stepped mound of old cistern masonry. A cross of passages runs through its lowest
 * tier, ramps wind up two more tiers to the top, and huts stand round the foot.
 */
import { SLICK, arch, door } from '../basin/kit';
import type { Plot } from '../basin/kit';

const SIDES = [-1, 1] as const;
const FIRST = 3;
const SECOND = 5.8;
const TOP = 8.2;
/** The passage ceiling. */
const CEILING = 2.6;

export function stepwell(p: Plot): void {
  tiers(p);
  ramps(p);
  parapets(p);
  huts(p);
  ground(p);
  loot(p);
  skyline(p);
}

function tiers(p: Plot): void {
  for (const sx of SIDES) {
    for (const sz of SIDES) p.box(sx * 2, 0, sz * 2, sx * 16, FIRST, sz * 16, 'concrete');
  }
  // Roofs over the four arms and the middle of the cross.
  p.box(-2, CEILING, -16, 2, FIRST, 16, 'roof');
  for (const s of SIDES) p.box(s * 2, CEILING, -2, s * 16, FIRST, 2, 'roof');
  p.box(-10, FIRST, -10, 10, SECOND, 10, 'ceramic');
  p.box(-4, SECOND, -4, 4, TOP, 4, 'tile');
}

/**
 * One ramp up each side of the foot, two to the second tier and two to the top. The upper ramps
 * run along a face and end on a landing level with the tier beside them.
 */
function ramps(p: Plot): void {
  p.ramp(-12, -23, -8, -16, 0, FIRST, 'z+', 'deck');
  p.ramp(8, 16, 12, 23, 0, FIRST, 'z-', 'deck');
  p.ramp(-23, 4, -16, 8, 0, FIRST, 'x+', 'deck');
  p.ramp(16, -8, 23, -4, 0, FIRST, 'x-', 'deck');
  p.ramp(10, -4, 13, 3, FIRST, SECOND, 'z-', 'deck');
  p.box(10, FIRST, -7, 13, SECOND, -4, 'deck');
  p.ramp(-13, -3, -10, 4, FIRST, SECOND, 'z+', 'deck');
  p.box(-13, FIRST, 4, -10, SECOND, 7, 'deck');
  p.ramp(-4, -6.6, 1, -4, SECOND, TOP, 'x+', 'deck');
  p.box(1, SECOND, -6.6, 3.6, TOP, -4, 'deck');
  p.ramp(-1, 4, 4, 6.6, SECOND, TOP, 'x-', 'deck');
  p.box(-3.6, SECOND, 4, -1, TOP, 6.6, 'deck');
}

function parapets(p: Plot): void {
  for (const s of SIDES) {
    p.block(s * -5, s * 15.75, 6, 0.9, 0.5, 'ceramic', FIRST);
    p.block(s * 15.75, s * 9, 0.5, 0.9, 6, 'ceramic', FIRST);
    p.block(s * 9.75, s * 7, 0.5, 0.9, 3.5, 'concrete', SECOND);
    p.block(s * 4, s * 9.75, 4, 0.9, 0.5, 'concrete', SECOND);
    p.block(s * 3.75, 0, 0.5, 0.9, 4, 'concrete', TOP);
    p.block(s * 13, s * 13, 1.4, 1.1, 1.4, 'crate', FIRST);
    // Jambs at the mouths of the passages, so a passage is a doorway and not a lane.
    p.block(s * 15.7, s * 1.45, 0.6, CEILING, 1.1, 'steel', 0, SLICK);
    p.block(s * -1.45, s * 15.7, 1.1, CEILING, 0.6, 'steel', 0, SLICK);
  }
  p.block(0.9, -0.9, 0.9, 1.1, 0.9, 'rust');
}

function huts(p: Plot): void {
  p.house(-40, -40, -30, -30, 3, { e: [door(-35)], s: [arch(-35)] }, 'concrete');
  p.house(30, -40, 40, -30, 3, { w: [door(-35)], s: [arch(35)] }, 'ceramic');
  p.house(-40, 30, -30, 40, 3, { e: [door(35)], n: [arch(-35)] }, 'ceramic');
  p.house(30, 30, 40, 40, 3, { w: [door(35)], n: [arch(35)] }, 'concrete');
}

function ground(p: Plot): void {
  for (const s of SIDES) {
    p.lowWall(s * 6, s * 30, 7, 'x', 'ceramic');
    p.lowWall(s * 30, s * -6, 7, 'z', 'ceramic');
    p.block(s * 20, s * 24, 3, 2.2, 2, 'ceramic');
    p.block(s * 24, s * -20, 2, 2.2, 3, 'ceramic');
    p.block(s * 16, s * 36, 2.4, 1.2, 2.4, 'crate');
    p.block(s * 36, s * -16, 2.4, 1.2, 2.4, 'crate');
    p.boulder(s * 36, s * 14, s * 0.7, 1.5);
    p.boulder(s * -14, s * 34, s * 2.1, 1.3);
    p.water(s * 24, 0.03, s * 36, 8, 5);
    p.paint(s * 24, s * 36, 9, 6, 'tile', 0, 0, 0.04);
  }
}

function loot(p: Plot): void {
  p.loot(0, 0);
  p.loot(-9, 0);
  p.loot(9, 0);
  p.loot(0, 9);
  p.loot(-13, -7, FIRST);
  p.loot(7, 13, FIRST);
  p.loot(7, -7, SECOND);
  p.loot(-7, 7, SECOND);
  p.loot(0, 0, TOP);
  p.loot(-35, -37);
  p.loot(35, -37);
  p.loot(-35, 37);
  p.loot(35, 37);
  p.loot(0, -27);
  p.loot(-27, 2);
  p.loot(27, -2);
  p.crate(13, -13, FIRST);
  p.crate(-13, 13, FIRST);
  p.crate(-35, -33);
  p.crate(35, 33);
}

/** A mast on the summit and pennants over the huts. */
function skyline(p: Plot): void {
  p.panel(0, TOP + 4.5, 2.6, 0.3, 9, 0.3, 'steel');
  p.banner(1.8, TOP + 7.6, 2.6, 3.4, 2, 0, 'saffron');
  p.lamp(0, TOP + 9.3, 2.6, 0.5, 'saffron');
  for (const s of SIDES) {
    p.sail(s * 41, 0, s * -22, 12, s < 0 ? 0.5 : 2.6);
    p.sail(s * 22, 0, s * 41, 10, s < 0 ? 2.2 : 0.9);
    p.lamp(s * 16.2, 2, s * 3, 0.3, 'teal');
  }
}

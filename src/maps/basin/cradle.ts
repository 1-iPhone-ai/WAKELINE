/**
 * Cradle: a salvage cradle hung between pylons, with platforms at three heights and cables
 * running up, down and across. The fast routes are overhead; the floor underneath is cover.
 */
import { SLICK, arch, door, slit } from './kit';
import type { Plot } from './kit';

const SIDES = [-1, 1] as const;
/** Deck heights: the hung cradle, the side platforms and the lookouts above them. */
const CRADLE = 3;
const LOW = 5;
const HIGH = 7.8;

export function cradle(p: Plot): void {
  platforms(p);
  hungDeck(p);
  cables(p);
  floor(p);
  loot(p);
  skyline(p);
}

/** Twin towers: ground ramps to the 5 m decks, and a ramp on to a 7.8 m lookout on each. */
function platforms(p: Plot): void {
  for (const s of SIDES) {
    p.box(s * 18, LOW - 0.3, -6, s * 30, LOW, 6, 'deck');
    for (const x of [18.5, 29.5]) {
      for (const z of [-5.5, 5.5]) p.block(s * x, z, 0.8, LOW - 0.3, 0.8, 'steel');
    }
    p.ramp(s * 22.5, -16, s * 25.5, -6, 0, LOW, 'z+', 'deck');
    p.ramp(s * 30, 1, s * 40, 4, 0, LOW, s < 0 ? 'x+' : 'x-', 'deck');
    p.box(s * 25, HIGH - 0.3, -6, s * 30, HIGH, -1, 'deck');
    for (const [x, z] of [[29.7, -5.7], [29.7, -1.3], [25.3, -1.3]] as const) p.block(s * x, z, 0.4, HIGH - 0.3 - LOW, 0.4, 'steel', LOW);
    p.ramp(s * 19, -6, s * 25, -3.8, LOW, HIGH, s < 0 ? 'x-' : 'x+', 'deck');
    p.lowWall(s * 24, 5.7, 6, 'x', 'ceramic', LOW);
    p.lowWall(s * 29.7, -2.5, 3, 'z', 'ceramic', LOW);
    p.lowWall(s * 29.8, -3.5, 3, 'z', 'ceramic', HIGH);
    p.block(s * 26, 1, 1.6, 1.1, 1.6, 'crate', LOW);
  }
}

/** The cradle itself, low and central, with a ramp at each end. */
function hungDeck(p: Plot): void {
  p.box(-8, CRADLE - 0.3, -6, 8, CRADLE, 6, 'rust');
  p.ramp(-2, -12, 2, -6, 0, CRADLE, 'z+', 'deck');
  p.ramp(-2, 6, 2, 12, 0, CRADLE, 'z-', 'deck');
  for (const s of SIDES) {
    p.block(s * 7.6, -3.4, 0.5, 1.1, 4.4, 'steel', CRADLE);
    p.block(s * 7.6, 3.4, 0.5, 1.1, 4.4, 'steel', CRADLE);
    p.block(s * 2.6, 0, 0.7, 1.4, 2.2, 'ceramic', CRADLE);
  }
}

function cables(p: Plot): void {
  p.cable(-19, 7.4, 4, 19, 7.4, 4);
  p.cable(-26, 10.1, -3, 26, 10.1, -3);
  p.cable(-28, 2.6, 28, -28, 10.4, -2);
  p.cable(28, 2.6, -28, 28, 11, -4);
  p.cable(5, 5.6, 4, 5, 2.5, 28);
  // Anchor posts at the ground ends.
  p.block(-28, 29, 0.6, 2.9, 0.6, 'steel', 0, SLICK);
  p.block(28, -29, 0.6, 2.9, 0.6, 'steel', 0, SLICK);
  p.block(5, 29, 0.6, 2.8, 0.6, 'steel', 0, SLICK);
}

/** Winch sheds, pipes to slide under and freight on the floor. */
function floor(p: Plot): void {
  p.house(10, 10, 16, 20, 3, { w: [door(14)], n: [arch(13)], s: [slit(13)], e: [slit(15)] }, 'concrete');
  p.house(-16, -20, -10, -10, 3, { e: [door(-14)], s: [arch(-13)], n: [slit(-13)], w: [slit(-15)] }, 'concrete');
  p.block(13, 17, 2.4, 1.1, 1, 'rust');
  p.block(-13, -17, 2.4, 1.1, 1, 'rust');
  for (const s of SIDES) {
    p.block(s * 12, -s * 14, 3, 2, 3, 'rust');
    p.block(s * 34, s * 17, 2.4, 2.4, 6, 'teal');
    p.block(s * 20, s * 27, 4, 1.3, 2.4, 'crate');
    p.lowWall(s * 36, -s * 14, 6, 'z', 'concrete');
    p.lowWall(s * 5, s * 34, 7, 'x', 'ceramic');
    p.lowWall(s * 15, s * 3, 4, 'z', 'ceramic');
    p.block(s * 25, -s * 36, 3, 2.6, 3, 'concrete');
    p.boulder(s * 40, s * 32, s * 0.9, 1.5);
  }
  p.pipe(-12, 1.5, 17, 0.25, 8, 'x', 'pipe', SLICK);
  p.pipe(12, 1.5, -20, 0.25, 8, 'x', 'pipe', SLICK);
  // The posts stop just short of the pipes' flat tops, so the two never share a plane.
  for (const [x, z] of [[-16, 17], [-8, 17], [8, -20], [16, -20]] as const) p.block(x, z, 0.3, 1.74, 0.3, 'steel', 0, SLICK);
}

function loot(p: Plot): void {
  p.loot(-21.5, 2.5, LOW);
  p.loot(21.5, 2.5, LOW);
  p.loot(-27.5, -3.5, HIGH);
  p.loot(27.5, -3.5, HIGH);
  p.loot(0, -2.5, CRADLE);
  p.loot(-5, 2.5, CRADLE);
  p.loot(-24, 0);
  p.loot(24, 0);
  p.loot(-13, -13);
  p.loot(13, 13);
  p.loot(0, 23);
  p.loot(0, -25);
  p.loot(-35, -11);
  p.loot(35, 11);
  p.crate(-21.5, -0.5, LOW);
  p.crate(22.5, -0.5, LOW);
  p.crate(4.5, -2.5, CRADLE);
  p.crate(-13, -15);
}

/** Two braced pylons a side holding the frame the cradle hangs from. */
function skyline(p: Plot): void {
  for (const s of SIDES) {
    for (const z of [-7.5, 7.5]) {
      p.block(s * 34, z, 2, 6, 2, 'steel', 0, SLICK);
      p.panel(s * 34, 17, z, 1.1, 22, 1.1, 'steel');
      p.panel(s * 34, 29, z, 0.5, 2.4, 0.5, 'saffron');
      p.lamp(s * 34, 30.6, z, 0.5, 'saffron');
      for (const y of [11, 19, 26]) p.panel(s * 34, y, 0, 0.35, 0.35, 15, 'steel');
    }
    // Frame beams and the hangers down to the cradle.
    p.panel(0, 26, s * 7.5, 68, 0.7, 0.7, 'steel');
    for (const x of [-7.6, 7.6]) p.panel(x, 14.5, s * 5.6, 0.14, 23, 0.14, 'dark');
    // A centimetre above the underside of the cross beams it runs through.
    p.panel(0, 25.91, s * 5.6, 17, 0.25, 0.25, 'dark');
    p.sail(s * 40, 0, -s * 30, 13, s < 0 ? 0.6 : 2.5);
  }
  for (const x of [-20, 0, 20]) p.panel(x, 26, 0, 0.45, 0.45, 15, 'steel');
  p.banner(0, 23.5, 7.5, 6, 4, 0, 'saffron');
}

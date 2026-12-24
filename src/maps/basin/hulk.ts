/**
 * The Hulk: a grounded survey barge at the middle of the basin. A walkable deck with three ramps
 * up, a passage under its waist and a wheelhouse, and the tallest mast on the salt.
 */
import { SLICK, door, slit } from './kit';
import type { Plot } from './kit';

const SIDES = [-1, 1] as const;
const DECK = 3.2;

export function hulk(p: Plot): void {
  for (const s of SIDES) {
    p.box(s * 3, 0, -6, s * 14, DECK, 6, 'rust');
    p.ramp(s * 14, -2, s * 21, 2, 0, DECK, s < 0 ? 'x+' : 'x-', 'deck');
  }
  p.box(-3, DECK - 0.3, -6, 3, DECK, 6, 'deck');
  p.ramp(6, 6, 9, 13, 0, DECK, 'z-', 'deck');
  p.house(-13, -6, -8, -1, 6.1, { e: [door(-3.5, 1.4)], s: [slit(-10.5)], n: [slit(-10.5)] }, 'steel', 'roof', DECK);
  // Deck fittings for cover.
  p.block(8, -4.5, 3, 1.1, 0.8, 'teal', DECK);
  p.block(11.5, 2.5, 1.4, 1.4, 1.4, 'crate', DECK);
  p.block(1.5, 2, 1, 1.1, 2.6, 'steel', DECK);
  p.block(-6, 3.5, 2.6, 1.1, 0.8, 'teal', DECK);
  p.block(-10, 3, 1.4, 1.4, 1.4, 'crate', DECK);
  p.box(-14, DECK, -6, -13.7, DECK + 0.9, -2, 'rust', SLICK);
  p.box(13.7, DECK, -6, 14, DECK + 0.9, -2, 'rust', SLICK);
  // Spilled cargo round the hull.
  for (const s of SIDES) {
    p.block(s * 9, s * -10.5, 3, 1.2, 2, 'crate');
    p.block(s * 17, s * 9, 2.4, 2.2, 2.4, 'teal');
    p.boulder(s * 19, s * -10, s * 0.6, 1.4);
    p.sail(s * 2, 0, s * -14, 10, s < 0 ? 0.4 : 2.7);
  }
  // Cover between the two southern wake lanes.
  p.block(3, 26, 2.4, 1.2, 2, 'crate');
  p.lowWall(-3, 24, 4, 'x', 'rust');
  p.panel(-10.5, 12, -3.5, 0.4, 12, 0.4, 'steel');
  p.sail(-10.5, 6.1, -3.5, 13, -0.5);
  p.lamp(-10.5, 19.4, -3.5, 0.6, 'saffron');
}

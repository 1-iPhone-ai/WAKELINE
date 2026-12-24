/**
 * Kiln Row: three lines of fired-clay houses with staggered roofs, linked by roof bridges and
 * jumpable gaps over 10 m streets, under tall brick stacks.
 */
import { SLICK, arch, door, slit } from './kit';
import type { Plot } from './kit';

const SIDES = [-1, 1] as const;
/** House footprints: x of each row, z of each house, roof height. */
const ROWS = [-22, 0, 22] as const;
const SPANS = [[-20, -9], [-6, 5], [8, 19]] as const;
const TOPS = [[3.3, 4.4, 3.3], [4.4, 5.5, 4.4], [3.3, 4.4, 3.3]] as const;
const HALF_WIDTH = 6;

export function kiln(p: Plot): void {
  houses(p);
  roofLinks(p);
  yards(p);
  streets(p);
  loot(p);
  skyline(p);
}

function houses(p: Plot): void {
  ROWS.forEach((x, i) => {
    SPANS.forEach(([z0, z1], k) => {
      const mid = (z0 + z1) / 2;
      const top = TOPS[i]![k]!;
      const even = (i + k) % 2 === 0;
      // A door onto each street, or an open arch; a firing slit toward the alley.
      p.house(x - HALF_WIDTH, z0, x + HALF_WIDTH, z1, top, {
        w: [even ? door(mid) : arch(mid)],
        e: [even ? arch(mid + 1.5) : door(mid - 1)],
        ...(k === 1 ? { n: [door(x + 2)] } : { n: k === 0 ? [] : [slit(x - 2)], s: k === 2 ? [] : [slit(x + 2)] }),
      }, i === 1 ? 'ceramic' : 'concrete');
      // A counter or oven inside: cover that never blocks a doorway.
      p.block(x + (even ? -2.4 : 2.4), mid + (k === 1 ? 2.6 : -2.4), 2.6, 1.1, 0.9, 'rust');
    });
  });
}

/** Ramps up from the ground, bridges over the alleys within rows and across the streets. */
function roofLinks(p: Plot): void {
  for (const s of SIDES) {
    const x = s * 22;
    p.ramp(x - 1.2, -27, x + 1.2, -20, 0, 3.3, 'z+', 'deck');
    p.ramp(x - 1.2, 19, x + 1.2, 26, 0, 3.3, 'z-', 'deck');
    p.ramp(s * 20.8, -9, s * 23.2, -6, 3.3, 4.4, 'z+', 'deck');
    p.ramp(s * 20.8, 5, s * 23.2, 8, 3.3, 4.4, 'z-', 'deck');
    // Bridge from the side row's tall roof up to the middle one.
    p.ramp(s * 6, -2.2, s * 16, 0.2, 4.4, 5.5, s < 0 ? 'x+' : 'x-', 'deck');
  }
  p.ramp(-1.2, -29, 1.2, -20, 0, 4.4, 'z+', 'deck');
  p.ramp(-1.2, 19, 1.2, 28, 0, 4.4, 'z-', 'deck');
  p.ramp(-3.8, -9, -1.4, -6, 4.4, 5.5, 'z+', 'deck');
  p.ramp(1.4, 5, 3.8, 8, 4.4, 5.5, 'z-', 'deck');
  // Parapets give the roofs cover without closing the jumps.
  for (const s of SIDES) {
    p.box(s * 5.7, 5.5, -5.9, s * 6, 6.4, -3, 'ceramic', SLICK);
    p.box(s * 5.7, 5.5, 1.8, s * 6, 6.4, 4.9, 'ceramic', SLICK);
    p.box(s * 27.7, 4.4, -6, s * 28, 5.3, 5, 'concrete', SLICK);
    p.box(s * 27.7, 3.3, -15, s * 28, 4.2, -10, 'concrete', SLICK);
    p.box(s * 27.7, 3.3, 10, s * 28, 4.2, 16, 'concrete', SLICK);
    p.block(s * 2.8, -17, 1.6, 1.1, 1.6, 'ceramic', 4.4);
    p.block(s * 2.8, 16, 1.6, 1.1, 1.6, 'ceramic', 4.4);
  }
}

/** Kiln yards north and south, brick stores east and west. */
function yards(p: Plot): void {
  p.pipe(-13, 1.8, -34, 3, 3.6, 'y', 'rust', SLICK);
  p.pipe(13, 1.8, 34, 3, 3.6, 'y', 'rust', SLICK);
  p.block(-9.2, -34, 1.6, 1.6, 1.6, 'crate');
  p.block(9.2, 34, 1.6, 1.6, 1.6, 'crate');
  p.lowWall(13, -34, 6, 'x', 'ceramic');
  p.lowWall(-13, 34, 6, 'x', 'ceramic');
  p.block(24, -36, 3, 2.2, 3, 'concrete');
  p.block(-24, 36, 3, 2.2, 3, 'concrete');
  for (const s of SIDES) {
    p.block(s * 35, -20, 3, 2.4, 6, 'ceramic');
    p.lowWall(s * 33, -6, 6, 'z', 'concrete');
    p.block(s * 36, 12, 4, 1.2, 3, 'crate');
    p.block(s * 34, 28, 3, 2.6, 3, 'teal');
  }
}

/** Carts at the edges of the two streets, clear of the doors: the middle stays open to slide. */
function streets(p: Plot): void {
  for (const s of SIDES) {
    p.block(s * 15.2, -7.5, 1.4, 1.1, 2.4, 'crate');
    p.block(s * 7, 6.5, 1.2, 1.1, 2.4, 'rust');
    p.block(s * 15.2, 22, 1.4, 1.6, 1.6, 'crate');
    p.block(s * 6.8, -22.5, 1, 1.1, 2, 'crate');
    p.paint(s * 11, 0, 0.3, 60, 'teal');
    for (const z of [-24, 24]) p.chevron(s * 11, z, z < 0 ? Math.PI : 0, 'saffron', 0.05);
  }
}

function loot(p: Plot): void {
  p.loot(-20, -14.5);
  p.loot(-22, 13.5);
  p.loot(22, -14.5);
  p.loot(22, 13.5);
  p.loot(0, -15);
  p.loot(-1, -0.5);
  p.loot(0, 0, 5.5);
  p.loot(-22, 0, 4.4);
  p.loot(22, -1, 4.4);
  p.loot(-6, -33.5);
  p.loot(6, 33.5);
  p.loot(33, 0);
  p.loot(-33, 3);
  p.crate(2.8, -13.5);
  p.crate(-20, -3);
  p.crate(20, -12);
  p.crate(0, 13.5, 4.4);
}

/** Brick stacks and banded flues: the district's silhouette. */
function skyline(p: Plot): void {
  const stacks: readonly [number, number, number][] = [[-26.6, -17.6, 3.3], [26.6, 17.6, 3.3], [26.6, -17.6, 3.3], [-26.6, 17.6, 3.3]];
  stacks.forEach(([x, z, y], i) => {
    p.block(x, z, 1.6, 2.2, 1.6, 'rust', y);
    const h = 8 + (i % 2) * 3;
    p.drum(x, y + 2.2 + h / 2, z, 1.2, h, 'rust');
    p.drum(x, y + 2.2 + h - 1, z, 1.4, 0.6, 'saffron');
  });
  for (const [x, z] of [[-13, -34], [13, 34]] as const) {
    p.drum(x, 8, z, 2.6, 9, 'rust');
    p.drum(x, 11.6, z, 2.9, 0.8, 'saffron');
    p.drum(x, 16, z, 1.8, 7, 'dark');
  }
  p.sail(-36, 0, -28, 11, 0.5);
  p.sail(36, 0, 30, 11, 2.6);
}

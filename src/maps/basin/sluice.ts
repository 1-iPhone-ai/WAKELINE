/**
 * Sluice Nine: a canal that bends through the pump works, crossed by footbridges and ducked
 * under by pipes, with three pump houses joined by a high gantry.
 */
import { SLICK, door, slit } from './kit';
import type { Plot } from './kit';

const SIDES = [-1, 1] as const;
const DEPTH = 2.4;
/** How far a footbridge's handrails run on past the lips of the canal. */
const BANK = 0.2;

export function sluice(p: Plot): void {
  canal(p);
  crossings(p);
  pumpHouses(p);
  banks(p);
  gates(p);
  loot(p);
  waterTower(p);
}

/** The bends: west arm, south along, east under the gantry, north, then out to the east. */
function canal(p: Plot): void {
  p.pit(-44, -16, -12, -10, DEPTH);
  p.pit(-18, -16, -12, 14, DEPTH);
  p.pit(-18, 8, 18, 14, DEPTH);
  p.pit(12, -24, 18, 14, DEPTH);
  p.pit(12, -24, 44, -18, DEPTH);
  // Full-width ramps out at both ends, narrow ones along a wall in the middle stretches.
  p.ramp(-44, -16, -37, -10, -DEPTH, 0, 'x-', 'concrete', SLICK);
  p.ramp(37, -24, 44, -18, -DEPTH, 0, 'x+', 'concrete', SLICK);
  p.ramp(-3.5, 12, 3.5, 14, -DEPTH, 0, 'x+', 'concrete', SLICK);
  p.ramp(-18, -4, -16, 3, -DEPTH, 0, 'z+', 'concrete', SLICK);
  p.ramp(16, -12, 18, -5, -DEPTH, 0, 'z-', 'concrete', SLICK);
  p.water(-30, -DEPTH + 0.02, -13, 14, 4);
  p.water(0, -DEPTH + 0.02, 10, 16, 3);
  p.water(28, -DEPTH + 0.02, -21, 14, 4);
}

/**
 * Footbridges over every arm, and low pipes to slide under down in the channel. A plank runs from
 * lip to lip: laid on over the banks it would share a plane with the floor there, and flicker.
 */
function crossings(p: Plot): void {
  const bridgeX = (x0: number, x1: number, z0: number, z1: number): void => {
    p.box(x0, -0.25, z0, x1, 0, z1, 'deck', SLICK);
    p.railing(x0 - BANK, z0 + 0.05, x1 + BANK, z0 + 0.05, 0);
    p.railing(x0 - BANK, z1 - 0.05, x1 + BANK, z1 - 0.05, 0);
  };
  const bridgeZ = (x0: number, x1: number, z0: number, z1: number): void => {
    p.box(x0, -0.25, z0, x1, 0, z1, 'deck', SLICK);
    p.railing(x0 + 0.05, z0 - BANK, x0 + 0.05, z1 + BANK, 0);
    p.railing(x1 - 0.05, z0 - BANK, x1 - 0.05, z1 + BANK, 0);
  };
  bridgeZ(-31, -28.5, -16, -10);
  bridgeX(-18, -12, 4, 6.4);
  bridgeZ(-9.5, -7, 8, 14);
  bridgeX(12, 18, 1, 3.4);
  bridgeZ(27, 29.5, -24, -18);
  const under = -DEPTH + 1.5;
  p.pipe(-22, under, -13, 0.25, 6, 'z', 'pipe', SLICK);
  p.pipe(9, under, 11, 0.25, 6, 'z', 'pipe', SLICK);
  p.pipe(22, under, -21, 0.25, 6, 'z', 'pipe', SLICK);
}

/** Two pump houses and a control hut with doors, roofs at 4 m and the gantry between them. */
function pumpHouses(p: Plot): void {
  for (const s of SIDES) {
    const [x0, x1] = s < 0 ? [-38, -24] : [24, 38];
    const inner = s < 0 ? { e: [door(3)], w: [slit(5)] } : { w: [door(3)], e: [slit(5)] };
    p.house(x0, -4, x1, 10, 4, { ...inner, s: [door(s * 31)], n: [slit(s * 34), slit(s * 28)] }, 'concrete');
    p.ramp(s * 38, 0, s * 45, 3, 0, 4, s < 0 ? 'x+' : 'x-', 'deck');
    // Pumps inside, and a low rim along the roof's far side.
    p.block(s * 33, 3, 2.2, 1.3, 2.2, 'rust');
    p.box(s * 24.3, 4, -4, s * 24, 4.9, -2.4, 'steel', SLICK);
    p.box(s * 24.3, 4, 0.6, s * 24, 4.9, 10, 'steel', SLICK);
  }
  p.house(-6, -12, 6, 2, 4, { n: [door(0)], s: [door(0)], w: [slit(-5)], e: [slit(-5)] }, 'ceramic');
  p.block(0, -5, 3.2, 1.1, 1.4, 'steel');
  p.ramp(2.5, -20, 5.5, -12, 0, 4, 'z+', 'deck');
  p.box(-4, 4, -7, -2.4, 5.1, -5.4, 'ceramic');
  p.box(2.4, 4, -3, 4, 5.1, -1.4, 'ceramic');
  for (const s of SIDES) {
    p.box(s * 6, 3.7, -1.6, s * 24, 4, 0.4, 'deck');
    p.block(s * 9, -0.6, 0.4, 3.7, 0.4, 'steel');
    p.block(s * 21, -0.6, 0.4, 3.7, 0.4, 'steel');
    p.box(s * 12, 4, -1.6, s * 16, 5.1, -1.35, 'steel', SLICK);
  }
}

/** Sandbags, stores and a stranded barge along the banks. */
function banks(p: Plot): void {
  p.block(-8, -19, 3, 1.1, 1.2, 'crate');
  p.block(8, 20, 3, 1.1, 1.2, 'crate');
  p.block(-26, 18, 2.4, 2.4, 2.4, 'ceramic');
  p.block(26, -12, 2.4, 2.4, 2.4, 'ceramic');
  p.block(0, -28, 6, 2.6, 2.4, 'teal');
  p.block(-24, -26, 2.2, 1.4, 4, 'rust');
  p.block(32, 18, 2.2, 1.4, 4, 'rust');
  p.block(-40, -26, 2.4, 2, 2.4, 'concrete');
  p.block(40, 16, 2.4, 2, 2.4, 'concrete');
  // The barge: a gangplank up to its deck at the west end, crates to climb at the east.
  p.box(-14, 0, 26, 10, 1.9, 33, 'rust');
  p.box(-8, 1.9, 28, -2, 3.6, 31, 'teal');
  p.block(11, 28, 1.6, 1.1, 1.6, 'crate');
  p.ramp(-20, 28, -14, 31, 0, 1.9, 'x+', 'deck');
  for (const s of SIDES) {
    p.lowWall(s * 26, 31, 6, 'x', 'concrete');
    p.lowWall(s * 30, -34, 6, 'x', 'concrete');
    p.block(s * 42, 30, 2.6, 2.6, 2.6, 'steel');
    p.paint(s * 21, 0, 0.3, 18, 'saffron');
  }
}

/** Two gate frames straddling the canal: the district's silhouette. */
function gates(p: Plot): void {
  for (const x of [-33, 33]) {
    const z = x < 0 ? -13 : -21;
    for (const s of SIDES) {
      p.block(x, z + s * 4.5, 2, 7.4, 2, 'steel', 0, SLICK);
      p.panel(x, 9.8, z + s * 4.5, 1, 4.8, 1, 'steel');
      p.lamp(x, 12.6, z + s * 4.5, 0.45, 'saffron');
    }
    p.panel(x, 9, z, 1.4, 1.2, 10.6, 'steel');
    p.panel(x, 6.4, z, 0.3, 2.8, 6.4, 'saffron');
    p.panel(x, 11.6, z, 0.5, 0.5, 10.6, 'teal');
  }
}

/** A tank on stilts south-west of the works. */
function waterTower(p: Plot): void {
  for (const sx of SIDES) {
    for (const sz of SIDES) p.block(-32 + sx * 2.6, 28 + sz * 2.6, 0.5, 7, 0.5, 'steel', 0, SLICK);
  }
  p.drum(-32, 9.6, 28, 8, 5.2, 'ceramic');
  p.drum(-32, 12.4, 28, 8.6, 0.5, 'teal');
  p.drum(-32, 8, 28, 8.2, 0.6, 'saffron');
  p.drum(-32, 14, 28, 0.5, 3, 'steel');
  p.sail(38, 0, 36, 12, 3.4);
}

function loot(p: Plot): void {
  p.loot(-29, 1);
  p.loot(-35, 7);
  p.loot(29, 1);
  p.loot(35, 7);
  p.loot(0, -9);
  p.loot(-31, 5, 4);
  p.loot(31, 5, 4);
  p.loot(-14.4, -7.5, -DEPTH);
  p.loot(14.6, -3, -DEPTH);
  p.loot(0, -24);
  p.loot(-22, 22);
  p.loot(22, 22);
  p.loot(3, 29.5, 1.9);
  p.crate(-3.5, -9);
  p.crate(-35, -1);
  p.crate(35, -1);
  p.crate(7.5, 29.5, 1.9);
}

/**
 * Breakwater: an abandoned tidal generator yard on the floor of a dry ocean basin, 110 x 85 m.
 *
 *   z = -40  north gate (third-party entrance)
 *   z = -34  service tunnel, the covered east-west route
 *   z = -27  upper walkway looking down on the winch
 *   z = -17  turbine deck and cargo winch
 *   z =  -6  drainage channel: slick lips, footbridges, stairs out at both ends
 *   z =  -1  pipe across the foot of the intake ramp
 *   z =   9  intake ramp and intake head
 *   z =  23  glass control room on stilts (two stair entrances, balcony, rear catwalk)
 *   z =  34  cable across the dry basin
 *
 * The team docks at x = +-50 sit behind blast walls, and the two halves mirror each other so that
 * swapping sides is fair. -Z is north. Core routes need no jump; the fast ones do.
 */
import { vec } from '../core/math';
import type { Material } from '../world/brush';
import { Flag, SOLID_ALL, SOLID_CLEAR } from '../world/brush';
import type { MapDef } from '../world/map';
import { MapBuilder } from '../world/map';

/** Cannot be grabbed, climbed or wall-kicked. */
const SLICK = SOLID_ALL | Flag.NoMantle;
/** Armoured glass and grating: you see through it, rounds do not. */
const GLASS = SOLID_CLEAR | Flag.NoMantle;

const SIDES = [-1, 1] as const;
const WEST_YAW = -Math.PI / 2;
const EAST_YAW = Math.PI / 2;

/** Salt-front centres the rules may pick from: all on the mirror line, on walkable ground. */
export const FRONT_CENTERS = [
  { x: 0, z: -14 },
  { x: 0, z: 4 },
  { x: 0, z: 20 },
] as const;

export function buildBreakwaterMap(): MapDef {
  const b = new MapBuilder('breakwater', 'Breakwater', { min: vec(-55, -8, -42.5), max: vec(55, 30, 42.5) }, -6);
  b.map.sky = { top: '#5a8db4', horizon: '#f2e9d9', fogNear: 100, fogFar: 440 };

  ground(b);
  perimeter(b);
  docks(b);
  channel(b);
  intake(b);
  controlRoom(b);
  cableBasin(b);
  turbineDeck(b);
  winch(b);
  walkway(b);
  serviceTunnel(b);
  northGate(b);
  yardCover(b);
  spawns(b);
  areas(b);
  links(b);
  dressing(b);
  return b.build();
}

/** Pearl salt floor with the channel and the cable basin cut out; their walls are slick. */
function ground(b: MapBuilder): void {
  const f = -3.5;
  b.box(-55, f, -42.5, 55, 0, -26, 'salt', SLICK);
  b.box(-55, f, -26, -24, 0, -8, 'salt', SLICK);
  b.box(24, f, -26, 55, 0, -8, 'salt', SLICK);
  b.box(-24, f, -26, 24, 0, -8, 'deck', SLICK);
  b.box(-55, f, -8, -30, 0, -3.4, 'salt', SLICK);
  b.box(30, f, -8, 55, 0, -3.4, 'salt', SLICK);
  b.box(-30, f, -8, 30, -2.4, -3.4, 'dark', SLICK);
  b.box(-55, f, -3.4, 55, 0, 31, 'salt', SLICK);
  b.box(-55, f, 31, -15, 0, 39, 'salt', SLICK);
  b.box(15, f, 31, 55, 0, 39, 'salt', SLICK);
  b.box(-55, f, 39, 55, 0, 42.5, 'salt', SLICK);
  b.box(-15, f, 31, 15, -2.6, 39, 'dark', SLICK);
}

function perimeter(b: MapBuilder): void {
  b.box(-55, 0, -42.5, -54, 7, 42.5, 'ceramic', SLICK);
  b.box(54, 0, -42.5, 55, 7, 42.5, 'ceramic', SLICK);
  b.box(-54, 0, -42.5, 54, 7, -41.5, 'ceramic', SLICK);
  b.box(-54, 0, 41.5, 54, 7, 42.5, 'ceramic', SLICK);
}

/** A blast wall across the dock mouth and two side walls; you leave past the side walls' ends. */
function docks(b: MapBuilder): void {
  for (const s of SIDES) {
    // Blast wall with a central doorway. The baffle behind it keeps the dock out of sight of the yard.
    b.box(s * 42, 0, -17, s * 43, 5, -3, 'steel', SLICK);
    b.box(s * 42, 0, 3, s * 43, 5, 17, 'steel', SLICK);
    b.box(s * 42, 3.4, -3, s * 43, 5, 3, 'steel', SLICK);
    b.box(s * 38, 0, -7, s * 39, 3.4, 7, 'ceramic', SLICK);
    // Say where the two ways out lead, straight ahead of the spawn.
    b.marker(s * 39.3, 2.1, -2.4, 'North: winch and walkway', '#53e0c4');
    b.marker(s * 39.3, 2.1, 2.4, 'South: control room', '#f2a63c');
    const out = s < 0 ? WEST_YAW : EAST_YAW;
    for (const x of [47.5, 45, 40.8]) chevron(b, s * x, 0, 0, out, 'teal');
    chevron(b, s * 40.5, 0, -3.5, 0, 'teal');
    chevron(b, s * 40.5, 0, 3.5, Math.PI, 'saffron');
    b.box(s * 45.5, 0, -10, s * 54, 5, -9, 'ceramic', SLICK);
    b.box(s * 45.5, 0, 9, s * 54, 5, 10, 'ceramic', SLICK);
    b.box(s * 52, 0, -2, s * 53.2, 1.1, 2, 'crate');
  }
}

/** The 4.6 m drainage gap: footbridges at x = +-17, stairs out at both ends. */
function channel(b: MapBuilder): void {
  for (const s of SIDES) {
    b.stairs(s * 24, -2.4, -8, s * 30, 0, -3.4, 'x+', 'concrete');
    b.box(s * 15.8, -0.25, -8, s * 18.2, 0, -3.4, 'deck', SLICK);
    b.railing(s * 15.85, -8, s * 15.85, -3.4, 0);
    b.railing(s * 18.15, -8, s * 18.15, -3.4, 0);
  }
}

/** Intake head, the ramp north off it, and the pipe you slide under at the bottom. */
function intake(b: MapBuilder): void {
  b.ramp(-3, 0, 2, 3, 2.4, 14, 'z+', 'deck');
  for (const s of SIDES) {
    b.box(s * 3, 0, 2, s * 3.1, 0.9, 14, 'ceramic', SLICK);
    b.ramp(Math.min(s * 3, s * 3.1), 0.9, 2, Math.max(s * 3, s * 3.1), 3.2, 14, 'z+', 'ceramic', SLICK);
  }
  b.box(-7, 0, 14, 7, 2.4, 18, 'deck');
  for (const s of SIDES) {
    b.stairs(s * 12, 0, 15, s * 7, 2.4, 18, 'x+', 'deck');
    sideWall(b, s * 12, s * 7, 2.4, 14.9, 15);
    sideWall(b, s * 12, s * 7, 2.4, 18, 18.1);
    // Glass screens either side of the ramp head: cover from the deck without blinding you.
    b.box(s * 1.2, 2.4, 14.1, s * 6.8, 4.4, 14.4, 'glass', GLASS);
    b.box(s * 3.6, 0, -0.8, s * 3.9, 1.9, -0.4, 'steel', SLICK);
  }
  // Clearance 1.25 m: crouch or slide under it.
  b.pipe(0, 1.5, -0.6, 0.25, 7.2, 'x', 'pipe', SLICK);
}

/** Glass control room at y = 4: stairs east and west, a balcony north, a catwalk south. */
function controlRoom(b: MapBuilder): void {
  const y = 4;
  const under = 3.5;
  b.box(-7, under, 20, 7, y, 27, 'deck');
  b.box(-5, under, 18, 5, y, 20, 'deck');
  for (const s of SIDES) {
    b.stairs(s * 15, 0, 22.5, s * 7, y, 24.5, 'x+', 'deck');
    sideWall(b, s * 15, s * 7, y, 22.4, 22.5);
    sideWall(b, s * 15, s * 7, y, 24.5, 24.6);
    b.box(s * 6.2, 0, 20.2, s * 6.6, under, 20.6, 'steel');
    b.box(s * 6.2, 0, 26.4, s * 6.6, under, 26.8, 'steel');

    // North wall: balcony door in the middle, one open firing window each side.
    b.box(s * 1, y, 20, s * 7, 5, 20.2, 'ceramic', SLICK);
    b.box(s * 1, 5, 20.05, s * 3.5, 6.4, 20.15, 'glass', GLASS);
    b.box(s * 5, 5, 20.05, s * 7, 6.4, 20.15, 'glass', GLASS);
    // Side wall with the stair entrance.
    b.box(s * 6.8, y, 20.2, s * 7, 5, 22.5, 'ceramic', SLICK);
    b.box(s * 6.85, 5, 20.2, s * 6.95, 6.4, 22.5, 'glass', GLASS);
    b.box(s * 6.8, y, 24.5, s * 7, 5, 27, 'ceramic', SLICK);
    b.box(s * 6.85, 5, 24.5, s * 6.95, 6.4, 27, 'glass', GLASS);
    b.box(s * 6.8, 6.4, 20, s * 7, 7, 27, 'steel', SLICK);
    // South wall with the rear door.
    b.box(s * 1.2, y, 26.8, s * 7, 5, 27, 'ceramic', SLICK);
    b.box(s * 1.2, 5, 26.85, s * 7, 6.4, 26.95, 'glass', GLASS);
  }
  b.box(-7, 6.4, 20, 7, 7, 20.2, 'steel', SLICK);
  b.box(-7, 6.4, 26.8, 7, 7, 27, 'steel', SLICK);
  b.box(-7.4, 7, 19.6, 7.4, 7.3, 27.4, 'roof', SLICK);
  b.box(-2, y, 23.4, 2, 4.95, 24.2, 'steel');
  // Pump housing in the undercroft.
  b.box(-2.5, 0, 21.5, 2.5, 2.2, 24.5, 'steel');
}

/** The high retreat: rear catwalk to two masts, joined by a cable over the dry basin. */
function cableBasin(b: MapBuilder): void {
  b.box(-1.5, 3.5, 27, 1.5, 4, 29.2, 'deck');
  b.box(-17, 3.5, 29.2, 17, 4, 31, 'deck');
  b.railing(-17, 30.95, 17, 30.95, 4);
  for (const s of SIDES) {
    b.railing(s * 1.5, 29.25, s * 17, 29.25, 4);
    b.railing(s * 1.45, 27.1, s * 1.45, 29.2, 4);
    b.box(s * 4, 0, 29.4, s * 4.4, 3.5, 29.8, 'steel');
    b.box(s * 12, 0, 29.4, s * 12.4, 3.5, 29.8, 'steel');
    // Mast base with stairs up from the outside.
    b.box(s * 17, 0, 29.2, s * 20, 4, 36, 'steel', SLICK);
    b.stairs(s * 28, 0, 32, s * 20, 4, 35, 'x+', 'deck');
    sideWall(b, s * 28, s * 20, 4, 31.9, 32);
    sideWall(b, s * 28, s * 20, 4, 35, 35.1);
    // Anchor post behind the cable end (it also catches a rider), and the sail pole.
    b.box(s * 19.25, 4, 33.9, s * 19.45, 6.3, 34.1, 'steel', SLICK);
    b.box(s * 19.6, 4, 29.3, s * 19.8, 7, 29.5, 'steel', SLICK);
  }
  b.ramp(-15, -2.6, 31, -9, 0, 39, 'x-', 'concrete');
  b.ramp(9, -2.6, 31, 15, 0, 39, 'x+', 'concrete');
  b.box(-3.5, -2.6, 33, -2, -1.5, 34.5, 'crate');
  b.box(2, -2.6, 36, 3.5, -1.5, 37.5, 'crate');
  b.cable(-18.5, 6.2, 34, 18.5, 6.2, 34);
}

/** Two turbine housings and staggered generator blocks. */
function turbineDeck(b: MapBuilder): void {
  for (const s of SIDES) {
    b.pipe(s * 12, 1.2, -17, 2, 2.4, 'y', 'steel');
    b.box(s * 12 - 0.2, 2.4, -17.2, s * 12 + 0.2, 4.8, -16.8, 'steel', SLICK);
    b.box(s * 5.8, 0, -12, s * 8.2, 1.1, -11, 'ceramic');
    b.box(s * 7.8, 0, -22.5, s * 10.2, 1.1, -21.5, 'ceramic');
    b.box(s * 17, 0, -13.5, s * 19, 2, -12.5, 'ceramic');
    // Windbreaks closing the deck's flanks.
    b.box(s * 24.4, 0, -25.6, s * 25, 2.8, -16, 'ceramic');
  }
}

/** The cargo winch: exposed in open deck, with cover on its north and east faces only. */
function winch(b: MapBuilder): void {
  b.box(1.4, 0, -17.6, 4.6, 0.9, -16.4, 'steel');
  b.box(1.4, 0.9, -17.5, 1.75, 2.1, -16.5, 'saffron');
  b.box(4.25, 0.9, -17.5, 4.6, 2.1, -16.5, 'saffron');
  b.pipe(3, 1.35, -17, 0.55, 2.5, 'x', 'rust');
  b.box(4.6, 0, -17.6, 5.4, 1.8, -15.2, 'rust');
  // Crane post.
  b.box(6.25, 0, -18.55, 6.55, 4.6, -18.25, 'steel', SLICK);
}

/** Catwalk at y = 3.2 over the north edge of the deck, stairs at both ends. */
function walkway(b: MapBuilder): void {
  // Tagged as a deck: a ping at its edge, rail or the air over it marks its floor.
  b.box(-18, 3, -29, 18, 3.2, -26, 'deck', SOLID_ALL, 'deck');
  for (const s of SIDES) {
    b.stairs(s * 24, 0, -29, s * 18, 3.2, -26, 'x+', 'deck');
    sideWall(b, s * 24, s * 18, 3.2, -26, -25.9);
    b.railing(s * 8, -26.05, s * 9.95, -26.05, 3.2);
    b.railing(s * 12.05, -26.05, s * 18, -26.05, 3.2);
    b.box(s * 10, 3.2, -26.2, s * 12, 4.3, -26, 'ceramic');
    b.box(s * 8.75, 0, -26.5, s * 9.25, 3, -26, 'steel');
    b.box(s * 17.5, 0, -26.5, s * 18, 3, -26, 'steel');
  }
  // The gaps at x = +-7 in the rail are the quick way down.
  b.railing(-6, -26.05, 6, -26.05, 3.2);
  b.box(-0.25, 0, -26.5, 0.25, 3, -26, 'steel');
  // Glass windscreen behind: no hopping from here onto the tunnel roof.
  b.box(-22, 3.2, -29.1, 22, 4.6, -29, 'glass', GLASS);
}

function serviceTunnel(b: MapBuilder): void {
  b.box(-28, 3, -37, 28, 3.4, -31, 'concrete', SLICK);
  for (const [x0, x1] of [[-28, -23], [-20, -1.6], [1.6, 20], [23, 28]] as const) b.box(x0, 0, -31.5, x1, 3, -31, 'concrete', SLICK);
  for (const [x0, x1] of [[-28, -16], [-13, 13], [16, 28]] as const) b.box(x0, 0, -37, x1, 3, -36.5, 'concrete', SLICK);
  for (const s of SIDES) {
    b.box(s * 9, 0, -36.5, s * 10.2, 1.2, -35.3, 'crate');
    b.box(s * 5, 0, -32.7, s * 6.2, 1.2, -31.5, 'crate');
    // Offset baffles: no straight shot down the tunnel.
    b.box(s * 7.2, 0, -36.5, s * 7.8, 3, -33.8, 'steel', SLICK);
    b.box(s * 17.5, 0, -34.2, s * 18.1, 3, -31.5, 'steel', SLICK);
  }
}

/** A walled gate alcove on the north edge: the third squad forms up here unseen. */
function northGate(b: MapBuilder): void {
  for (const s of SIDES) b.box(s * 5.5, 0, -41.5, s * 6, 3.2, -38.5, 'steel', SLICK);
}

/** Staggered cover across the two approach yards. */
function yardCover(b: MapBuilder): void {
  for (const s of SIDES) {
    b.box(s * 30, 0, -16, s * 33, 2.6, -10, 'rust');
    b.box(s * 26.4, 0, -1, s * 27, 2, 4, 'concrete');
    b.box(s * 12, 0, 1.5, s * 18, 1.1, 2.1, 'concrete');
    b.box(s * 19.4, 0, 6, s * 21, 1.1, 7.6, 'crate');
    b.box(s * 19.4, 0, 7.6, s * 21, 2, 9.2, 'crate');
    b.box(s * 34.5, 0, 5, s * 36, 4.5, 6.5, 'steel', SLICK);
    b.box(s * 28, 0, 18, s * 34, 2.6, 21, 'teal');
    b.box(s * 32, 0, -28, s * 38, 1.6, -25, 'steel');
    b.box(s * 36, 0, 24, s * 39, 2.2, 27, 'ceramic');
    b.box(s * 23, 0, 25, s * 25, 2, 27, 'concrete');
    b.box(s * 40, 0, -36, s * 41, 2.4, -31, 'concrete');
    // Staggered pieces that stop any one lane running the length of the yard.
    b.box(s * 33.2, 0, -7, s * 34.2, 2.4, 1, 'steel');
    b.box(s * 31, 0, 6.4, s * 32.2, 2.2, 8.4, 'crate');
    b.box(s * 27, 0, -9.4, s * 28.4, 2.2, -7.9, 'crate');
    b.box(s * 9, 0, 4.6, s * 10.4, 2, 7.2, 'crate');
    b.box(s * 9, 0, 19, s * 10.4, 2.2, 21, 'crate');
    b.box(s * 21.5, 0, 27.5, s * 23, 2.2, 30, 'crate');
    b.box(s * 18, 0, 36, s * 19, 2.4, 40, 'steel', SLICK);
    b.box(s * 27, 0, 40, s * 28, 2.4, 41.5, 'concrete');
    b.box(s * 21, 0, -39.2, s * 22.4, 2.4, -37, 'crate');
    b.box(s * 13, 0, -31, s * 14.4, 2.2, -28.8, 'crate');
  }
}

function spawns(b: MapBuilder): void {
  // Middle point first: the rules give it to the player.
  for (const z of [0, -4, 4]) {
    b.spawn('a', -50, 0.01, z, WEST_YAW);
    b.spawn('b', 50, 0.01, z, EAST_YAW);
  }
  for (const x of [0, -2.5, 2.5]) b.spawn('third', x, 0.01, -40, Math.PI);
  // Rescue drill: player, downed teammate, covering teammate.
  b.spawn('drillAllies', 3.6, 2.41, 15.6, 0);
  b.spawn('drillAllies', 3, 0.01, -15.6, 0);
  b.spawn('drillAllies', -3.6, 2.41, 15.6, 0);
  // The squad that put them there: walkway and back lane ahead of you, and one lying up behind a
  // crate west of the intake ramp, out of your sight, watching the ground the ramp comes down to,
  // where the ribbon you leave can be seen and ridden after you. How soon they can get at the player
  // is the drill's difficulty (tests/ai-gaps holds it in a band).
  b.spawn('drillEnemies', 12, 3.21, -27.6, Math.PI);
  b.spawn('drillEnemies', -11, 0.01, 5.8, -0.9);
  b.spawn('drillEnemies', 30, 0.01, -20, Math.PI / 2);
}

/** Callout names, specific places before the wide ones that contain them. */
function areas(b: MapBuilder): void {
  b.area('Winch', 3, 0, -17, 5);
  b.area('Drainage Gap', 0, 0, -5.7, 6);
  b.area('Pipe', 0, 0, -0.6, 3.5);
  b.area('Intake Ramp', 0, 1.2, 8, 7);
  b.area('Intake Head', 0, 2.4, 16, 5.5);
  b.area('Control Room', 0, 4, 23.5, 8);
  b.area('Rear Catwalk', 0, 4, 29.5, 5);
  b.area('West Mast', -18.5, 4, 33, 5);
  b.area('East Mast', 18.5, 4, 33, 5);
  b.area('Cable Basin', 0, -2.6, 35, 14);
  b.area('Upper Walkway', 0, 3.2, -27.5, 16);
  b.area('Turbine Deck', 0, 0, -17, 20);
  b.area('North Gate', 0, 0, -39.5, 8);
  b.area('Service Tunnel', 0, 0, -34, 24);
  b.area('West Channel', -22, -2.4, -5.7, 8);
  b.area('East Channel', 22, -2.4, -5.7, 8);
  b.area('West Yard', -28, 0, 2, 16);
  b.area('East Yard', 28, 0, 2, 16);
  b.area('West Dock', -49, 0, 0, 10);
  b.area('East Dock', 49, 0, 0, 10);
}

/**
 * Special moves for navigation. Jump links are one-way, starting just behind a lip: build up
 * sprint speed on the approach and take off at the edge. The cable is in map.cables.
 */
function links(b: MapBuilder): void {
  b.link(vec(0, 0.01, 1.2), vec(0, 0.01, -2.2), 'slide', true);
  // Gap jumps need a sprint; both ends leave a run-up of over a meter to the lip.
  for (const x of [-10, 0, 10]) b.link(vec(x, 0.01, -2.2), vec(x, 0.01, -9.2), 'jump', true);
  b.link(vec(0, 2.41, 17.3), vec(0, 4.01, 18.8), 'mantle');
  b.link(vec(-1.4, 4.01, 18.7), vec(-1.4, 2.41, 17), 'drop');
  for (const s of SIDES) {
    b.link(vec(s * 7, 3.21, -26.6), vec(s * 7, 0.01, -25.2), 'drop');
    b.link(vec(s * 6, 0.01, -2.9), vec(s * 6, -2.39, -4.8), 'drop');
  }
}

// ---------------------------------------------------------------- decor (never blocks)

/** Flat paint on the ground. */
function stripe(b: MapBuilder, x0: number, z0: number, x1: number, z1: number, y: number, mat: Material): void {
  panel(b, (x0 + x1) / 2, y + 0.01, (z0 + z1) / 2, Math.abs(x1 - x0), 0.02, Math.abs(z1 - z0), mat);
}

/** A floor arrow pointing toward -Z for yaw 0 (the direction an actor with that yaw faces). */
function chevron(b: MapBuilder, x: number, y: number, z: number, yaw: number, mat: Material): void {
  b.decor({ kind: 'chevron', pos: vec(x, y + 0.02, z), size: vec(0.9, 0.02, 0.7), yaw, mat });
}

function lamp(b: MapBuilder, x: number, y: number, z: number, size: number, mat: Material): void {
  b.decor({ kind: 'light', pos: vec(x, y, z), size: vec(size, size, size), mat });
}

/**
 * A slanted wall along one side of a flight of stairs, so a flight is entered from its foot:
 * walkers (and bot path smoothing) cannot clip in from the side.
 */
function sideWall(b: MapBuilder, foot: number, head: number, rise: number, z0: number, z1: number): void {
  const x0 = Math.min(foot, head);
  const x1 = Math.max(foot, head);
  b.box(x0, 0, z0, x1, 1.1, z1, 'ceramic', SLICK);
  b.ramp(x0, 1.1, z0, x1, rise + 0.8, z1, head > foot ? 'x+' : 'x-', 'ceramic', SLICK);
}

/** A saffron sail on a mast standing on `base`, which must be out of the player's reach. */
function sail(b: MapBuilder, x: number, base: number, z: number, height: number, yaw: number): void {
  const w = height * 0.55;
  // The sail's luff (local -X edge) runs up the mast.
  const dx = Math.cos(yaw) * (w / 2);
  const dz = -Math.sin(yaw) * (w / 2);
  panel(b, x, base + height / 2, z, 0.18, height, 0.18, 'steel');
  b.decor({ kind: 'sail', pos: vec(x + dx, base + height * 0.6, z + dz), size: vec(w, height * 0.7, 0.06), yaw, mat: 'saffron', anim: 'cloth' });
}

function panel(b: MapBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: Material, yaw = 0): void {
  b.decor({ kind: 'box', pos: vec(x, y, z), size: vec(sx, sy, sz), mat, yaw });
}

function dressing(b: MapBuilder): void {
  routeMarks(b);
  landmarks(b);
  skyline(b);
}

/** Saffron lips on the gap and green-blue trails along the fast route. */
function routeMarks(b: MapBuilder): void {
  for (const [x0, x1] of [[-24, -18.2], [-15.8, 15.8], [18.2, 24]] as const) {
    stripe(b, x0, -3.35, x1, -3.1, 0, 'saffron');
    stripe(b, x0, -8.3, x1, -8.05, 0, 'saffron');
  }
  for (let z = 12.5; z >= 3.5; z -= 3) chevron(b, 0, ((z - 2) / 12) * 2.4, z, 0, 'teal');
  for (let z = -10; z >= -14; z -= 2) chevron(b, 0.4, 0, z, -0.15, 'teal');
  for (let z = 3; z <= 13; z += 2) {
    const h = ((z - 2) / 12) * 2.4;
    lamp(b, -2.9, h + 0.1, z, 0.14, 'teal');
    lamp(b, 2.9, h + 0.1, z, 0.14, 'teal');
  }
  stripe(b, -3.6, 0.05, 3.6, 0.25, 0, 'saffron');
  stripe(b, -2, 14.05, 2, 14.2, 2.4, 'saffron');
  // Cable grips.
  for (const s of SIDES) {
    panel(b, s * 19.5, 5.2, 34, 0.25, 2.4, 0.25, 'steel');
    panel(b, s * 19, 6.35, 34, 1.2, 0.16, 0.16, 'steel');
    b.decor({ kind: 'roller', pos: vec(s * 18.5, 6.3, 34), size: vec(0.3, 0.35, 0.35), mat: 'saffron', anim: 'spin' });
  }
}

/** Turbine rotors, the winch crane, tunnel lamps, the gate and dock banners. */
function landmarks(b: MapBuilder): void {
  for (const s of SIDES) {
    b.decor({ kind: 'vane', pos: vec(s * 12, 5.8, -17), size: vec(3.2, 3.2, 0.2), yaw: s * 0.4, mat: 'ceramic', anim: 'spin' });
    b.decor({ kind: 'cylinder', pos: vec(s * 12, 2.45, -17), size: vec(3.2, 0.1, 3.2), mat: 'teal' });
    // Dock banner and number lamps on the blast wall.
    panel(b, s * 41.96, 3.2, 0, 0.06, 1.6, 6, 'saffron');
    lamp(b, s * 41.9, 4.5, -3.4, 0.25, 'teal');
    lamp(b, s * 41.9, 4.5, 3.4, 0.25, 'teal');
    sail(b, s * 42.5, 5, -15, 6, s < 0 ? -1.1 : -2);
    sail(b, s * 42.5, 5, 15, 6, s < 0 ? 1.1 : 2);
    sail(b, s * 19.7, 7, 29.4, 6, s < 0 ? 0.6 : 2.5);
    panel(b, s * 18.92, 6.2, 34, 0.85, 0.1, 0.1, 'steel');
  }
  // Crane over the winch (its post is solid), with the hook well above head height.
  panel(b, 4.6, 4.6, -17.6, 4.6, 0.25, 0.3, 'saffron', 0.42);
  panel(b, 3, 3.6, -17, 0.05, 1.9, 0.05, 'dark');
  b.decor({ kind: 'roller', pos: vec(3, 4.55, -17), size: vec(0.4, 0.5, 0.5), mat: 'steel', anim: 'spin' });
  // Cable wound on the winch drum, with its end flanges.
  b.decor({ kind: 'roller', pos: vec(3, 1.35, -17), size: vec(2.3, 1.6, 1.6), mat: 'steel', anim: 'spin' });
  sail(b, 0, 7.3, 26, 5, 0);
  for (let x = -24; x <= 24; x += 8) lamp(b, x, 2.92, -34, 0.3, 'marker');
  // The north gate: sail doors on the wall and a warning lamp.
  panel(b, -2.2, 3.4, -41.44, 4, 4.4, 0.08, 'saffron');
  panel(b, 2.2, 3.4, -41.44, 4, 4.4, 0.08, 'teal');
  lamp(b, 0, 6.2, -41.3, 0.5, 'marker');
}

/** The abandoned fleet and the wall of charged salt beyond the yard. */
function skyline(b: MapBuilder): void {
  const buoy = (x: number, z: number, d: number, h: number): void => {
    const cyl = (y: number, dia: number, hh: number, mat: Material) =>
      b.decor({ kind: 'cylinder', pos: vec(x, y, z), size: vec(dia, hh, dia), mat });
    cyl(h * 0.4, d, h * 0.8, 'steel');
    cyl(h * 0.84, d * 1.15, h * 0.12, 'ceramic');
    cyl(h * 0.3, d * 1.05, h * 0.07, 'saffron');
    panel(b, x, h * 1.4, z, d * 0.12, h, d * 0.12, 'steel');
    b.decor({ kind: 'vane', pos: vec(x, h * 1.9, z), size: vec(d * 1.3, d * 1.3, 0.3), yaw: Math.atan2(-x, -z), mat: 'ceramic', anim: 'spin' });
  };
  buoy(-78, -40, 12, 11);
  buoy(-72, 42, 9, 8);
  buoy(-22, -68, 14, 12);
  buoy(42, -62, 10, 9);
  buoy(80, -26, 12, 11);
  buoy(74, 50, 9, 8);
  buoy(8, 72, 13, 10);
  panel(b, -36, 1.2, -52, 22, 2.4, 4, 'rust', 0.2);
  panel(b, 30, 1.2, 54, 18, 2.4, 4, 'rust', -0.3);
  panel(b, 68, 1.2, 12, 16, 2.4, 4, 'rust', 1.35);
  for (let i = 0; i < 8; i++) {
    const x = -122 + i * 35;
    const h = 16 + ((i * 7) % 9);
    panel(b, x, h / 2 - 1, -118 - (i % 3) * 4, 30, h, 1.5, i % 3 === 1 ? 'teal' : 'salt');
    panel(b, x + 12, h / 2 - 1, 122 + (i % 2) * 5, 30, h, 1.5, i % 4 === 2 ? 'teal' : 'salt');
  }
  for (let i = 0; i < 6; i++) {
    const z = -90 + i * 36;
    const h = 17 + ((i * 5) % 8);
    panel(b, -138 - (i % 3) * 4, h / 2 - 1, z, 1.5, h, 31, i % 3 === 0 ? 'teal' : 'salt');
    panel(b, 138 + (i % 2) * 5, h / 2 - 1, z, 1.5, h, 31, i % 4 === 1 ? 'teal' : 'salt');
  }
}

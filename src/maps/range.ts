/**
 * The range: a compact training yard in a dry ocean basin among abandoned wave plants.
 * Positions that the rules also need live in ./range/layout.ts.
 */
import { vec } from '../core/math';
import { Flag, SOLID_ALL } from '../world/brush';
import type { MapDef } from '../world/map';
import { MapBuilder } from '../world/map';
import {
  BRIDGE, CABLE, COURSE, DEMO, DRAIN, DRAIN_PAD, FIRING_X, KICK_WALL, LANE, PAD, PIPE, RACKS, RAMP, SPAWN, STATION,
  TARGETS, TERMINAL,
} from './range/layout';
import { chevron, chevronTrail, dressRange, lamp, paintDistance, pave, sailMast, stripe } from './range/scenery';

const SAFFRON = '#f2a93b';
const TEAL = '#38e0c0';
const PALE = '#f2ece0';

/** Cannot be grabbed, climbed or wall-kicked. */
const SLICK = SOLID_ALL | Flag.NoMantle;

export function buildRangeMap(): MapDef {
  const b = new MapBuilder('range', 'Range', { min: vec(-37, -8, -47), max: vec(93, 30, 49) }, -6);
  b.map.sky = { top: '#5a8db4', horizon: '#f1e9da', fogNear: 110, fogFar: 460 };

  ground(b);
  perimeter(b);
  startPad(b);
  intake(b);
  drain(b);
  courseEnd(b);
  wakeLane(b);
  skillsYard(b);
  firingRange(b);
  surfaces(b);
  wreckage(b);
  dressRange(b);

  b.spawn('player', SPAWN.pos.x, SPAWN.pos.y, SPAWN.pos.z, SPAWN.yaw);
  b.spawn('demo', DEMO.wait.x, DEMO.wait.y, DEMO.wait.z, Math.PI);
  return b.build();
}

/** Pearl salt floor with the drainage channel cut out of it. */
function ground(b: MapBuilder): void {
  // The floor is slick on its vertical faces: the drain walls cannot be grabbed.
  b.box(-37, -3.5, DRAIN.z1, 93, 0, 49, 'salt', SLICK);
  b.box(-37, -3.5, -47, 93, 0, DRAIN.z0, 'salt', SLICK);
  b.box(-37, -3.5, DRAIN.z0, DRAIN.x0, 0, DRAIN.z1, 'salt', SLICK);
  b.box(DRAIN.x1, -3.5, DRAIN.z0, 93, 0, DRAIN.z1, 'salt', SLICK);
  b.box(DRAIN.x0, -3.5, DRAIN.z0, DRAIN.x1, DRAIN.floor, DRAIN.z1, 'dark', SLICK);
}

/** Salt berms around the yard: too tall to jump and too slick to climb. */
function perimeter(b: MapBuilder): void {
  b.box(-37, 0, -47, -36, 4.5, 49, 'salt', SLICK);
  b.box(92, 0, -47, 93, 3.2, 49, 'salt', SLICK);
  b.box(-36, 0, 48, 92, 3.2, 49, 'salt', SLICK);
  b.box(-36, 0, -47, 92, 3.2, -46, 'salt', SLICK);
}

function startPad(b: MapBuilder): void {
  const y = PAD.y;
  b.box(PAD.x0, 0, PAD.z0, PAD.x1, y, PAD.z1, 'deck');
  // Saffron start line at the head of the ramp.
  stripe(b, RAMP.x0, PAD.z0 + 0.15, RAMP.x1, PAD.z0 + 0.35, y, 'saffron');
  stripe(b, PAD.x0, PAD.z0 + 0.05, PAD.x0 + 0.15, PAD.z1, y);
  stripe(b, PAD.x1 - 0.15, PAD.z0 + 0.05, PAD.x1, PAD.z1, y);

  // Guard rails, open at the ramp and both stairs.
  b.railing(PAD.x0, PAD.z0 + 0.05, RAMP.x0 - 0.1, PAD.z0 + 0.05, y);
  b.railing(RAMP.x1 + 0.1, PAD.z0 + 0.05, PAD.x1, PAD.z0 + 0.05, y);
  b.railing(PAD.x0, PAD.z1 - 0.05, PAD.x1, PAD.z1 - 0.05, y);
  b.railing(PAD.x0 + 0.05, PAD.z0, PAD.x0 + 0.05, 29.8, y);
  b.railing(PAD.x0 + 0.05, 34.2, PAD.x0 + 0.05, PAD.z1, y);
  b.railing(PAD.x1 - 0.05, PAD.z0, PAD.x1 - 0.05, 28.3, y);
  b.railing(PAD.x1 - 0.05, 32.7, PAD.x1 - 0.05, PAD.z1, y);

  // East stairs to the plain route and firing range, west stairs back from the skills yard.
  b.stairs(PAD.x1, 0, 28.5, 11.5, y, 32.5, 'x-', 'deck');
  b.stairs(-11.5, 0, 30, PAD.x0, y, 34, 'x+', 'deck');

  // Weapon racks along the north edge.
  for (const r of RACKS) {
    const { x, z } = r.pos;
    b.box(x - 0.75, y, z - 0.35, x + 0.75, y + 0.75, z + 0.35, 'crate', SLICK);
    b.decor({ kind: 'box', pos: vec(x, y + 0.79, z), size: vec(1.4, 0.08, 0.6), mat: 'dark' });
    weaponSilhouette(b, x, y + 1.05, z - 0.1, r.weapon);
    lamp(b, x, y + 0.77, z - 0.37, 0.12, 'teal');
    b.marker(x, y + 1.75, z, r.weapon[0]!.toUpperCase() + r.weapon.slice(1), PALE);
  }
  b.marker(0, y + 2.6, PAD.z1 - 0.4, 'Weapon racks', TEAL);

  // Recharge station: a cabinet with a lit core against the west edge.
  b.box(STATION.x - 1.2, y, STATION.z - 0.7, STATION.x - 0.5, y + 1.3, STATION.z + 0.7, 'teal', SLICK);
  b.decor({ kind: 'light', pos: vec(STATION.x - 0.47, y + 0.85, STATION.z), size: vec(0.04, 0.28, 0.45), mat: 'teal' });
  b.marker(STATION.x - 0.8, y + 2.1, STATION.z, 'Recharge station', TEAL);

  // Reset terminal beside the start line.
  b.box(TERMINAL.x - 0.35, y, TERMINAL.z - 1.1, TERMINAL.x + 0.35, y + 0.95, TERMINAL.z - 0.55, 'steel', SLICK);
  b.decor({ kind: 'light', pos: vec(TERMINAL.x, y + 1.04, TERMINAL.z - 0.8), size: vec(0.36, 0.18, 0.08), mat: 'marker' });
  b.marker(TERMINAL.x, y + 1.9, TERMINAL.z - 0.8, 'Reset terminal', SAFFRON);

  // Shield drain plate (flat, walk on it).
  const { x, z, half } = DRAIN_PAD;
  b.decor({ kind: 'box', pos: vec(x, y + 0.008, z), size: vec(half * 2, 0.015, half * 2), mat: 'dark' });
  stripe(b, x - half, z - half, x + half, z - half + 0.12, y, 'saffron');
  stripe(b, x - half, z + half - 0.12, x + half, z + half, y, 'saffron');
  stripe(b, x - half, z - half, x - half + 0.12, z + half, y, 'saffron');
  stripe(b, x + half - 0.12, z - half, x + half, z + half, y, 'saffron');
  b.marker(x, y + 2.1, z, 'Shield drain pad\nStand here, then heal', SAFFRON);

  sailMast(b, -9.5, 41.5, 7.5, 0.5);
  sailMast(b, 9.5, 43, 6.8, -0.9);
}

/** A simple original weapon shape for each rack, so racks read at a glance. */
function weaponSilhouette(b: MapBuilder, x: number, y: number, z: number, id: string): void {
  const part = (dx: number, dy: number, sx: number, sy: number, mat: 'steel' | 'ceramic' | 'saffron' | 'teal' = 'steel') =>
    b.decor({ kind: 'box', pos: vec(x + dx, y + dy, z), size: vec(sx, sy, 0.09), mat });
  switch (id) {
    case 'latch':
      part(0, 0, 0.62, 0.14, 'ceramic'); part(0.42, 0.02, 0.28, 0.06); part(-0.04, -0.14, 0.1, 0.18); part(-0.38, -0.03, 0.18, 0.1); break;
    case 'bristle':
      part(0, 0, 0.42, 0.18, 'ceramic'); part(0.28, 0.02, 0.16, 0.08); part(0.02, -0.19, 0.08, 0.26); part(-0.24, -0.04, 0.08, 0.14, 'teal'); break;
    case 'bellows':
      part(0.02, 0.02, 0.8, 0.09); part(0.1, -0.08, 0.34, 0.09, 'saffron'); part(-0.42, -0.04, 0.2, 0.16, 'ceramic'); break;
    case 'sounder':
      part(0.08, 0, 0.92, 0.08); part(-0.2, -0.02, 0.36, 0.14, 'ceramic'); part(-0.06, 0.13, 0.34, 0.07, 'teal'); break;
    case 'kiln':
      part(0.04, 0, 0.7, 0.2); part(0.46, 0, 0.24, 0.12, 'saffron'); part(-0.08, -0.2, 0.26, 0.2, 'ceramic'); part(-0.4, -0.02, 0.18, 0.14); break;
    default:
      part(0, 0, 0.34, 0.12, 'ceramic'); part(-0.1, -0.13, 0.09, 0.16); break;
  }
}

/** Intake ramp, pipe and the plain way around it. */
function intake(b: MapBuilder): void {
  const y = PAD.y;
  b.ramp(RAMP.x0, 0, RAMP.z0, RAMP.x1, y, RAMP.z1, 'z+', 'deck');
  // Trail lamps down both edges, following the slope.
  for (let z = RAMP.z0 + 1; z <= RAMP.z1 - 1; z += 2) {
    const h = ((z - RAMP.z0) / (RAMP.z1 - RAMP.z0)) * y;
    lamp(b, RAMP.x0 + 0.15, h + 0.12, z, 0.14);
    lamp(b, RAMP.x1 - 0.15, h + 0.12, z, 0.14);
  }
  b.marker(0, y + 2.2, PAD.z0 - 2.5, 'Intake course\nSprint, then slide', TEAL);
  chevronTrail(b, 0, 11.5, 0, -3.5, 0, 2.6, 'teal');

  // The pipe: slide or crouch under it. The stack above it cannot be climbed.
  const r = 0.4;
  b.pipe(0, PIPE.clearance + r, PIPE.z, r, PIPE.halfWidth * 2, 'x', 'pipe', SLICK);
  b.pipe(0, 2.45, PIPE.z, 0.34, PIPE.halfWidth * 2, 'x', 'saffron', SLICK);
  b.box(-PIPE.halfWidth, 2.85, PIPE.z - 0.45, PIPE.halfWidth, 3.6, PIPE.z + 0.45, 'steel', SLICK);
  b.box(-PIPE.halfWidth - 0.7, 0, PIPE.z - 0.55, -PIPE.halfWidth, 3.8, PIPE.z + 0.55, 'ceramic', SLICK);
  b.box(PIPE.halfWidth, 0, PIPE.z - 0.55, PIPE.halfWidth + 0.7, 3.8, PIPE.z + 0.55, 'ceramic', SLICK);
  stripe(b, -PIPE.halfWidth, PIPE.z + 0.55, PIPE.halfWidth, PIPE.z + 0.75, 0, 'saffron');
  lamp(b, -2.2, 3.25, PIPE.z + 0.5, 0.22, 'marker');
  lamp(b, 2.2, 3.25, PIPE.z + 0.5, 0.22, 'marker');
  b.marker(0, 4.3, PIPE.z, 'Slide under\nHold crouch', SAFFRON);

  // Plain route: down the east stairs, past the pipe and over the footbridge.
  chevronTrail(b, 10.5, 27, 7, 21, 0, 2.4);
  chevronTrail(b, 7, 18.5, 7, -28, 0, 3.6);
  b.marker(7.4, 2.3, 23, 'Plain route\nNo tricks needed', PALE);
}

/** The drainage channel: saffron lips, walk-out stairs at both ends and a footbridge. */
function drain(b: MapBuilder): void {
  const { x0, x1, z0, z1, floor } = DRAIN;
  stripe(b, x0, z1 + 0.05, BRIDGE.x0, z1 + 0.35, 0, 'saffron');
  stripe(b, x0, z0 - 0.35, BRIDGE.x0, z0 - 0.05, 0, 'saffron');
  stripe(b, BRIDGE.x1, z1 + 0.05, x1, z1 + 0.35, 0, 'saffron');
  stripe(b, BRIDGE.x1, z0 - 0.35, x1, z0 - 0.05, 0, 'saffron');
  b.decor({ kind: 'water', pos: vec((x0 + x1) / 2, floor + 0.04, (z0 + z1) / 2), size: vec(x1 - x0, 0.02, z1 - z0), mat: 'water' });

  b.stairs(x0, floor, z0, x0 + 4.5, 0, z1, 'x-', 'concrete');
  b.stairs(x1 - 4.2, floor, z0, x1, 0, z1, 'x+', 'concrete');
  lamp(b, x0 + 4.7, floor + 0.3, z1 - 0.2);
  lamp(b, x1 - 4.4, floor + 0.3, z1 - 0.2);

  b.box(BRIDGE.x0, -0.25, z0, BRIDGE.x1, 0, z1, 'deck', SLICK);
  b.railing(BRIDGE.x0 + 0.05, z0, BRIDGE.x0 + 0.05, z1, 0);
  b.railing(BRIDGE.x1 - 0.05, z0, BRIDGE.x1 - 0.05, z1, 0);
  b.marker(-0.5, 2.3, z1 - 0.5, 'Jump the drain\nSprint to the lip', SAFFRON);
}

/** Target dais, finish gate and a turbine wreck behind them. */
function courseEnd(b: MapBuilder): void {
  for (const t of TARGETS) {
    if (!t.course) continue;
    const half = t.reach + 0.6;
    const { x, z } = t.anchor;
    b.box(x - half, 0, z - 0.7, x + half, 0.5, z + 0.7, 'ceramic');
    stripe(b, x - half, z + 0.7, x + half, z + 0.82, 0.02, 'saffron');
  }
  // Backboard so rounds stop behind the targets.
  b.box(-10, 0, -40.2, 11, 3.4, -39.6, 'steel', SLICK);
  for (const x of [-5.5, 0.5, 6.5]) lamp(b, x, 3.55, -39.9, 0.3, 'marker');

  const fz = COURSE.finishZ;
  b.box(COURSE.finishX0 - 0.5, 0, fz - 0.25, COURSE.finishX0, 4.2, fz + 0.25, 'steel', SLICK);
  b.box(COURSE.finishX1, 0, fz - 0.25, COURSE.finishX1 + 0.5, 4.2, fz + 0.25, 'steel', SLICK);
  b.decor({ kind: 'box', pos: vec((COURSE.finishX0 + COURSE.finishX1) / 2, 4.35, fz), size: vec(COURSE.finishX1 - COURSE.finishX0 + 1, 0.3, 0.3), mat: 'saffron' });
  stripe(b, COURSE.finishX0, fz - 0.15, COURSE.finishX1, fz + 0.15, 0, 'teal');
  b.marker(0, 4.9, fz, 'Finish gate', TEAL);
  chevronTrail(b, 0, -14, 0, -27.5, 0, 2.6, 'teal');

  // A broken turbine casing gives the far end a skyline.
  b.pipe(20, 2.2, -34, 2.6, 9, 'x', 'rust', SLICK);
  b.pipe(26, 2.2, -34, 3.1, 1.2, 'x', 'steel', SLICK);
  b.decor({ kind: 'vane', pos: vec(26.7, 2.2, -34), size: vec(5.6, 5.6, 0.3), yaw: Math.PI / 2, mat: 'ceramic', anim: 'spin' });
  b.box(14.5, 0, -36.5, 15.5, 1.2, -31.5, 'concrete');
  sailMast(b, -10.5, -33, 9, -0.6);
  sailMast(b, 16, -24, 8, 0.7);

  // Turn toward the wake lane.
  chevronTrail(b, -3, -33, -13, -34.5, 0, 2.5, 'teal');
}

/** A straight strip for reading and riding the demonstrator's wake, with timing gates. */
function wakeLane(b: MapBuilder): void {
  const { x, halfWidth, startZ, endZ } = LANE;
  stripe(b, x - halfWidth - 0.1, -36, x - halfWidth, 7, 0);
  stripe(b, x + halfWidth, -36, x + halfWidth + 0.1, 7, 0);
  chevronTrail(b, x, startZ + 2, x, endZ - 2, 0, 3.4, 'teal');

  for (const [z, label, color] of [[startZ, 'Wake lane start', TEAL], [endZ, 'Wake lane finish', SAFFRON]] as const) {
    b.box(x - halfWidth - 0.25, 0, z - 0.12, x - halfWidth, 3, z + 0.12, 'steel', SLICK);
    b.box(x + halfWidth, 0, z - 0.12, x + halfWidth + 0.25, 3, z + 0.12, 'steel', SLICK);
    b.decor({ kind: 'box', pos: vec(x, 3.1, z), size: vec(halfWidth * 2 + 0.5, 0.2, 0.2), mat: 'ceramic' });
    stripe(b, x - halfWidth, z - 0.1, x + halfWidth, z + 0.1, 0, z === startZ ? 'teal' : 'saffron');
    lamp(b, x - halfWidth - 0.12, 3.3, z);
    lamp(b, x + halfWidth + 0.12, 3.3, z);
    b.marker(x, 3.9, z, label, color);
  }
  // The demonstrator's corner.
  b.decor({ kind: 'box', pos: vec(DEMO.wait.x, 0.008, DEMO.wait.z), size: vec(1.6, 0.015, 1.6), mat: 'dark' });
  // Offset from the demonstrator so the gate post does not cover it.
  b.marker(DEMO.wait.x - 0.9, 2.6, DEMO.wait.z, `${DEMO.name}\nFollow my wake`, TEAL);
  sailMast(b, -26, -36, 8.5, 0.9);
  sailMast(b, -26, -12, 7.5, 1.3);
}

/** Vault rail, mantle wall, climb wall, cable and wall kick on the way back to the pad. */
function skillsYard(b: MapBuilder): void {
  b.marker(-16, 3.4, 9.5, 'Skills yard', TEAL);

  // Vaultable rail across the exit of the wake lane.
  b.railing(-21, 11.5, -12, 11.5, 0);
  b.marker(-16.5, 2.1, 11.5, 'Vault\nJump toward the rail', PALE);

  // Mantle wall.
  b.box(-21, 0, 16, -13, 1.9, 18.5, 'ceramic');
  stripe(b, -21, 15.94, -13, 16, 1.86, 'saffron', 0.04);
  b.marker(-17, 3.1, 16.2, 'Mantle\nJump at the wall', PALE);

  // Short climbable wall with stairs down behind it.
  b.box(-31, 0, 19.5, -25, 2.9, 23.5, 'ceramic');
  b.stairs(-25, 0, 20.5, -21, 2.9, 23.5, 'x-', 'deck');
  stripe(b, -31, 19.44, -25, 19.5, 2.86, 'saffron', 0.04);
  b.marker(-28, 3.9, 19.8, 'Climb\nJump and keep pushing', PALE);

  // Suspended cable, grip pads at both ends.
  const { y, z, x0, x1 } = CABLE;
  b.cable(x0, y, z, x1, y, z);
  for (const [px, mast] of [[x0, x0 - 0.8], [x1, x1 + 0.8]] as const) {
    b.box(px - 1, 0, z - 0.8, px + 1, 0.3, z + 0.8, 'teal');
    b.box(mast - 0.15, 0, z + 1.55, mast + 0.15, y + 0.7, z + 1.85, 'steel', SLICK);
    b.decor({ kind: 'box', pos: vec(mast, y + 0.6, z + 0.85), size: vec(0.16, 0.16, 1.9), mat: 'steel' });
    b.decor({ kind: 'box', pos: vec((mast + px) / 2, y + 0.3, z), size: vec(Math.abs(mast - px), 0.08, 0.08), mat: 'steel' });
    b.decor({ kind: 'roller', pos: vec(px, y + 0.28, z), size: vec(0.5, 0.5, 0.5), mat: 'saffron', anim: 'spin' });
    b.marker(px, y + 1.4, z, 'Cable\nInteract to ride', TEAL);
  }

  // Wall kick: a wall too tall to climb.
  const k = KICK_WALL;
  b.box(k.x0, 0, k.z, k.x1, 5, k.z + 1.2, 'ceramic');
  stripe(b, k.x0, k.z - 0.06, k.x1, k.z, 1.4, 'teal', 0.06);
  b.decor({ kind: 'light', pos: vec((k.x0 + k.x1) / 2, 2.75, k.z - 0.08), size: vec(0.7, 0.7, 0.08), mat: 'marker' });
  b.marker((k.x0 + k.x1) / 2, 3.7, k.z - 0.6, 'Wall kick\nJump at the wall, then\njump again on contact', SAFFRON);
  chevron(b, (k.x0 + k.x1) / 2, 0, k.z - 4, Math.PI, 'teal');

  // Route markings through the yard and back up to the pad.
  chevronTrail(b, -10.5, 29.5, -12.5, 32, 0, 1.6);
  chevronTrail(b, -16.5, 20.5, -16.5, 25, 0, 2.2);
  sailMast(b, -32, 44, 9, 0.2);
  sailMast(b, -8, 46, 8, 2.4);
}

/** Paving that makes the routes readable against the salt, and 10 m lines down the range. */
function surfaces(b: MapBuilder): void {
  // The intake run, from the foot of the ramp to the finish gate.
  pave(b, RAMP.x0, DRAIN.z1 + 0.4, RAMP.x1, RAMP.z0, 'concrete');
  pave(b, RAMP.x0, COURSE.finishZ, RAMP.x1, DRAIN.z0 - 0.4, 'concrete');
  // A dark strip for the wake lane, so ribbons and chevrons stand out.
  pave(b, LANE.x - LANE.halfWidth, -36, LANE.x + LANE.halfWidth, 7, 'deck');
  pave(b, 11.6, 16.5, FIRING_X - 0.9, 43, 'concrete');
  for (let d = 10; d <= 60; d += 10) stripe(b, FIRING_X + d - 0.06, 22, FIRING_X + d + 0.06, 44, 0, 'rail');
}

/** Broken plant gear lying in the basin, well clear of every route and line of fire. */
function wreckage(b: MapBuilder): void {
  // Turbine drums with their steel collars.
  b.pipe(46, 2.4, -6, 2.6, 11, 'x', 'rust', SLICK);
  b.pipe(52.2, 2.4, -6, 3, 1.4, 'x', 'steel', SLICK);
  b.pipe(66, 1.8, -24, 2, 10, 'z', 'rust', SLICK);
  b.pipe(66, 1.8, -18.4, 2.35, 1.2, 'z', 'steel', SLICK);
  // A gantry that once lifted them, with a torn saffron banner.
  for (const z of [-18, -2]) {
    b.box(33.6, 0, z - 0.4, 34.4, 7.2, z + 0.4, 'steel', SLICK);
    b.box(33.2, 0, z - 0.8, 34.8, 0.5, z + 0.8, 'concrete', SLICK);
    lamp(b, 34, 7.95, z, 0.3, 'marker');
  }
  b.box(33.7, 7.2, -18.4, 34.3, 7.8, -1.6, 'steel', SLICK);
  b.decor({ kind: 'box', pos: vec(34, 5.6, -10), size: vec(3.2, 3.1, 0.05), yaw: Math.PI / 2, mat: 'saffron', anim: 'cloth' });
  // Toppled caissons.
  b.box(28, 0, 1, 33, 1.2, 4, 'concrete', SLICK);
  b.box(56, 0, 6, 60, 2.2, 10, 'ceramic', SLICK);
  b.box(73, 0, -9, 80, 1.5, -5, 'concrete', SLICK);
  b.box(-33, 0, -20, -29.5, 1.4, -9, 'rust', SLICK);
  b.pipe(-31.2, 2.1, -14.5, 0.75, 9, 'z', 'pipe', SLICK);
  sailMast(b, 44, -30, 9.5, -1.2);
  sailMast(b, 70, 2, 8, -1.9);
  sailMast(b, 25, -40, 7, 0.4);
}

/** A pale board facing the firing line, on a post unless it hangs on something. */
function distanceBoard(b: MapBuilder, x: number, y: number, z: number, text: string, height: number): void {
  const width = height * (text.length > 2 ? 2.35 : 2);
  const tall = height * 1.45;
  if (x < FIRING_X + 60) b.box(x - 0.08, 0, z - 0.08, x + 0.08, y - tall / 2, z + 0.08, 'steel', SLICK);
  b.decor({ kind: 'box', pos: vec(x, y, z), size: vec(0.08, tall, width), mat: 'ceramic' });
  paintDistance(b, x - 0.07, y, z, text, height);
}

/**
 * Moving targets at 5, 25 and 70 m. The middle of the firing line is open so all three are a clean
 * shot; the cover pieces to either side are for practising with a muzzle that sits below the eye.
 */
function firingRange(b: MapBuilder): void {
  const x = FIRING_X;
  stripe(b, x - 0.9, 16.5, x - 0.75, 43, 0, 'saffron');
  b.box(x - 0.2, 0, 17.5, x + 0.15, 1.25, 21.5, 'concrete');
  b.box(x - 0.2, 0, 32, x + 0.15, 1.5, 35.5, 'ceramic');
  b.railing(x, 37.5, x, 42, 0);
  b.marker(x - 0.3, 2.2, 19.5, 'Low wall', PALE);
  b.marker(x - 0.3, 2.45, 33.75, 'Chest wall\nMind your muzzle', PALE);
  b.marker(x - 0.3, 2.2, 39.75, 'Railing', PALE);

  for (const t of TARGETS) {
    if (t.course || t.distance === undefined) continue;
    const { x: tx, z: tz } = t.anchor;
    stripe(b, tx - 0.06, tz - t.reach, tx + 0.06, tz + t.reach, 0, 'teal');
  }
  // Backstop behind the far target.
  b.box(x + 73, 0, 28, x + 73.8, 5, 46, 'steel', SLICK);
  lamp(b, x + 73, 5.2, 37, 0.5, 'marker');

  // Distance boards beside each strafe lane, placed to stay out of the lines of fire. The numerals
  // are sized for their range: floating signs fade out long before 70 m.
  distanceBoard(b, 20, 1.5, 23.7, '5m', 0.5);
  distanceBoard(b, 40, 1.9, 36.5, '25m', 0.8);
  distanceBoard(b, x + 72.95, 2.6, 30.3, '70m', 1.5);

  b.marker(x - 1.5, 3.4, 27, 'Firing range', TEAL);
  chevronTrail(b, 11.9, 30.2, 14, 27, 0, 1.8, 'teal');
  sailMast(b, 30, 46, 8, -1.6);
  sailMast(b, 60, 46.5, 9.5, -1.4);
  sailMast(b, 48, 8, 9, 0.4);
}

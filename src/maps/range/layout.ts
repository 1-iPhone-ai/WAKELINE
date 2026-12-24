/**
 * Range layout shared by the map builder and the range rules, so geometry, triggers and
 * interaction points can never drift apart. Meters; -Z is the course direction.
 *
 * The loop: start pad (y = 3) -> intake ramp -> pipe -> drain -> finish gate, then west into the
 * wake lane (heading +Z), the skills yard, and up the west stairs back to the pad. The firing
 * range runs east from the ground beside the pad.
 */
import type { WeaponId } from '../../config/weapons';
import type { Vec3 } from '../../core/math';
import { vec } from '../../core/math';

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export const inRect = (r: Rect, p: Vec3): boolean => p.x >= r.x0 && p.x <= r.x1 && p.z >= r.z0 && p.z <= r.z1;

export const PAD = { x0: -7, x1: 7, z0: 27, z1: 42, y: 3 };
export const SPAWN = { pos: vec(0, PAD.y + 0.01, 31.5), yaw: 0 };
export const RAMP = { x0: -3.5, x1: 3.5, z0: 13, z1: PAD.z0 };

export const PIPE = { z: 7.5, halfWidth: 4.5, clearance: 1.25 };

export const DRAIN = { x0: -11, x1: 13, z0: -10.6, z1: -6, floor: -2.5 };
export const BRIDGE = { x0: 5.6, x1: 8.4 };

export const COURSE = {
  /** Checkpoints: the run only counts after passing both, in order. */
  pipeZ: 5,
  drainZ: -12,
  finishZ: -30,
  finishX0: -4.5,
  finishX1: 11.2,
  /** Leaving these rectangles abandons the run. */
  corridor: [
    { x0: -12, x1: 14, z0: -42, z1: 27 },
    { x0: 6, x1: 12.5, z0: 27, z1: 33 },
  ] as Rect[],
  /** Seconds added per course target still standing at the finish. */
  penalty: 2,
  timeout: 120,
};

export const LANE = {
  x: -17,
  halfWidth: 2.4,
  startZ: -29,
  /** A ride that jumps off the end of the wake lands about here, still carrying its speed. */
  endZ: 3,
  /** Player waits here for the demonstrator. */
  ready: { x0: -19.4, x1: -14.6, z0: -38, z1: -29 } as Rect,
  maxTime: 10,
};

export const DEMO = {
  name: 'Rill',
  /** A few meters up the lane, so the wake exists by the time a follower reaches it. */
  wait: vec(-20.8, 0.01, -27),
  merge: vec(-17, 0, -23),
  /** Start sliding here; the jump follows after the slide has armed. */
  slideZ: -19,
  /** Keep running straight until here, then loop back. */
  runOutZ: 6.5,
  back: [vec(-19.6, 0, 8.8), vec(-22.6, 0, 6), vec(-22.6, 0, -30), vec(-20.8, 0, -27)],
};

export const FIRING_X = 15;

export interface TargetSpec {
  name: string;
  /** Centre of the strafe; y is the floor it stands on. */
  anchor: Vec3;
  /** Strafe axis. */
  axis: 'x' | 'z';
  /** Half length of the strafe. */
  reach: number;
  speed: number;
  yaw: number;
  /** Full squad-mate vitals on the range; unshielded on the course. */
  shield: boolean;
  course: boolean;
  /** Distance from the firing line in meters (range targets). */
  distance?: number;
}

const FACE_WEST = Math.PI / 2;
const FACE_NORTH = Math.PI;

export const TARGETS: TargetSpec[] = [
  { name: 'Target 5 m', anchor: vec(FIRING_X + 5, 0.01, 27), axis: 'z', reach: 2.2, speed: 2.6, yaw: FACE_WEST, shield: true, course: false, distance: 5 },
  { name: 'Target 25 m', anchor: vec(FIRING_X + 25, 0.01, 32), axis: 'z', reach: 3, speed: 3.2, yaw: FACE_WEST, shield: true, course: false, distance: 25 },
  { name: 'Target 70 m', anchor: vec(FIRING_X + 70, 0.01, 37), axis: 'z', reach: 4, speed: 3.2, yaw: FACE_WEST, shield: true, course: false, distance: 70 },
  { name: 'Course target A', anchor: vec(-5.5, 0.51, -37.5), axis: 'x', reach: 1.7, speed: 2.4, yaw: FACE_NORTH, shield: false, course: true },
  { name: 'Course target B', anchor: vec(0.5, 0.51, -38), axis: 'x', reach: 1.9, speed: 2.8, yaw: FACE_NORTH, shield: false, course: true },
  { name: 'Course target C', anchor: vec(6.5, 0.51, -37.5), axis: 'x', reach: 1.7, speed: 2.4, yaw: FACE_NORTH, shield: false, course: true },
];

export interface RackSpec {
  weapon: WeaponId;
  /** Rack centre on the floor. */
  pos: Vec3;
}

const RACK_Z = 41.1;

export const RACKS: RackSpec[] = (['latch', 'bristle', 'bellows', 'sounder', 'kiln', 'dart'] as const).map((weapon, i) => ({
  weapon,
  pos: vec(-5.5 + i * 2.2, PAD.y, RACK_Z),
}));

/** Where the player stands to use each service point (reach is measured from here). */
export const STATION = vec(-5.5, PAD.y, 36.5);
export const TERMINAL = vec(-5.2, PAD.y, 29.4);
export const DRAIN_PAD = { x: 5, z: 36.5, half: 1.2, y: PAD.y };
export const INTERACT_REACH = 1.7;

/** The wall-kick station in the skills yard. */
export const KICK_WALL = { x0: -25, x1: -17, z: 38 };
/** The skills yard rectangle (objective text and skill ticks). */
export const YARD: Rect = { x0: -36, x1: -7, z0: 8, z1: 48 };
export const RANGE_AREA: Rect = { x0: 11.5, x1: 92, z0: 10, z1: 48 };
export const LANE_AREA: Rect = { x0: -24, x1: -12, z0: -40, z1: 8 };

export const CABLE = { y: 3.2, z: 27.5, x0: -31, x1: -11 };

/**
 * Reload choreography. Everything is a pure function of the normalised progress of the
 * simulation's reload (0 at `reload.start`, 1 exactly at `reload.end`), so animation and ammo
 * transfer can never drift apart. All positions are in weapon space.
 */
import { Vector3 } from 'three';
import type { WeaponId } from '../../config/weapons';
import { pose, pulse, ramp, track, zeroPose } from './anim';
import type { Key, Pose } from './anim';
import { GUN_ANCHORS } from './guns';
import type { HandAnchor, HandPoseId, V3 } from './guns';

export interface HandFrame {
  /** 0 keeps the hand on its normal hold. */
  w: number;
  p: Vector3;
  r: V3;
  pose: HandPoseId;
}

export interface ReloadFrame {
  /** Offset added to the weapon pose. */
  gun: Pose;
  mag: Vector3;
  magVisible: boolean;
  spare: Vector3;
  spareVisible: boolean;
  /** Charging handle travel 0..1 (back) and upward lift in meters. */
  bolt: number;
  boltLift: number;
  pump: number;
  slide: number;
  left: HandFrame;
  right: HandFrame;
  /** A loose shell is in the support hand. */
  shell: boolean;
  /** Count of seating, slapping and racking moments passed; a rise jolts the weapon. */
  jolts: number;
}

export function newReloadFrame(): ReloadFrame {
  const hand = (): HandFrame => ({ w: 0, p: new Vector3(), r: [0, 0, 0], pose: 'wrap' });
  return {
    gun: pose(), mag: new Vector3(), magVisible: true, spare: new Vector3(), spareVisible: false, bolt: 0, boltLift: 0,
    pump: 0, slide: 0, left: hand(), right: hand(), shell: false, jolts: 0,
  };
}

/** How the weapon is turned while it is being worked on. */
// Chosen so that no muzzle crosses the reticle on the way through a reload.
export const RELOAD_TILT: Record<WeaponId, Pose> = {
  latch: pose(-0.005, 0.03, 0.01, 0.12, 0.05, -0.38),
  bristle: pose(-0.03, 0.015, 0.0, 0.1, -0.06, -0.26),
  bellows: pose(-0.035, 0.05, 0.01, 0.26, 0.1, -0.56),
  sounder: pose(-0.005, 0.03, 0.01, 0.09, 0.06, -0.34),
  kiln: pose(-0.01, 0.07, 0.0, 0.15, 0.1, -0.46),
  dart: pose(-0.025, 0.035, 0.02, 0.21, 0.08, -0.34),
};

const rel = (t: number, a: V3, dx = 0, dy = 0, dz = 0): Key => [t, a[0] + dx, a[1] + dy, a[2] + dz];
const POUCH: V3 = [-0.17, -0.34, 0.0];

interface MagPlan {
  keys: Key[];
  /** The magazine follows the hand between these times. */
  carry: [number, number];
  hidden: [number, number];
  jolts: number[];
}

/** Box or drum magazine swapped by the support hand. `s` compresses the plan to leave room after it. */
function magPlan(a: HandAnchor, out: V3, s: number, pouch: V3 = POUCH): MagPlan {
  const M = a.p;
  const O: V3 = [M[0] + out[0], M[1] + out[1], M[2] + out[2]];
  return {
    keys: [
      rel(0.14 * s, M), rel(0.21 * s, M), rel(0.33 * s, O), rel(0.47 * s, pouch), rel(0.54 * s, pouch),
      rel(0.67 * s, O, 0, 0.012, 0), rel(0.75 * s, M), rel(0.795 * s, M, out[0] * 0.22, out[1] * 0.22, out[2] * 0.22),
      rel(0.83 * s, M, -out[0] * 0.06, -out[1] * 0.06, -out[2] * 0.06), rel(1 * s, M),
    ],
    carry: [0.21 * s, 0.75 * s],
    hidden: [0.46 * s, 0.555 * s],
    jolts: [0.75 * s, 0.83 * s],
  };
}

const OUT: Partial<Record<WeaponId, V3>> = {
  latch: [0, -0.09, 0.02], bristle: [-0.105, -0.012, 0.012], sounder: [0, -0.085, 0.012], kiln: [-0.03, -0.11, 0.02],
};

interface Plans {
  partial: MagPlan;
  empty: MagPlan;
}

function plans(id: WeaponId, emptyScale: number): Plans {
  const a = GUN_ANCHORS[id];
  const out = OUT[id]!;
  const partial = magPlan(a.magHold, out, 1);
  const empty = magPlan(a.magHold, out, emptyScale);
  const C = a.charge.p;
  // The empty plan leaves the magazine seated and goes to the action instead of back to rest.
  empty.keys.pop();
  if (id === 'latch') {
    // Slap the latch lever on the left side.
    empty.keys.push(rel(0.755, C, -0.04, 0.005, 0), rel(0.815, C), rel(0.87, C, -0.025, 0, 0));
    empty.jolts.push(0.815);
  } else if (id === 'bristle' || id === 'kiln') {
    // Pull the charging handle and let it go.
    empty.keys.push(rel(0.775, C), rel(0.855, C, 0, 0, 0.052), rel(0.9, C, -0.012, 0.01, 0.05));
    empty.jolts.push(0.875);
  }
  return { partial, empty };
}

const PLANS = {
  latch: plans('latch', 0.8),
  bristle: plans('bristle', 0.84),
  sounder: plans('sounder', 0.84),
  kiln: plans('kiln', 0.86),
};

const GRIP = GUN_ANCHORS.sounder.grip.p;
const KNOB = GUN_ANCHORS.sounder.charge.p;
const BOLT_KEYS: Key[] = [
  rel(0.66, GRIP), rel(0.745, KNOB), rel(0.785, KNOB, 0, 0.02, 0), rel(0.83, KNOB, 0, 0.02, 0.062), rel(0.875, KNOB, 0, 0.02, 0),
  rel(0.905, KNOB), rel(0.99, GRIP),
];

const DART_M = GUN_ANCHORS.dart.magHold.p;
const DART_POUCH: V3 = [-0.14, -0.3, 0.03];
const DART_KEYS: Key[] = [
  rel(0.1, DART_POUCH), rel(0.3, DART_POUCH), rel(0.48, DART_M, -0.004, -0.085, 0.022), rel(0.6, DART_M),
  rel(0.645, DART_M, 0, -0.022, 0.005), rel(0.685, DART_M, 0, 0.005, 0), rel(1, DART_M),
];

const PORT = GUN_ANCHORS.bellows.magHold.p;
const PUMP = GUN_ANCHORS.bellows.support.p;
const SHELL_LOW: V3 = [-0.11, -0.19, -0.03];
const SHELL_KEYS: Key[] = [
  rel(0, SHELL_LOW), rel(0.42, PORT, -0.028, -0.06, 0.02), rel(0.66, PORT), rel(0.8, PORT, 0.004, 0.006, -0.026), rel(1, SHELL_LOW),
];
const PUMP_KEYS: Key[] = [rel(0.72, SHELL_LOW), rel(0.79, PUMP), rel(0.845, PUMP, 0, 0, 0.07), rel(0.9, PUMP), rel(1, PUMP)];

function countJolts(times: number[], p: number): number {
  let n = 0;
  for (const t of times) if (p >= t) n++;
  return n;
}

function reset(f: ReloadFrame): void {
  zeroPose(f.gun);
  f.mag.set(0, 0, 0);
  f.magVisible = true;
  f.spare.set(0, 0, 0);
  f.spareVisible = false;
  f.bolt = f.boltLift = f.pump = f.slide = 0;
  f.left.w = f.right.w = 0;
  f.left.pose = 'wrap';
  f.shell = false;
  f.jolts = 0;
}

function tilt(f: ReloadFrame, id: WeaponId, k: number): void {
  const t = RELOAD_TILT[id];
  f.gun.x = t.x * k;
  f.gun.y = t.y * k;
  f.gun.z = t.z * k;
  f.gun.rx = t.rx * k;
  f.gun.ry = t.ry * k;
  f.gun.rz = t.rz * k;
}

function magazine(f: ReloadFrame, id: 'latch' | 'bristle' | 'sounder' | 'kiln', p: number, empty: boolean): void {
  const a = GUN_ANCHORS[id];
  const plan = empty ? PLANS[id].empty : PLANS[id].partial;
  tilt(f, id, pulse(p, 0, empty ? 0.12 : 0.15, 0.85, 1));
  track(f.left.p, p, plan.keys);
  f.left.w = pulse(p, 0.02, empty ? 0.12 : 0.14, 0.86, 0.985);
  f.left.r = a.magHold.r;
  if (p >= plan.carry[0] && p < plan.carry[1]) f.mag.set(f.left.p.x - a.magHold.p[0], f.left.p.y - a.magHold.p[1], f.left.p.z - a.magHold.p[2]);
  f.magVisible = p < plan.hidden[0] || p > plan.hidden[1];
  f.jolts = countJolts(plan.jolts, p);
}

/** `shells` is how many the scattergun is topping up with. */
export function sampleReload(f: ReloadFrame, id: WeaponId, p: number, empty: boolean, shells: number): ReloadFrame {
  reset(f);
  if (p <= 0 || p >= 1) {
    // Rest pose at both ends; an empty weapon still shows its bolt locked back at the start.
    if (p <= 0 && empty) lockBack(f, id);
    return f;
  }
  const a = GUN_ANCHORS[id];
  if (id === 'latch' || id === 'bristle' || id === 'kiln' || id === 'sounder') {
    magazine(f, id, p, empty);
    if (!empty) return f;
    if (id === 'latch') {
      f.bolt = p < 0.815 ? 1 : 0;
      if (p > 0.69) {
        f.left.pose = 'open';
        f.left.r = a.charge.r;
      }
    } else if (id === 'sounder') {
      track(f.right.p, p, BOLT_KEYS);
      f.right.w = pulse(p, 0.66, 0.74, 0.92, 0.99);
      f.right.r = a.charge.r;
      f.right.pose = 'pinch';
      f.bolt = pulse(p, 0.785, 0.83, 0.84, 0.875);
      f.boltLift = 0.02 * pulse(p, 0.745, 0.785, 0.875, 0.905);
      f.jolts += countJolts([0.83, 0.875], p);
    } else {
      if (p > 0.7) {
        f.left.pose = 'pinch';
        f.left.r = a.charge.r;
      }
      f.bolt = pulse(p, 0.775, 0.855, 0.875, 0.895);
    }
  } else if (id === 'dart') {
    tilt(f, id, pulse(p, 0, 0.13, 0.8, 1));
    track(f.left.p, p, DART_KEYS);
    f.left.w = pulse(p, 0.02, 0.11, 0.8, 0.975);
    f.left.r = a.magHold.r;
    // The old magazine drops free while the support hand fetches the next.
    if (p >= 0.1 && p < 0.42) {
      const k = (p - 0.1) / 0.32;
      f.spareVisible = true;
      f.spare.set(-0.02 * k, -0.5 * k * k - 0.02 * k, 0.035 * k);
    }
    f.magVisible = p < 0.1 || p >= 0.3;
    if (p >= 0.3 && p < 0.6) f.mag.set(f.left.p.x - DART_M[0], f.left.p.y - DART_M[1], f.left.p.z - DART_M[2]);
    f.jolts = countJolts([0.6, 0.685], p);
    if (empty) {
      f.slide = p < 0.77 ? 1 : 0;
      f.jolts += countJolts([0.77], p);
    }
  } else {
    // Scattergun: feed shells one at a time, then rack if the chamber was empty.
    const start = 0.12;
    const end = empty ? 0.72 : 0.88;
    const n = Math.max(1, shells);
    tilt(f, id, pulse(p, 0, 0.13, empty ? 0.7 : 0.86, empty ? 0.84 : 1));
    f.left.w = pulse(p, 0.01, start, empty ? 0.91 : 0.89, 0.99);
    f.left.r = a.magHold.r;
    f.left.pose = 'pinch';
    if (p < start) {
      track(f.left.p, 0, SHELL_KEYS);
    } else if (p < end) {
      const x = ((p - start) / (end - start)) * n;
      const i = Math.min(n - 1, Math.floor(x));
      const u = x - i;
      track(f.left.p, u, SHELL_KEYS);
      f.shell = u > 0.04 && u < 0.76;
      f.jolts = i + (u >= 0.72 ? 1 : 0);
    } else {
      f.jolts = n;
      if (empty) {
        track(f.left.p, p, PUMP_KEYS);
        if (p > 0.755) {
          f.left.pose = 'fore';
          f.left.r = a.support.r;
        }
        f.pump = pulse(p, 0.79, 0.845, 0.85, 0.9);
        f.jolts += countJolts([0.845, 0.9], p);
      } else {
        track(f.left.p, 1, SHELL_KEYS);
        f.left.w = 1 - ramp(p, 0.89, 0.99);
      }
    }
  }
  return f;
}

/** Weapons that hold their action open when dry. */
export function lockBack(f: ReloadFrame, id: WeaponId): void {
  if (id === 'latch' || id === 'sounder') f.bolt = 1;
  else if (id === 'dart') f.slide = 1;
}

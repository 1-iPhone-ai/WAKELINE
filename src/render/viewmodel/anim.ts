/** Small animation helpers for the first-person view. Nothing here allocates per frame. */
import type { Vector3 } from 'three';

export const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
export const clampN = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerpN = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Smoothstep of t clamped to 0..1. */
export const smooth = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
export const easeOut = (t: number): number => {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
};
/** 0 before a, 1 after b, smooth between. */
export const ramp = (p: number, a: number, b: number): number => smooth((p - a) / (b - a));
/** Rises over a..b, holds, falls over c..d. */
export const pulse = (p: number, a: number, b: number, c: number, d: number): number => ramp(p, a, b) * (1 - ramp(p, c, d));

/** Frame-rate independent exponential approach that lands exactly on the target. */
export const damp = (v: number, target: number, rate: number, dt: number): number => {
  const n = target + (v - target) * Math.exp(-rate * dt);
  return Math.abs(n - target) < 0.0015 ? target : n;
};

export interface Pose {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
}

export const pose = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): Pose => ({ x, y, z, rx, ry, rz });

export function copyPose(out: Pose, a: Readonly<Pose>): Pose {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  out.rx = a.rx;
  out.ry = a.ry;
  out.rz = a.rz;
  return out;
}

export function zeroPose(out: Pose): Pose {
  out.x = out.y = out.z = out.rx = out.ry = out.rz = 0;
  return out;
}

/** out = lerp(out, to, w) */
export function mixPose(out: Pose, to: Readonly<Pose>, w: number): Pose {
  if (w === 0) return out;
  out.x += (to.x - out.x) * w;
  out.y += (to.y - out.y) * w;
  out.z += (to.z - out.z) * w;
  out.rx += (to.rx - out.rx) * w;
  out.ry += (to.ry - out.ry) * w;
  out.rz += (to.rz - out.rz) * w;
  return out;
}

export function addPose(out: Pose, a: Readonly<Pose>, w = 1): Pose {
  if (w === 0) return out;
  out.x += a.x * w;
  out.y += a.y * w;
  out.z += a.z * w;
  out.rx += a.rx * w;
  out.ry += a.ry * w;
  out.rz += a.rz * w;
  return out;
}

/** Keyframes [time, x, y, z], eased between neighbours. */
export type Key = readonly [number, number, number, number];

export function track(out: Vector3, p: number, keys: readonly Key[]): Vector3 {
  const first = keys[0]!;
  if (p <= first[0]) return out.set(first[1], first[2], first[3]);
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (p > b[0]) continue;
    const a = keys[i - 1]!;
    const s = smooth((p - a[0]) / Math.max(1e-6, b[0] - a[0]));
    return out.set(a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, a[3] + (b[3] - a[3]) * s);
  }
  const last = keys[keys.length - 1]!;
  return out.set(last[1], last[2], last[3]);
}

/** Damped spring around zero, used for recoil, landing dips and flinches. */
export class Spring {
  x = 0;
  v = 0;
  constructor(private readonly omega: number, private readonly zeta = 1) {}

  /** Add an impulse sized so a critically damped spring peaks near `peak`. */
  kick(peak: number): void {
    this.v += peak * this.omega * Math.E;
  }

  step(dt: number): number {
    if (dt <= 0) return this.x;
    const n = Math.min(24, Math.ceil(dt * 240));
    const h = dt / n;
    const w = this.omega;
    for (let i = 0; i < n; i++) {
      this.v += (-w * w * this.x - 2 * this.zeta * w * this.v) * h;
      this.x += this.v * h;
    }
    if (Math.abs(this.x) < 1e-5 && Math.abs(this.v) < 1e-4) this.x = this.v = 0;
    return this.x;
  }

  reset(): void {
    this.x = this.v = 0;
  }
}

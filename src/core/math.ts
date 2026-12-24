/** Small deterministic vector math used by the simulation (no renderer types). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clone = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });

export function copy(out: Vec3, a: Vec3): Vec3 {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}

export function set(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });

export function addScaled(out: Vec3, a: Vec3, s: number): Vec3 {
  out.x += a.x * s;
  out.y += a.y * s;
  out.z += a.z * s;
  return out;
}

export const addS = (a: Vec3, b: Vec3, s: number): Vec3 => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const lengthSq = (a: Vec3): number => a.x * a.x + a.y * a.y + a.z * a.z;
export const length = (a: Vec3): number => Math.sqrt(lengthSq(a));
export const distanceSq = (a: Vec3, b: Vec3): number => {
  const x = a.x - b.x;
  const y = a.y - b.y;
  const z = a.z - b.z;
  return x * x + y * y + z * z;
};
export const distance = (a: Vec3, b: Vec3): number => Math.sqrt(distanceSq(a, b));
/** Horizontal (XZ plane) length. */
export const hlength = (a: Vec3): number => Math.sqrt(a.x * a.x + a.z * a.z);
export const hdistance = (a: Vec3, b: Vec3): number => {
  const x = a.x - b.x;
  const z = a.z - b.z;
  return Math.sqrt(x * x + z * z);
};

export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 };
}

/** Unit horizontal direction from a to b (zero vector if coincident). */
export function hdir(a: Vec3, b: Vec3): Vec3 {
  const x = b.x - a.x;
  const z = b.z - a.z;
  const l = Math.sqrt(x * x + z * z);
  return l > 1e-9 ? { x: x / l, y: 0, z: z / l } : { x: 0, y: 0, z: 0 };
}

export const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerpN = (a: number, b: number, t: number): number => a + (b - a) * t;
export const approach = (current: number, target: number, maxDelta: number): number =>
  current < target ? Math.min(current + maxDelta, target) : Math.max(current - maxDelta, target);
export const DEG = Math.PI / 180;

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/**
 * View convention: yaw 0 looks toward -Z, positive yaw turns left (counter-clockwise seen from above),
 * positive pitch looks up. Matches a Three.js camera with rotation order YXZ.
 */
export function forwardFromAngles(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}
export const flatForward = (yaw: number): Vec3 => ({ x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) });
export const flatRight = (yaw: number): Vec3 => ({ x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) });

export const yawFromDir = (d: Vec3): number => Math.atan2(-d.x, -d.z);
export const pitchFromDir = (d: Vec3): number => Math.atan2(d.y, Math.sqrt(d.x * d.x + d.z * d.z));

/** Closest point on segment ab to p; returns the parameter t in [0,1]. */
export function closestSegmentT(a: Vec3, b: Vec3, p: Vec3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const l2 = abx * abx + aby * aby + abz * abz;
  if (l2 < 1e-12) return 0;
  return clamp(((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2, 0, 1);
}

/** Rotate a horizontal vector toward another by at most maxAngle radians, preserving length. */
export function rotateToward(v: Vec3, target: Vec3, maxAngle: number): Vec3 {
  const speed = hlength(v);
  if (speed < 1e-6 || hlength(target) < 1e-6) return clone(v);
  const a = Math.atan2(v.z, v.x);
  const b = Math.atan2(target.z, target.x);
  const d = wrapAngle(b - a);
  const na = a + clamp(d, -maxAngle, maxAngle);
  return { x: Math.cos(na) * speed, y: v.y, z: Math.sin(na) * speed };
}

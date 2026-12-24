/**
 * World solids are convex brushes: a set of outward planes (inside where n·p <= d).
 * The same data drives collision, ray tests, navigation and rendering, so what you see
 * is what blocks you and your shots.
 */
import type { Vec3 } from '../core/math';
import { cross, dot, normalize, vec } from '../core/math';

export const Flag = {
  /** Blocks movement. */
  Solid: 1,
  /** Blocks projectiles, melee and explosions. */
  Shot: 2,
  /** Blocks vision. */
  Sight: 4,
  /** Cannot be mantled, climbed or rebounded from. */
  NoMantle: 8,
  /** Part of a door (state lives in the simulation). */
  Door: 16,
} as const;

export const SOLID_ALL = Flag.Solid | Flag.Shot | Flag.Sight;
/** See-through but solid (armored glass, grating, railings). */
export const SOLID_CLEAR = Flag.Solid | Flag.Shot;

export type Material =
  | 'salt' | 'ceramic' | 'steel' | 'saffron' | 'concrete' | 'glass' | 'rust' | 'deck'
  | 'teal' | 'marker' | 'pipe' | 'rail' | 'dark' | 'roof' | 'tile' | 'cloth' | 'crate' | 'water';

export interface Brush {
  id: number;
  /** nx, ny, nz, d for each plane. */
  planes: number[];
  min: Vec3;
  max: Vec3;
  flags: number;
  mat: Material;
  tag?: string;
}

function addBevels(planes: number[], min: Vec3, max: Vec3): void {
  const axial: [number, number, number, number][] = [
    [1, 0, 0, max.x],
    [-1, 0, 0, -min.x],
    [0, 1, 0, max.y],
    [0, -1, 0, -min.y],
    [0, 0, 1, max.z],
    [0, 0, -1, -min.z],
  ];
  for (const [nx, ny, nz, d] of axial) {
    let found = false;
    for (let i = 0; i < planes.length; i += 4) {
      if ((planes[i] as number) * nx + (planes[i + 1] as number) * ny + (planes[i + 2] as number) * nz > 0.9999) {
        found = true;
        break;
      }
    }
    if (!found) planes.push(nx, ny, nz, d);
  }
}

export function boxBrush(min: Vec3, max: Vec3, mat: Material, flags: number = SOLID_ALL): Brush {
  const lo = vec(Math.min(min.x, max.x), Math.min(min.y, max.y), Math.min(min.z, max.z));
  const hi = vec(Math.max(min.x, max.x), Math.max(min.y, max.y), Math.max(min.z, max.z));
  const planes: number[] = [];
  addBevels(planes, lo, hi);
  return { id: -1, planes, min: lo, max: hi, flags, mat };
}

export type Uphill = 'x+' | 'x-' | 'z+' | 'z-';

/** A wedge whose top surface rises from min.y to max.y toward the `uphill` direction. */
export function rampBrush(min: Vec3, max: Vec3, uphill: Uphill, mat: Material, flags: number = SOLID_ALL): Brush {
  const lo = vec(Math.min(min.x, max.x), Math.min(min.y, max.y), Math.min(min.z, max.z));
  const hi = vec(Math.max(min.x, max.x), Math.max(min.y, max.y), Math.max(min.z, max.z));
  const h = hi.y - lo.y;
  const planes: number[] = [0, -1, 0, -lo.y];
  const axis = uphill[0] as 'x' | 'z';
  const sign = uphill[1] === '+' ? 1 : -1;
  const run = axis === 'x' ? hi.x - lo.x : hi.z - lo.z;
  // Low edge sits at the min side for '+', max side for '-'.
  const lowCoord = sign > 0 ? (axis === 'x' ? lo.x : lo.z) : axis === 'x' ? hi.x : hi.z;
  const len = Math.sqrt(run * run + h * h);
  const along = (-sign * h) / len;
  const up = run / len;
  const nx = axis === 'x' ? along : 0;
  const nz = axis === 'z' ? along : 0;
  const d = nx * (axis === 'x' ? lowCoord : 0) + up * lo.y + nz * (axis === 'z' ? lowCoord : 0);
  planes.push(nx, up, nz, d);
  // Side faces.
  if (axis === 'x') planes.push(0, 0, 1, hi.z, 0, 0, -1, -lo.z);
  else planes.push(1, 0, 0, hi.x, -1, 0, 0, -lo.x);
  // High end face.
  if (axis === 'x') planes.push(sign, 0, 0, sign > 0 ? hi.x : -lo.x);
  else planes.push(0, 0, sign, sign > 0 ? hi.z : -lo.z);
  addBevels(planes, lo, hi);
  return { id: -1, planes, min: lo, max: hi, flags, mat };
}

/** Box rotated by `yaw` around the vertical axis. */
export function orientedBoxBrush(center: Vec3, half: Vec3, yaw: number, mat: Material, flags: number = SOLID_ALL): Brush {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Local x axis and z axis in world space.
  const ax = vec(c, 0, -s);
  const az = vec(s, 0, c);
  const planes: number[] = [];
  const push = (n: Vec3, ext: number) => planes.push(n.x, n.y, n.z, dot(n, center) + ext);
  push(ax, half.x);
  push(vec(-ax.x, 0, -ax.z), half.x);
  push(az, half.z);
  push(vec(-az.x, 0, -az.z), half.z);
  planes.push(0, 1, 0, center.y + half.y);
  planes.push(0, -1, 0, -(center.y - half.y));
  const ex = Math.abs(ax.x) * half.x + Math.abs(az.x) * half.z;
  const ez = Math.abs(ax.z) * half.x + Math.abs(az.z) * half.z;
  const min = vec(center.x - ex, center.y - half.y, center.z - ez);
  const max = vec(center.x + ex, center.y + half.y, center.z + ez);
  addBevels(planes, min, max);
  return { id: -1, planes, min, max, flags, mat };
}

/** Regular prism (cylinder stand-in) along an axis. */
export function prismBrush(
  center: Vec3, radius: number, halfLength: number, axis: 'x' | 'y' | 'z', sides: number,
  mat: Material, flags: number = SOLID_ALL,
): Brush {
  const planes: number[] = [];
  const axisVec = axis === 'x' ? vec(1, 0, 0) : axis === 'y' ? vec(0, 1, 0) : vec(0, 0, 1);
  const u = axis === 'y' ? vec(1, 0, 0) : vec(0, 1, 0);
  const v = cross(axisVec, u);
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const n = vec(u.x * Math.cos(a) + v.x * Math.sin(a), u.y * Math.cos(a) + v.y * Math.sin(a), u.z * Math.cos(a) + v.z * Math.sin(a));
    planes.push(n.x, n.y, n.z, dot(n, center) + radius);
  }
  planes.push(axisVec.x, axisVec.y, axisVec.z, dot(axisVec, center) + halfLength);
  planes.push(-axisVec.x, -axisVec.y, -axisVec.z, -dot(axisVec, center) + halfLength);
  const outer = radius / Math.cos(Math.PI / sides);
  const ext = vec(axis === 'x' ? halfLength : outer, axis === 'y' ? halfLength : outer, axis === 'z' ? halfLength : outer);
  const min = vec(center.x - ext.x, center.y - ext.y, center.z - ext.z);
  const max = vec(center.x + ext.x, center.y + ext.y, center.z + ext.z);
  addBevels(planes, min, max);
  return { id: -1, planes, min, max, flags, mat };
}

export interface Face {
  normal: Vec3;
  verts: Vec3[];
}

function clipPolygon(poly: Vec3[], nx: number, ny: number, nz: number, d: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec3;
    const b = poly[(i + 1) % poly.length] as Vec3;
    const da = a.x * nx + a.y * ny + a.z * nz - d;
    const db = b.x * nx + b.y * ny + b.z * nz - d;
    if (da <= 1e-6) out.push(a);
    if ((da < -1e-6 && db > 1e-6) || (da > 1e-6 && db < -1e-6)) {
      const t = da / (da - db);
      out.push(vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t));
    }
  }
  return out;
}

/** Polygon faces of a brush, wound counter-clockwise seen from outside. */
export function brushFaces(b: Brush): Face[] {
  const faces: Face[] = [];
  const size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) * 2 + 1;
  const mid = vec((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);
  const p = b.planes;
  for (let i = 0; i < p.length; i += 4) {
    const n = vec(p[i] as number, p[i + 1] as number, p[i + 2] as number);
    const d = p[i + 3] as number;
    const off = dot(mid, n) - d;
    const c = vec(mid.x - n.x * off, mid.y - n.y * off, mid.z - n.z * off);
    const u = normalize(cross(Math.abs(n.y) < 0.9 ? vec(0, 1, 0) : vec(1, 0, 0), n));
    const v = cross(n, u);
    const corner = (su: number, sv: number) =>
      vec(c.x + (u.x * su + v.x * sv) * size, c.y + (u.y * su + v.y * sv) * size, c.z + (u.z * su + v.z * sv) * size);
    let poly = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    for (let j = 0; j < p.length && poly.length >= 3; j += 4) {
      if (j === i) continue;
      poly = clipPolygon(poly, p[j] as number, p[j + 1] as number, p[j + 2] as number, p[j + 3] as number);
    }
    if (poly.length < 3) continue;
    let area = 0;
    const o = poly[0] as Vec3;
    for (let k = 1; k + 1 < poly.length; k++) {
      const a1 = poly[k] as Vec3;
      const a2 = poly[k + 1] as Vec3;
      const cr = cross(vec(a1.x - o.x, a1.y - o.y, a1.z - o.z), vec(a2.x - o.x, a2.y - o.y, a2.z - o.z));
      area += dot(cr, n) / 2;
    }
    if (area > 1e-4) faces.push({ normal: n, verts: poly });
  }
  return faces;
}

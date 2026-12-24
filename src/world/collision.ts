/**
 * Swept queries against convex brushes (Quake-style plane clipping with capsule offsets),
 * accelerated by a uniform XZ grid. Used by movement, shots, vision, navigation and probes.
 */
import type { Vec3 } from '../core/math';
import { vec } from '../core/math';
import type { Brush } from './brush';
import { Flag } from './brush';

const SURFACE_EPS = 0.001;
/** A sweep that closes on a face by less than this is sliding along it, not entering it. */
const PARALLEL_EPS = 1e-6;
const CELL = 8;
const KEY_OFFSET = 4096;
const key = (cx: number, cz: number) => (cx + KEY_OFFSET) * 8192 + (cz + KEY_OFFSET);

export interface Hit {
  /** 1 means the sweep completed without touching anything. */
  fraction: number;
  /** Swept center position at the hit (or the end point). */
  point: Vec3;
  normal: Vec3;
  brush: Brush | null;
  startSolid: boolean;
}

export class CollisionWorld {
  readonly brushes: Brush[] = [];
  private enabled: boolean[] = [];
  private cells = new Map<number, number[]>();
  private stamps: number[] = [];
  private stamp = 1;

  constructor(brushes: readonly Brush[] = []) {
    for (const b of brushes) this.add(b);
  }

  add(b: Brush): number {
    const index = this.brushes.length;
    this.brushes.push(b);
    this.enabled.push(true);
    this.stamps.push(0);
    for (let cx = Math.floor(b.min.x / CELL); cx <= Math.floor(b.max.x / CELL); cx++) {
      for (let cz = Math.floor(b.min.z / CELL); cz <= Math.floor(b.max.z / CELL); cz++) {
        const k = key(cx, cz);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(index);
      }
    }
    return index;
  }

  setEnabled(index: number, on: boolean): void {
    this.enabled[index] = on;
  }

  isEnabled(index: number): boolean {
    return this.enabled[index] === true;
  }

  /**
   * Sweep a vertical capsule (center positions, radius, half of total height) from start to end.
   * Use radius = halfHeight = 0 for a ray.
   */
  trace(start: Vec3, end: Vec3, radius: number, halfHeight: number, mask: number): Hit {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dz = end.z - start.z;
    const horiz = Math.sqrt(dx * dx + dz * dz);
    if (horiz > 24) {
      const n = Math.ceil(horiz / 16);
      for (let i = 0; i < n; i++) {
        const a = vec(start.x + (dx * i) / n, start.y + (dy * i) / n, start.z + (dz * i) / n);
        const b = vec(start.x + (dx * (i + 1)) / n, start.y + (dy * (i + 1)) / n, start.z + (dz * (i + 1)) / n);
        const h = this.traceSegment(a, b, radius, halfHeight, mask);
        if (h.fraction < 1 || h.startSolid) {
          h.fraction = (i + h.fraction) / n;
          if (i > 0) h.startSolid = false;
          return h;
        }
      }
      return { fraction: 1, point: vec(end.x, end.y, end.z), normal: vec(), brush: null, startSolid: false };
    }
    return this.traceSegment(start, end, radius, halfHeight, mask);
  }

  private traceSegment(start: Vec3, end: Vec3, radius: number, halfHeight: number, mask: number): Hit {
    const hit: Hit = { fraction: 1, point: vec(end.x, end.y, end.z), normal: vec(), brush: null, startSolid: false };
    const hy = Math.max(halfHeight, radius);
    const minX = Math.min(start.x, end.x) - radius - 0.01;
    const maxX = Math.max(start.x, end.x) + radius + 0.01;
    const minY = Math.min(start.y, end.y) - hy - 0.01;
    const maxY = Math.max(start.y, end.y) + hy + 0.01;
    const minZ = Math.min(start.z, end.z) - radius - 0.01;
    const maxZ = Math.max(start.z, end.z) + radius + 0.01;
    const stamp = ++this.stamp;
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++) {
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++) {
        const list = this.cells.get(key(cx, cz));
        if (!list) continue;
        for (let li = 0; li < list.length; li++) {
          const idx = list[li] as number;
          if (this.stamps[idx] === stamp) continue;
          this.stamps[idx] = stamp;
          if (!this.enabled[idx]) continue;
          const b = this.brushes[idx] as Brush;
          if ((b.flags & mask) === 0) continue;
          if (b.min.x > maxX || b.max.x < minX || b.min.y > maxY || b.max.y < minY || b.min.z > maxZ || b.max.z < minZ) continue;
          this.clip(b, start, end, radius, halfHeight, hit);
        }
      }
    }
    if (hit.fraction < 1) {
      hit.point.x = start.x + (end.x - start.x) * hit.fraction;
      hit.point.y = start.y + (end.y - start.y) * hit.fraction;
      hit.point.z = start.z + (end.z - start.z) * hit.fraction;
    }
    return hit;
  }

  private clip(b: Brush, start: Vec3, end: Vec3, radius: number, halfHeight: number, hit: Hit): void {
    const p = b.planes;
    const seg = halfHeight > radius ? halfHeight - radius : 0;
    let enter = -1;
    let leave = 1;
    let startOut = false;
    let getOut = false;
    let clipIndex = -1;
    for (let i = 0; i < p.length; i += 4) {
      const nx = p[i] as number;
      const ny = p[i + 1] as number;
      const nz = p[i + 2] as number;
      const dist = (p[i + 3] as number) + radius + seg * Math.abs(ny);
      const d1 = start.x * nx + start.y * ny + start.z * nz - dist;
      const d2 = end.x * nx + end.y * ny + end.z * nz - dist;
      if (d2 > 0) getOut = true;
      if (d1 > 0) startOut = true;
      if (d1 > 0 && (d2 >= SURFACE_EPS || d2 >= d1 - PARALLEL_EPS)) return;
      if (d1 <= 0 && d2 <= 0) continue;
      if (d1 > d2) {
        let f = (d1 - SURFACE_EPS) / (d1 - d2);
        if (f < 0) f = 0;
        if (f > enter) {
          enter = f;
          clipIndex = i;
        }
      } else {
        let f = (d1 + SURFACE_EPS) / (d1 - d2);
        if (f > 1) f = 1;
        if (f < leave) leave = f;
      }
    }
    if (!startOut) {
      hit.startSolid = true;
      if (!getOut) {
        hit.fraction = 0;
        hit.brush = b;
      }
      return;
    }
    if (enter < leave && enter > -1 && enter < hit.fraction) {
      hit.fraction = Math.max(0, enter);
      hit.normal.x = p[clipIndex] as number;
      hit.normal.y = p[clipIndex + 1] as number;
      hit.normal.z = p[clipIndex + 2] as number;
      hit.brush = b;
    }
  }

  /** Thin ray. A ray starting inside a solid reports fraction 0. */
  ray(from: Vec3, to: Vec3, mask: number = Flag.Shot): Hit {
    const h = this.trace(from, to, 0, 0, mask);
    if (h.startSolid) {
      h.fraction = 0;
      h.point = vec(from.x, from.y, from.z);
    }
    return h;
  }

  lineClear(from: Vec3, to: Vec3, mask: number = Flag.Shot): boolean {
    const h = this.ray(from, to, mask);
    return h.fraction >= 1 && !h.startSolid;
  }

  /** True when a capsule centred at `center` penetrates any matching solid. */
  overlaps(center: Vec3, radius: number, halfHeight: number, mask: number = Flag.Solid): boolean {
    const hy = Math.max(halfHeight, radius);
    const seg = halfHeight > radius ? halfHeight - radius : 0;
    const stamp = ++this.stamp;
    for (let cx = Math.floor((center.x - radius) / CELL); cx <= Math.floor((center.x + radius) / CELL); cx++) {
      for (let cz = Math.floor((center.z - radius) / CELL); cz <= Math.floor((center.z + radius) / CELL); cz++) {
        const list = this.cells.get(key(cx, cz));
        if (!list) continue;
        for (let li = 0; li < list.length; li++) {
          const idx = list[li] as number;
          if (this.stamps[idx] === stamp) continue;
          this.stamps[idx] = stamp;
          if (!this.enabled[idx]) continue;
          const b = this.brushes[idx] as Brush;
          if ((b.flags & mask) === 0) continue;
          if (b.min.x > center.x + radius || b.max.x < center.x - radius) continue;
          if (b.min.y > center.y + hy || b.max.y < center.y - hy) continue;
          if (b.min.z > center.z + radius || b.max.z < center.z - radius) continue;
          const p = b.planes;
          let inside = true;
          for (let i = 0; i < p.length; i += 4) {
            const ny = p[i + 1] as number;
            const d =
              center.x * (p[i] as number) + center.y * ny + center.z * (p[i + 2] as number) -
              ((p[i + 3] as number) + radius + seg * Math.abs(ny));
            if (d > -0.003) {
              inside = false;
              break;
            }
          }
          if (inside) return true;
        }
      }
    }
    return false;
  }

  /** Highest walkable surface under (x, fromY, z) within maxDrop, using a thin ray. */
  groundAt(x: number, fromY: number, z: number, maxDrop: number, mask: number = Flag.Solid): { y: number; normal: Vec3; brush: Brush } | null {
    const h = this.trace(vec(x, fromY, z), vec(x, fromY - maxDrop, z), 0, 0, mask);
    if (h.fraction >= 1 || h.startSolid || !h.brush) return null;
    return { y: h.point.y, normal: h.normal, brush: h.brush };
  }
}

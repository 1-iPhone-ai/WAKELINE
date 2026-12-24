/**
 * Turns collision brushes into merged, textured meshes (one per material and map chunk).
 * Faces buried inside other opaque brushes are skipped; walls get a soft occlusion gradient,
 * climbable ledges a bright lip and glass a steel frame.
 */
import { Color, Matrix4, Mesh } from 'three';
import type { BufferGeometry, Material as ThreeMaterial } from 'three';
import type { Vec3 } from '../core/math';
import { vec } from '../core/math';
import { brushFaces, Flag } from '../world/brush';
import type { Brush, Face, Material } from '../world/brush';
import type { MapDef } from '../world/map';
import { batchParts } from './batching';
import { GeoBuilder, lin } from './geometry';
import type { MaterialLibrary } from './materials';
import { TILE } from './materials';

export type BucketMaterial = Material | 'trim';

export interface MapInfo {
  /** Height of the main ground plane. */
  groundY: number;
  /** Ground footprint covered by floor brushes. */
  floor: { x0: number; x1: number; z0: number; z1: number };
  center: Vec3;
  /** Larger horizontal size of the playable bounds. */
  extent: number;
  /** Highest point of any brush. */
  top: number;
}

export function analyzeMap(map: MapDef): MapInfo {
  const areas = new Map<number, number>();
  let top = 4;
  for (const b of map.brushes) {
    top = Math.max(top, b.max.y);
    const area = (b.max.x - b.min.x) * (b.max.z - b.min.z);
    if (area < 80 || !(b.flags & Flag.Solid)) continue;
    const y = Math.round(b.max.y * 20) / 20;
    areas.set(y, (areas.get(y) ?? 0) + area);
  }
  let groundY = 0;
  let best = 0;
  for (const [y, a] of areas) {
    if (a > best) {
      best = a;
      groundY = y;
    }
  }
  const floor = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const b of map.brushes) {
    if (b.max.y > groundY + 0.06 || (b.max.x - b.min.x) * (b.max.z - b.min.z) < 20) continue;
    floor.x0 = Math.min(floor.x0, b.min.x);
    floor.x1 = Math.max(floor.x1, b.max.x);
    floor.z0 = Math.min(floor.z0, b.min.z);
    floor.z1 = Math.max(floor.z1, b.max.z);
  }
  const bounds = map.bounds;
  if (!Number.isFinite(floor.x0)) {
    floor.x0 = bounds.min.x;
    floor.x1 = bounds.max.x;
    floor.z0 = bounds.min.z;
    floor.z1 = bounds.max.z;
  }
  return {
    groundY,
    floor,
    center: vec((bounds.min.x + bounds.max.x) / 2, groundY, (bounds.min.z + bounds.max.z) / 2),
    extent: Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z),
    top,
  };
}

/** Geometry grouped by material and (on large maps) by grid cell for frustum culling. */
export class MeshBuckets {
  private readonly builders = new Map<string, { mat: BucketMaterial; g: GeoBuilder }>();

  constructor(private readonly chunk: number) {}

  get(mat: BucketMaterial, x: number, z: number): GeoBuilder {
    const key = this.chunk > 0 ? `${mat}:${Math.floor(x / this.chunk)}:${Math.floor(z / this.chunk)}` : mat;
    let b = this.builders.get(key);
    if (!b) {
      b = { mat, g: new GeoBuilder() };
      this.builders.set(key, b);
    }
    return b.g;
  }

  /** One mesh per material; on large maps one batch per material, culled chunk by chunk. */
  finalize(lib: MaterialLibrary): Mesh[] {
    const byMaterial = new Map<BucketMaterial, BufferGeometry[]>();
    for (const { mat, g } of this.builders.values()) {
      if (!g.vertexCount) continue;
      let list = byMaterial.get(mat);
      if (!list) byMaterial.set(mat, (list = []));
      list.push(g.build({ uv: mat !== 'trim', glow: mat === 'trim' }));
    }
    this.builders.clear();
    const meshes: Mesh[] = [];
    for (const [mat, geometries] of byMaterial) {
      const material: ThreeMaterial = mat === 'trim' ? (this.chunk > 0 ? lib.farTrim : lib.trim) : lib.get(mat);
      let mesh: Mesh;
      if (this.chunk > 0) {
        const identity = new Matrix4();
        mesh = batchParts(geometries.map((geometry) => ({ geometry, matrix: identity })), material).mesh;
        for (const geometry of geometries) geometry.dispose();
      } else mesh = new Mesh(geometries[0], material);
      const see = mat === 'glass' || mat === 'water';
      mesh.receiveShadow = !see;
      mesh.castShadow = !see;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      if (see) mesh.renderOrder = 1;
      meshes.push(mesh);
    }
    return meshes;
  }
}

// ---------------------------------------------------------------- occlusion

const OCC_CELL = 4;
const occKey = (x: number, z: number) => (x + 4096) * 8192 + (z + 4096);

const isOccluder = (b: Brush): boolean =>
  (b.flags & Flag.Sight) !== 0 && !(b.flags & Flag.Door) && b.mat !== 'glass' && b.mat !== 'water' && b.mat !== 'rail';

class Occluders {
  private readonly cells = new Map<number, Brush[]>();

  constructor(brushes: readonly Brush[]) {
    for (const b of brushes) {
      if (!isOccluder(b)) continue;
      for (let cx = Math.floor(b.min.x / OCC_CELL); cx <= Math.floor(b.max.x / OCC_CELL); cx++) {
        for (let cz = Math.floor(b.min.z / OCC_CELL); cz <= Math.floor(b.max.z / OCC_CELL); cz++) {
          const k = occKey(cx, cz);
          let list = this.cells.get(k);
          if (!list) this.cells.set(k, (list = []));
          list.push(b);
        }
      }
    }
  }

  covered(x: number, y: number, z: number, self: Brush): boolean {
    const list = this.cells.get(occKey(Math.floor(x / OCC_CELL), Math.floor(z / OCC_CELL)));
    if (!list) return false;
    for (const b of list) {
      if (b === self) continue;
      if (x < b.min.x - 0.001 || x > b.max.x + 0.001 || y < b.min.y - 0.001 || y > b.max.y + 0.001 || z < b.min.z - 0.001 || z > b.max.z + 0.001) continue;
      const p = b.planes;
      let inside = true;
      for (let i = 0; i < p.length; i += 4) {
        if (p[i]! * x + p[i + 1]! * y + p[i + 2]! * z - p[i + 3]! > 0.001) {
          inside = false;
          break;
        }
      }
      if (inside) return true;
    }
    return false;
  }
}

/** True when every sample just outside the face lies inside another opaque brush. */
function faceHidden(face: Face, brush: Brush, occ: Occluders): boolean {
  const v = face.verts;
  const n = face.normal;
  const off = 0.006;
  const test = (x: number, y: number, z: number) => occ.covered(x + n.x * off, y + n.y * off, z + n.z * off, brush);
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of v) {
    cx += p.x / v.length;
    cy += p.y / v.length;
    cz += p.z / v.length;
  }
  for (const p of v) {
    const d = Math.hypot(cx - p.x, cy - p.y, cz - p.z) || 1;
    const t = Math.min(1, 0.015 / d);
    if (!test(p.x + (cx - p.x) * t, p.y + (cy - p.y) * t, p.z + (cz - p.z) * t)) return false;
  }
  const a = v[0]!;
  for (let i = 1; i + 1 < v.length; i++) {
    const b = v[i]!;
    const c = v[i + 1]!;
    const size = Math.max(
      Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z),
      Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z),
      Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z),
    );
    const k = Math.max(1, Math.min(24, Math.ceil(size / 0.6)));
    const sample = (s: number, t: number) =>
      test(a.x + (b.x - a.x) * s + (c.x - a.x) * t, a.y + (b.y - a.y) * s + (c.y - a.y) * t, a.z + (b.z - a.z) * s + (c.z - a.z) * t);
    for (let s = 0; s < k; s++) {
      for (let t = 0; t < k - s; t++) {
        if (!sample((s + 1 / 3) / k, (t + 1 / 3) / k)) return false;
        if (s + t < k - 1 && !sample((s + 2 / 3) / k, (t + 2 / 3) / k)) return false;
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------- polygon helpers

/** Keep the part of a polygon with n.p <= d. */
function clipPoly(poly: readonly Vec3[], nx: number, ny: number, nz: number, d: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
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

interface Basis {
  u: Vec3;
  v: Vec3;
}

/** Texture axes for a face: world-aligned on floors, horizontal/vertical on walls. */
function faceBasis(n: Vec3): Basis {
  if (Math.abs(n.y) > 0.9) return { u: vec(1, 0, 0), v: vec(0, 0, -1) };
  const l = Math.hypot(n.x, n.z) || 1;
  const u = vec(n.z / l, 0, -n.x / l);
  return { u, v: vec(n.y * u.z - n.z * u.y, n.z * u.x - n.x * u.z, n.x * u.y - n.y * u.x) };
}

function emitPolygon(
  g: GeoBuilder, poly: readonly Vec3[], n: Vec3, basis: Basis, tile: number, color: (p: Vec3) => Color, offset = 0, glow = 0,
): void {
  if (poly.length < 3) return;
  const push = (p: Vec3) => {
    const q = offset ? vec(p.x + n.x * offset, p.y + n.y * offset, p.z + n.z * offset) : p;
    g.vertex(q, n, color(p), glow, (p.x * basis.u.x + p.y * basis.u.y + p.z * basis.u.z) / tile, (p.x * basis.v.x + p.y * basis.v.y + p.z * basis.v.z) / tile);
  };
  for (let i = 1; i + 1 < poly.length; i++) {
    push(poly[0]!);
    push(poly[i]!);
    push(poly[i + 1]!);
  }
}

// ---------------------------------------------------------------- brushes

const LIP: Partial<Record<Material, string>> = {
  ceramic: '#31466b', tile: '#31466b', steel: '#eda53a', deck: '#eda53a', rust: '#eda53a', concrete: '#e9e2d3', teal: '#e9e2d3',
};

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const smooth = (t: number): number => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

function addBrush(b: Brush, buckets: MeshBuckets, occ: Occluders): void {
  const cx = (b.min.x + b.max.x) / 2;
  const cz = (b.min.z + b.max.z) / 2;
  const g = buckets.get(b.mat, cx, cz);
  const tile = TILE[b.mat];
  const height = b.max.y - b.min.y;
  const tintValue = 0.95 + hash(b.id + 1) * 0.08;
  const tint = new Color(tintValue, tintValue, tintValue);
  const flat = () => tint;
  const shadeAt = new Color();
  const gradient = (p: Vec3) => shadeAt.copy(tint).multiplyScalar(0.66 + 0.34 * smooth((p.y - b.min.y) / 1.1));
  const under = tint.clone().multiplyScalar(0.6);

  for (const face of brushFaces(b)) {
    const n = face.normal;
    if (b.mat !== 'glass' && b.mat !== 'water' && faceHidden(face, b, occ)) continue;
    const basis = faceBasis(n);
    const vertical = Math.abs(n.y) < 0.3;
    if (n.y < -0.7) {
      emitPolygon(g, face.verts, n, basis, tile, () => under);
      continue;
    }
    if (!vertical || height < 0.3 || b.mat === 'glass' || b.mat === 'rail') {
      emitPolygon(g, face.verts, n, basis, tile, flat);
    } else {
      const split = b.min.y + 1.1;
      if (b.max.y <= split + 0.05) emitPolygon(g, face.verts, n, basis, tile, gradient);
      else {
        emitPolygon(g, clipPoly(face.verts, 0, 1, 0, split), n, basis, tile, gradient);
        emitPolygon(g, clipPoly(face.verts, 0, -1, 0, -split), n, basis, tile, flat);
      }
    }
    if (vertical) decorateWall(b, face, basis, buckets);
  }
}

/** Lips, skirting and frames drawn a few millimeters proud of a wall face. */
function decorateWall(b: Brush, face: Face, basis: Basis, buckets: MeshBuckets): void {
  const n = face.normal;
  let u0 = Infinity;
  let u1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of face.verts) {
    const u = p.x * basis.u.x + p.z * basis.u.z;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  const width = u1 - u0;
  const height = b.max.y - b.min.y;
  const trim = buckets.get('trim', (b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2);
  const strip = (poly: Vec3[], color: string, glow = 0) => {
    const c = lin(color);
    emitPolygon(trim, poly, n, basis, 1, () => c, 0.004, glow);
  };
  if (b.mat === 'glass') {
    if (width < 0.5 || y1 - y0 < 0.6) return;
    const u = basis.u;
    strip(clipPoly(face.verts, 0, 1, 0, y0 + 0.07), '#26395a');
    strip(clipPoly(face.verts, 0, -1, 0, -(y1 - 0.07)), '#26395a');
    strip(clipPoly(face.verts, u.x, 0, u.z, u0 + 0.06), '#26395a');
    strip(clipPoly(face.verts, -u.x, 0, -u.z, -(u1 - 0.06)), '#26395a');
    for (let at = u0 + 1.8; at < u1 - 0.9; at += 1.8) {
      strip(clipPoly(clipPoly(face.verts, u.x, 0, u.z, at + 0.035), -u.x, 0, -u.z, -(at - 0.035)), '#26395a');
    }
    return;
  }
  const lip = LIP[b.mat];
  if (lip && width > 0.5 && height >= 0.25 && height <= 2.4 && Math.abs(y1 - b.max.y) < 0.01) {
    strip(clipPoly(face.verts, 0, -1, 0, -(y1 - 0.06)), lip);
  }
  if (b.mat === 'ceramic' && height > 2.4 && width > 0.8 && Math.abs(y0 - b.min.y) < 0.01) {
    strip(clipPoly(face.verts, 0, 1, 0, y0 + 0.16), '#2a3c5e');
    if (Math.abs(y1 - b.max.y) < 0.01) strip(clipPoly(face.verts, 0, -1, 0, -(y1 - 0.14)), '#2a3c5e');
  }
}

/** Append every static brush (doors are separate meshes). */
export function addBrushes(map: MapDef, buckets: MeshBuckets): void {
  const occ = new Occluders(map.brushes);
  for (const b of map.brushes) {
    if (b.flags & Flag.Door) continue;
    addBrush(b, buckets, occ);
  }
}

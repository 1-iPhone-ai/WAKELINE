/**
 * Small triangle-soup builder used for the merged map, characters, devices and pickups.
 * Faces are flat shaded unless a smooth primitive says otherwise. Colors are linear RGB.
 */
import { BufferAttribute, BufferGeometry, Color, CylinderGeometry, Matrix3, Matrix4, Vector3 } from 'three';

export interface P3 {
  x: number;
  y: number;
  z: number;
}

const colorCache = new Map<string, Color>();

/** sRGB hex to the linear working color (cached; do not mutate the result). */
export function lin(hex: string): Color {
  let c = colorCache.get(hex);
  if (!c) colorCache.set(hex, (c = new Color(hex)));
  return c;
}

/** A brightness-scaled copy of a color. */
export const shade = (c: Color, f: number): Color => c.clone().multiplyScalar(f);

export interface BuildOptions {
  uv?: boolean;
  glow?: boolean;
  skin?: boolean;
}

export class GeoBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly glows: number[] = [];
  private readonly bones: number[] = [];
  /** Skin bone assigned to vertices added from now on. */
  bone = 0;
  private readonly matrix = new Matrix4();
  private readonly normalMatrix = new Matrix3();
  private transformed = false;
  private readonly v = new Vector3();

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  /** Transform every following vertex by `m` (null restores identity). */
  setTransform(m: Matrix4 | null): void {
    if (!m) {
      this.transformed = false;
      return;
    }
    this.matrix.copy(m);
    this.normalMatrix.getNormalMatrix(m);
    this.transformed = true;
  }

  vertex(p: P3, n: P3, color: Color, glow = 0, u = 0, v = 0): void {
    if (this.transformed) {
      this.v.set(p.x, p.y, p.z).applyMatrix4(this.matrix);
      this.positions.push(this.v.x, this.v.y, this.v.z);
      this.v.set(n.x, n.y, n.z).applyMatrix3(this.normalMatrix).normalize();
      this.normals.push(this.v.x, this.v.y, this.v.z);
    } else {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
    }
    this.colors.push(color.r, color.g, color.b);
    this.uvs.push(u, v);
    this.glows.push(glow);
    this.bones.push(this.bone);
  }

  /** Flat triangle, counter-clockwise seen from outside. */
  triangle(a: P3, b: P3, c: P3, color: Color, glow = 0): void {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const acx = c.x - a.x;
    const acy = c.y - a.y;
    const acz = c.z - a.z;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) return;
    nx /= l;
    ny /= l;
    nz /= l;
    const n = { x: nx, y: ny, z: nz };
    this.vertex(a, n, color, glow);
    this.vertex(b, n, color, glow);
    this.vertex(c, n, color, glow);
  }

  quad(a: P3, b: P3, c: P3, d: P3, color: Color, glow = 0): void {
    this.triangle(a, b, c, color, glow);
    this.triangle(a, c, d, color, glow);
  }

  /** Axis-aligned box from its centre and full size. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: Color, glow = 0): void {
    const x0 = cx - sx / 2;
    const x1 = cx + sx / 2;
    const y0 = cy - sy / 2;
    const y1 = cy + sy / 2;
    const z0 = cz - sz / 2;
    const z1 = cz + sz / 2;
    const p = (x: number, y: number, z: number): P3 => ({ x, y, z });
    this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), color, glow);
    this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), color, glow);
    this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), color, glow);
    this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), color, glow);
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), color, glow);
    this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), color, glow);
  }

  /**
   * Tapered n-gon prism between two horizontal rings. Ring centres may differ (a sheared limb).
   * `rx`/`rz` are radii measured to the corners.
   */
  frustum(
    y0: number, rx0: number, rz0: number, y1: number, rx1: number, rz1: number, sides: number, color: Color,
    glow = 0, opts: { cx0?: number; cz0?: number; cx1?: number; cz1?: number; capTop?: boolean; capBottom?: boolean; phase?: number } = {},
  ): void {
    const { cx0 = 0, cz0 = 0, cx1 = 0, cz1 = 0, capTop = true, capBottom = true } = opts;
    const phase = opts.phase ?? Math.PI / sides;
    const ring = (y: number, rx: number, rz: number, cx: number, cz: number, i: number): P3 => {
      const a = phase + (i / sides) * Math.PI * 2;
      return { x: cx + Math.cos(a) * rx, y, z: cz + Math.sin(a) * rz };
    };
    const top = { x: cx1, y: y1, z: cz1 };
    const bottom = { x: cx0, y: y0, z: cz0 };
    for (let i = 0; i < sides; i++) {
      const a = ring(y0, rx0, rz0, cx0, cz0, i);
      const b = ring(y0, rx0, rz0, cx0, cz0, i + 1);
      const c = ring(y1, rx1, rz1, cx1, cz1, i + 1);
      const d = ring(y1, rx1, rz1, cx1, cz1, i);
      this.quad(a, d, c, b, color, glow);
      if (capTop) this.triangle(top, c, d, color, glow);
      if (capBottom) this.triangle(bottom, a, b, color, glow);
    }
  }

  /** Smooth-shaded ellipsoid. */
  ellipsoid(
    cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: Color, glow = 0,
    wSeg = 10, hSeg = 7, hemisphere: 'full' | 'top' | 'bottom' = 'full',
  ): void {
    const lat0 = hemisphere === 'top' ? 0 : -Math.PI / 2;
    const lat1 = hemisphere === 'bottom' ? 0 : Math.PI / 2;
    const point = (i: number, j: number): [P3, P3] => {
      const lon = (i / wSeg) * Math.PI * 2;
      const lat = lat0 + ((lat1 - lat0) * j) / hSeg;
      const ux = Math.cos(lat) * Math.cos(lon);
      const uy = Math.sin(lat);
      const uz = Math.cos(lat) * Math.sin(lon);
      const n = { x: ux / rx, y: uy / ry, z: uz / rz };
      const l = Math.hypot(n.x, n.y, n.z) || 1;
      return [{ x: cx + ux * rx, y: cy + uy * ry, z: cz + uz * rz }, { x: n.x / l, y: n.y / l, z: n.z / l }];
    };
    for (let j = 0; j < hSeg; j++) {
      for (let i = 0; i < wSeg; i++) {
        const [a, na] = point(i, j);
        const [b, nb] = point(i + 1, j);
        const [c, nc] = point(i + 1, j + 1);
        const [d, nd] = point(i, j + 1);
        // Increasing longitude runs clockwise seen from above, so wind a, d, c, b.
        this.vertex(a, na, color, glow);
        this.vertex(d, nd, color, glow);
        this.vertex(c, nc, color, glow);
        this.vertex(a, na, color, glow);
        this.vertex(c, nc, color, glow);
        this.vertex(b, nb, color, glow);
      }
    }
  }

  /** Flat-sided cylinder (or cone) between two points. */
  cylinder(a: P3, b: P3, ra: number, rb: number, sides: number, color: Color, glow = 0, caps = true): void {
    const axis = new Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = axis.length();
    if (len < 1e-6) return;
    axis.divideScalar(len);
    const u = new Vector3(Math.abs(axis.y) < 0.95 ? 0 : 1, Math.abs(axis.y) < 0.95 ? 1 : 0, 0).cross(axis).normalize();
    const w = new Vector3().crossVectors(axis, u);
    const ring = (c: P3, r: number, i: number): P3 => {
      const t = (i / sides) * Math.PI * 2;
      const cs = Math.cos(t) * r;
      const sn = Math.sin(t) * r;
      return { x: c.x + u.x * cs + w.x * sn, y: c.y + u.y * cs + w.y * sn, z: c.z + u.z * cs + w.z * sn };
    };
    for (let i = 0; i < sides; i++) {
      const p0 = ring(a, ra, i);
      const p1 = ring(a, ra, i + 1);
      const p2 = ring(b, rb, i + 1);
      const p3 = ring(b, rb, i);
      this.quad(p0, p1, p2, p3, color, glow);
      if (caps) {
        this.triangle(a, p1, p0, color, glow);
        this.triangle(b, p3, p2, color, glow);
      }
    }
  }

  /** Extrude a convex polygon given in the XY plane along Z (thin plates, fins, sails). */
  extrude(points: readonly [number, number][], z0: number, z1: number, color: Color, glow = 0): void {
    const n = points.length;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % n]!;
      area += a[0] * b[1] - b[0] * a[1];
    }
    const ccw = area > 0 ? points : [...points].reverse();
    const front = ccw.map(([x, y]) => ({ x, y, z: z1 }));
    const back = ccw.map(([x, y]) => ({ x, y, z: z0 }));
    for (let i = 1; i + 1 < n; i++) {
      this.triangle(front[0]!, front[i]!, front[i + 1]!, color, glow);
      this.triangle(back[0]!, back[i + 1]!, back[i]!, color, glow);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.quad(back[i]!, back[j]!, front[j]!, front[i]!, color, glow);
    }
  }

  build(opts: BuildOptions = {}): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3));
    if (opts.uv) g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uvs), 2));
    if (opts.glow) g.setAttribute('glow', new BufferAttribute(new Float32Array(this.glows), 1));
    if (opts.skin) {
      const n = this.bones.length;
      const index = new Uint16Array(n * 4);
      const weight = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        index[i * 4] = this.bones[i]!;
        weight[i * 4] = 1;
      }
      g.setAttribute('skinIndex', new BufferAttribute(index, 4));
      g.setAttribute('skinWeight', new BufferAttribute(weight, 4));
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** Open tube whose opacity fades out toward the top (unit height, centred), for beacons. */
export function fadingTube(): BufferGeometry {
  const geometry = new CylinderGeometry(0.09, 0.09, 1, 8, 4, true);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 4);
  for (let i = 0; i < position.count; i++) colors.set([1, 1, 1, Math.pow(0.5 - position.getY(i), 1.4)], i * 4);
  geometry.setAttribute('color', new BufferAttribute(colors, 4));
  return geometry;
}

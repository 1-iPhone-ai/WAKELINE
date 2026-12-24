/**
 * Procedural hard-surface geometry. Parts are vertex coloured and merged per material layer,
 * so a whole weapon costs a handful of draw calls.
 */
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, CircleGeometry, Color, CylinderGeometry, Euler,
  ExtrudeGeometry, Group, IcosahedronGeometry, Matrix4, Mesh, Path, Quaternion, RingGeometry, Shape, SphereGeometry,
  TorusGeometry, Vector3,
} from 'three';
import type { Material } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Material layers: painted surfaces, bare metal and unlit light sources. */
export type Layer = 'matte' | 'metal' | 'glow';
export type LayerMaterials = Readonly<Record<Layer, Material>>;
export type Axis = 'x' | 'y' | 'z';
export type ProfilePoint = readonly [z: number, y: number];

const LAYERS: readonly Layer[] = ['matte', 'metal', 'glow'];
const scratchColor = new Color();
const scratchMatrix = new Matrix4();
const scratchEuler = new Euler();
const scratchQuat = new Quaternion();
const scratchDir = new Vector3();
const UP = new Vector3(0, 1, 0);

export interface Rot {
  rx?: number;
  ry?: number;
  rz?: number;
}

export class Part {
  private readonly bins: Record<Layer, BufferGeometry[]> = { matte: [], metal: [], glow: [] };

  /** `fine` selects first-person tessellation; otherwise the cheaper third-person one. */
  constructor(readonly fine: boolean = true) {}

  private segments(n: number): number {
    return this.fine ? n : Math.max(5, Math.round(n * 0.5));
  }

  /** Bake a geometry into the part: optional rotation (XYZ order), then translation. */
  add(geo: BufferGeometry, color: string, layer: Layer, x: number, y: number, z: number, rot?: Rot): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.deleteAttribute('uv');
    g.clearGroups();
    if (rot) g.applyMatrix4(scratchMatrix.makeRotationFromEuler(scratchEuler.set(rot.rx ?? 0, rot.ry ?? 0, rot.rz ?? 0, 'XYZ')));
    g.translate(x, y, z);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    scratchColor.set(color);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = scratchColor.r;
      colors[i * 3 + 1] = scratchColor.g;
      colors[i * 3 + 2] = scratchColor.b;
    }
    g.setAttribute('color', new BufferAttribute(colors, 3));
    this.bins[layer].push(g);
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, color: string, layer: Layer = 'matte', rot?: Rot): this {
    return this.add(new BoxGeometry(w, h, d), color, layer, x, y, z, rot);
  }

  /** Box with softened edges (plain box in third-person detail). */
  rbox(w: number, h: number, d: number, x: number, y: number, z: number, color: string, layer: Layer = 'matte', radius = 0.004, rot?: Rot): this {
    const geo = this.fine ? new RoundedBoxGeometry(w, h, d, 1, radius) : new BoxGeometry(w, h, d);
    return this.add(geo, color, layer, x, y, z, rot);
  }

  /**
   * Cylinder or cone along an axis. `rEnd` is the radius at the +axis end, except for axis 'z'
   * where it is at the far (-Z, muzzle) end.
   */
  cyl(
    rEnd: number, rStart: number, length: number, x: number, y: number, z: number, color: string,
    layer: Layer = 'metal', axis: Axis = 'z', sides = 12, open = false,
  ): this {
    const make = (k: number) => {
      const geo = new CylinderGeometry(rEnd * k, rStart * k, length, this.segments(sides), 1, open);
      if (axis === 'z') geo.rotateX(-Math.PI / 2);
      else if (axis === 'x') geo.rotateZ(-Math.PI / 2);
      return geo;
    };
    // Open tubes get an inside, so looking into one does not show straight through it.
    if (open && this.fine) this.add(insideOut(make(0.93)), color, layer, x, y, z);
    return this.add(make(1), color, layer, x, y, z);
  }

  /** Partial tube around the Z axis; theta 0 is up, positive toward +x. */
  arcShell(r: number, length: number, x: number, y: number, z: number, thetaStart: number, thetaLength: number, color: string, layer: Layer = 'matte', rEnd = r, sides = 10): this {
    const geo = new CylinderGeometry(rEnd, r, length, this.segments(sides), 1, true, thetaStart, thetaLength);
    geo.rotateX(-Math.PI / 2);
    return this.add(geo, color, layer, x, y, z);
  }

  /** Rounded rod between two points: fingers and wrists. */
  capsule(a: readonly [number, number, number], b: readonly [number, number, number], radius: number, color: string, layer: Layer = 'matte'): this {
    scratchDir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const length = scratchDir.length();
    const geo = new CapsuleGeometry(radius, length, this.fine ? 2 : 1, this.fine ? 8 : 5);
    geo.applyQuaternion(scratchQuat.setFromUnitVectors(UP, scratchDir.divideScalar(length || 1)));
    return this.add(geo, color, layer, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  }

  torus(radius: number, tube: number, x: number, y: number, z: number, color: string, layer: Layer = 'metal', axis: Axis = 'z', sides = 20, arc = Math.PI * 2, rot?: Rot): this {
    const geo = new TorusGeometry(radius, tube, this.fine ? 6 : 4, this.segments(sides), arc);
    if (axis === 'y') geo.rotateX(Math.PI / 2);
    else if (axis === 'x') geo.rotateY(Math.PI / 2);
    return this.add(geo, color, layer, x, y, z, rot);
  }

  sphere(radius: number, x: number, y: number, z: number, color: string, layer: Layer = 'matte', sides = 10): this {
    return this.add(new SphereGeometry(radius, this.segments(sides), this.segments(Math.round(sides * 0.7))), color, layer, x, y, z);
  }

  gem(radius: number, detail: number, x: number, y: number, z: number, color: string, layer: Layer = 'metal'): this {
    return this.add(new IcosahedronGeometry(radius, detail), color, layer, x, y, z);
  }

  /** Flat disc facing +Z (toward the eye). */
  disc(radius: number, x: number, y: number, z: number, color: string, layer: Layer = 'glow', sides = 14): this {
    return this.add(new CircleGeometry(radius, this.segments(sides)), color, layer, x, y, z);
  }

  /** Flat ring facing +Z. */
  halo(inner: number, outer: number, x: number, y: number, z: number, color: string, layer: Layer = 'glow', sides = 28): this {
    return this.add(new RingGeometry(inner, outer, this.segments(sides)), color, layer, x, y, z);
  }

  /**
   * Extrude a side silhouette given as (z, y) points to `width` along X, centred on `x`,
   * with chamfered edges. Optional holes use the same coordinates.
   */
  profile(points: readonly ProfilePoint[], width: number, color: string, layer: Layer = 'matte', bevel = 0.003, x = 0, holes: readonly (readonly ProfilePoint[])[] = []): this {
    const shape = new Shape();
    points.forEach(([z, y], i) => (i === 0 ? shape.moveTo(z, y) : shape.lineTo(z, y)));
    for (const hole of holes) {
      const path = new Path();
      hole.forEach(([z, y], i) => (i === 0 ? path.moveTo(z, y) : path.lineTo(z, y)));
      shape.holes.push(path);
    }
    const b = this.fine ? Math.min(bevel, width / 2 - 0.001) : 0;
    const depth = width - 2 * b;
    const geo = new ExtrudeGeometry(shape, {
      depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 4,
    });
    // Shape x becomes world z, extrusion becomes world -x.
    geo.rotateY(-Math.PI / 2);
    return this.add(geo, color, layer, x + depth / 2, 0, 0);
  }

  /** Mirror everything added so far across the YZ plane (left hand from right hand). */
  mirrorX(): this {
    for (const layer of LAYERS) {
      for (const g of this.bins[layer]) {
        g.scale(-1, 1, 1);
        // Restore outward winding after the reflection.
        for (const name of ['position', 'normal', 'color'] as const) {
          const attr = g.getAttribute(name) as BufferAttribute;
          const a = attr.array as Float32Array;
          for (let i = 0; i + 8 < a.length; i += 9) {
            for (let k = 0; k < 3; k++) {
              const t = a[i + 3 + k]!;
              a[i + 3 + k] = a[i + 6 + k]!;
              a[i + 6 + k] = t;
            }
          }
          attr.needsUpdate = true;
        }
      }
    }
    return this;
  }

  /** Angle everything behind `from` (toward +Z) downward, so first-person stocks leave the frame. */
  droop(from: number, slope: number): this {
    for (const layer of LAYERS) {
      for (const g of this.bins[layer]) {
        const pos = g.getAttribute('position') as BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const z = pos.getZ(i);
          if (z > from) pos.setY(i, pos.getY(i) - (z - from) * slope);
        }
      }
    }
    return this;
  }

  get empty(): boolean {
    return LAYERS.every((l) => this.bins[l].length === 0);
  }

  /** One merged mesh per non-empty layer. The part cannot be reused afterwards. */
  build(mats: LayerMaterials, name = ''): Group {
    const group = new Group();
    group.name = name;
    for (const layer of LAYERS) {
      const list = this.bins[layer];
      if (!list.length) continue;
      const merged = list.length === 1 ? list[0]! : mergeGeometries(list, false);
      if (!merged) throw new Error(`Could not merge ${layer} geometry for ${name}`);
      if (list.length > 1) for (const g of list) g.dispose();
      merged.computeBoundingSphere();
      const mesh = new Mesh(merged, mats[layer]);
      mesh.name = layer;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      this.bins[layer] = [];
    }
    return group;
  }
}

/** Turn a surface to face the other way. */
function insideOut(source: BufferGeometry): BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source;
  if (g !== source) source.dispose();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const attr = g.getAttribute(name) as BufferAttribute;
    const a = attr.array as Float32Array;
    const n = attr.itemSize;
    for (let i = 0; i + n * 3 <= a.length; i += n * 3) {
      for (let k = 0; k < n; k++) {
        const t = a[i + n + k]!;
        a[i + n + k] = a[i + n * 2 + k]!;
        a[i + n * 2 + k] = t;
      }
    }
    if (name === 'normal') for (let i = 0; i < a.length; i++) a[i] = -a[i]!;
  }
  return g;
}

/** Free the geometry of every mesh under a node (materials are shared and kept). */
export function disposeGeometries(root: Group): void {
  root.traverse((o) => {
    if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
  });
}

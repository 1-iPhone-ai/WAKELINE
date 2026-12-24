/**
 * Weapons in other characters' hands: each model is baked once into a single vertex-colored
 * geometry and instanced, so every held copy of a weapon shares one draw call.
 */
import { BufferAttribute, DynamicDrawUsage, InstancedMesh, Mesh, MeshBasicMaterial } from 'three';
import type { BufferGeometry, Color, Group, Material, Matrix4 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WeaponId } from '../config/weapons';
import { GeoBuilder, lin } from './geometry';
import { createWeaponModel } from './weapon-models';

const CAPACITY = 96;

export interface HeldWeapon {
  mesh: InstancedMesh;
  /** Support-hand point in weapon space. */
  support: { x: number; y: number; z: number };
  count: number;
}

/** Simple stand-in if a model has no geometry. */
function fallback(): BufferGeometry {
  const g = new GeoBuilder();
  g.box(0, 0.05, -0.16, 0.07, 0.1, 0.46, lin('#e6e0d3'));
  g.box(0, 0.06, -0.45, 0.04, 0.045, 0.16, lin('#27395c'));
  g.box(0, -0.05, -0.02, 0.05, 0.12, 0.07, lin('#252a33'));
  return g.build({ glow: true });
}

function bake(model: Group): BufferGeometry {
  model.updateMatrixWorld(true);
  const parts: BufferGeometry[] = [];
  model.traverse((o) => {
    if (!(o instanceof Mesh) || !o.visible) return;
    const material = (Array.isArray(o.material) ? o.material[0] : o.material) as Material & { color?: Color };
    if (material.transparent && material.opacity < 0.5) return;
    const source = o.geometry as BufferGeometry;
    if (!source.getAttribute('position')) return;
    const g = source.index ? source.toNonIndexed() : source.clone();
    g.applyMatrix4(o.matrixWorld);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const n = g.getAttribute('position').count;
    if (!g.getAttribute('color')) {
      const c = material.color ?? lin('#8a94a6');
      const colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
      g.setAttribute('color', new BufferAttribute(colors, 3));
    }
    const glow = new Float32Array(n);
    if (material instanceof MeshBasicMaterial) glow.fill(0.8);
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color') g.deleteAttribute(name);
    }
    g.setAttribute('glow', new BufferAttribute(glow, 1));
    g.clearGroups();
    parts.push(g);
  });
  if (!parts.length) return fallback();
  const merged = mergeGeometries(parts, false);
  if (!merged) return fallback();
  for (const g of parts) g.dispose();
  return merged;
}

export class HeldWeapons {
  private readonly cache = new Map<WeaponId, HeldWeapon>();

  constructor(private readonly parent: Group, private readonly material: Material) {}

  get(id: WeaponId): HeldWeapon {
    let w = this.cache.get(id);
    if (!w) {
      const model = createWeaponModel(id, 'third');
      const support = (model.userData.supportHand as { x: number; y: number; z: number } | undefined) ?? { x: 0, y: 0.03, z: -0.26 };
      const mesh = new InstancedMesh(bake(model), this.material, CAPACITY);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.count = 0;
      this.parent.add(mesh);
      w = { mesh, support, count: 0 };
      this.cache.set(id, w);
    }
    return w;
  }

  begin(): void {
    for (const w of this.cache.values()) w.count = 0;
  }

  add(w: HeldWeapon, matrix: Matrix4): void {
    if (w.count >= CAPACITY) return;
    w.mesh.setMatrixAt(w.count++, matrix);
  }

  end(): void {
    for (const w of this.cache.values()) {
      w.mesh.count = w.count;
      w.mesh.visible = w.count > 0;
      if (!w.count) continue;
      w.mesh.instanceMatrix.clearUpdateRanges();
      w.mesh.instanceMatrix.addUpdateRange(0, w.count * 16);
      w.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const w of this.cache.values()) {
      this.parent.remove(w.mesh);
      w.mesh.geometry.dispose();
      w.mesh.dispose();
    }
    this.cache.clear();
  }
}

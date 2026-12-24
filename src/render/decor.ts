/**
 * Visual-only map dressing: boxes, pipes, painted chevrons, lamps, saffron sails, turning cloth
 * vanes, cable rollers, water and the riding cables themselves. On large maps the separate meshes
 * are folded into a few batches.
 */
import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, Mesh,
  MeshLambertMaterial, PlaneGeometry, Sprite, SpriteMaterial,
} from 'three';
import type { BatchedMesh, Material as ThreeMaterial, Object3D } from 'three';
import type { Material } from '../world/brush';
import type { Decor, MapDef } from '../world/map';
import { batchParts, lampField, mergeWorld } from './batching';
import { GeoBuilder, lin, shade } from './geometry';
import type { P3 } from './geometry';
import type { MeshBuckets } from './map-mesh';
import { MaterialLibrary, SURFACE_COLOR, TILE, withWind } from './materials';

export interface DecorView {
  group: Group;
  /** Parts that turn; they are left out of static shadow maps. */
  moving: readonly Object3D[];
  update(time: number): void;
  dispose(): void;
}

interface Spinner {
  node: Group | Mesh;
  axis: 'x' | 'y' | 'z';
  speed: number;
  phase: number;
}

interface Lamp {
  sprite: Sprite;
  base: number;
  phase: number;
}

/** Colors used where decor reads as a light source. */
export function glowColor(mat: Material): string {
  if (mat === 'marker' || mat === 'saffron') return '#ffb648';
  if (mat === 'teal' || mat === 'glass' || mat === 'water') return '#4be8cf';
  if (mat === 'ceramic' || mat === 'salt' || mat === 'tile') return '#fff0d0';
  if (mat === 'rust') return '#ff7b42';
  return '#9cc4ff';
}

const p3 = (x: number, y: number, z: number): P3 => ({ x, y, z });

/** Local offset rotated by yaw and translated to `at`. */
function place(at: P3, yaw: number, x: number, y: number, z: number): P3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return p3(at.x + x * c + z * s, at.y + y, at.z - x * s + z * c);
}

/** Flat textured box added to the merged world geometry (world-space UVs). */
function texturedBox(buckets: MeshBuckets, d: Decor): void {
  const g = buckets.get(d.mat, d.pos.x, d.pos.z);
  const tile = TILE[d.mat];
  const yaw = d.yaw ?? 0;
  const hx = d.size.x / 2;
  const hy = d.size.y / 2;
  const hz = d.size.z / 2;
  const white = lin('#ffffff');
  const face = (n: P3, a: P3, b: P3, c: P3, e: P3, w: number, h: number) => {
    const pts = [a, b, c, e].map((p) => place(d.pos, yaw, p.x, p.y, p.z));
    const nw = place(p3(0, 0, 0), yaw, n.x, n.y, n.z);
    const uv = [[0, 0], [w, 0], [w, h], [0, h]] as const;
    for (const i of [0, 1, 2, 0, 2, 3]) g.vertex(pts[i]!, nw, white, 0, uv[i]![0] / tile, uv[i]![1] / tile);
  };
  face(p3(1, 0, 0), p3(hx, -hy, hz), p3(hx, -hy, -hz), p3(hx, hy, -hz), p3(hx, hy, hz), d.size.z, d.size.y);
  face(p3(-1, 0, 0), p3(-hx, -hy, -hz), p3(-hx, -hy, hz), p3(-hx, hy, hz), p3(-hx, hy, -hz), d.size.z, d.size.y);
  face(p3(0, 1, 0), p3(-hx, hy, hz), p3(hx, hy, hz), p3(hx, hy, -hz), p3(-hx, hy, -hz), d.size.x, d.size.z);
  face(p3(0, -1, 0), p3(-hx, -hy, -hz), p3(hx, -hy, -hz), p3(hx, -hy, hz), p3(-hx, -hy, hz), d.size.x, d.size.z);
  face(p3(0, 0, 1), p3(-hx, -hy, hz), p3(hx, -hy, hz), p3(hx, hy, hz), p3(-hx, hy, hz), d.size.x, d.size.y);
  face(p3(0, 0, -1), p3(hx, -hy, -hz), p3(-hx, -hy, -hz), p3(-hx, hy, -hz), p3(hx, hy, -hz), d.size.x, d.size.y);
}

function cylinderDecor(buckets: MeshBuckets, d: Decor): void {
  const g = buckets.get(d.mat, d.pos.x, d.pos.z);
  const tile = TILE[d.mat];
  const sides = Math.max(8, Math.min(24, Math.round(d.size.x * 10)));
  const rx = d.size.x / 2;
  const rz = d.size.z / 2 || rx;
  const y0 = d.pos.y - d.size.y / 2;
  const y1 = d.pos.y + d.size.y / 2;
  const white = lin('#ffffff');
  const top = p3(d.pos.x, y1, d.pos.z);
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const n0 = p3(Math.cos(a0), 0, Math.sin(a0));
    const n1 = p3(Math.cos(a1), 0, Math.sin(a1));
    const b0 = p3(d.pos.x + n0.x * rx, y0, d.pos.z + n0.z * rz);
    const b1 = p3(d.pos.x + n1.x * rx, y0, d.pos.z + n1.z * rz);
    const t0 = p3(b0.x, y1, b0.z);
    const t1 = p3(b1.x, y1, b1.z);
    const u0 = (i / sides) * Math.PI * d.size.x / tile;
    const u1 = ((i + 1) / sides) * Math.PI * d.size.x / tile;
    const v1 = d.size.y / tile;
    g.vertex(b0, n0, white, 0, u0, 0);
    g.vertex(t0, n0, white, 0, u0, v1);
    g.vertex(t1, n1, white, 0, u1, v1);
    g.vertex(b0, n0, white, 0, u0, 0);
    g.vertex(t1, n1, white, 0, u1, v1);
    g.vertex(b1, n1, white, 0, u1, 0);
    const up = p3(0, 1, 0);
    g.vertex(top, up, white, 0, d.pos.x / tile, d.pos.z / tile);
    g.vertex(t1, up, white, 0, t1.x / tile, t1.z / tile);
    g.vertex(t0, up, white, 0, t0.x / tile, t0.z / tile);
  }
}

/** A painted arrow pointing toward -Z before yaw. */
function chevronDecor(trim: GeoBuilder, d: Decor): void {
  const yaw = d.yaw ?? 0;
  const w = d.size.x / 2;
  const l = d.size.z / 2;
  const t = Math.min(w, l) * 0.55;
  const h = Math.max(0.012, Math.min(d.size.y, 0.3)) / 2;
  const color = lin(glowColor(d.mat));
  const arm = (pts: [number, number][]) => {
    const top = pts.map(([x, z]) => place(d.pos, yaw, x, h, z));
    const bottom = pts.map(([x, z]) => place(d.pos, yaw, x, -h, z));
    trim.quad(top[0]!, top[1]!, top[2]!, top[3]!, color, 0.45);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      trim.quad(top[j]!, top[i]!, bottom[i]!, bottom[j]!, color, 0.45);
    }
  };
  // Wound so the top faces point up.
  arm([[-w, l], [-w + t, l], [0, -l + t * 1.4], [0, -l]]);
  arm([[w - t, l], [w, l], [0, -l], [0, -l + t * 1.4]]);
}

function clothGeometry(
  w: number, h: number, shape: 'sail' | 'banner', nu = 12, nv = 16,
): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const wind: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      let x: number;
      let y: number;
      let z: number;
      let weight: number;
      if (shape === 'sail') {
        // Mast on the -X edge, tapering to a point at the head, with a racing belly.
        const chord = w * (1 - 0.94 * Math.pow(v, 1.35));
        x = -w / 2 + u * chord;
        y = -h / 2 + v * h + u * (1 - v) * h * 0.07;
        z = Math.sin(Math.PI * Math.min(1, u * 1.15)) * (1 - v * 0.8) * w * 0.13;
        weight = Math.sin(Math.PI * u * 0.8) * (1 - v * 0.6);
      } else {
        x = -w / 2 + u * w;
        y = h / 2 - v * h;
        z = 0;
        weight = v * 0.9 + 0.1;
      }
      pos.push(x, y, z);
      uv.push((u * w) / TILE.saffron, (v * h) / TILE.saffron);
      wind.push(weight);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + 1;
      const c = a + nu + 2;
      const d = a + nu + 1;
      index.push(a, b, c, a, c, d);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('wind', new BufferAttribute(new Float32Array(wind), 1));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function createDecor(map: MapDef, buckets: MeshBuckets, lib: MaterialLibrary, large = false): DecorView {
  const group = new Group();
  const geometries: BufferGeometry[] = [];
  const materials: ThreeMaterial[] = [];
  const spinners: Spinner[] = [];
  const lamps: Lamp[] = [];
  const clothCache = new Map<Material, MeshLambertMaterial>();
  const spinCache = new Map<Material, MeshLambertMaterial>();
  const navy = lin('#27395a');

  const spinMaterial = (mat: Material): MeshLambertMaterial => {
    let m = spinCache.get(mat);
    if (!m) {
      spinCache.set(mat, (m = new MeshLambertMaterial({ map: lib.textures.get(mat === 'water' ? 'teal' : mat) })));
      materials.push(m);
    }
    return m;
  };

  const clothMaterial = (mat: Material): MeshLambertMaterial => {
    let m = clothCache.get(mat);
    if (!m) {
      const texture = lib.textures.get(mat === 'cloth' || mat === 'ceramic' ? 'cloth' : 'saffron');
      m = withWind(new MeshLambertMaterial({ map: texture, side: DoubleSide }), lib.time);
      if (mat !== 'cloth' && mat !== 'saffron' && mat !== 'ceramic') m.color.set(SURFACE_COLOR[mat]);
      clothCache.set(mat, m);
      materials.push(m);
    }
    return m;
  };

  const own = (g: BufferGeometry): BufferGeometry => {
    geometries.push(g);
    return g;
  };

  for (const d of map.decor) {
    const yaw = d.yaw ?? 0;
    const trim = buckets.get('trim', d.pos.x, d.pos.z);
    switch (d.kind) {
      case 'box':
      case 'cylinder': {
        if (d.anim === 'spin') {
          const geo = own(
            d.kind === 'box'
              ? new BoxGeometry(d.size.x, d.size.y, d.size.z)
              : new CylinderGeometry(d.size.x / 2, d.size.x / 2, d.size.y, 16),
          );
          const mesh = new Mesh(geo, spinMaterial(d.mat));
          mesh.position.set(d.pos.x, d.pos.y, d.pos.z);
          mesh.rotation.y = yaw;
          mesh.castShadow = true;
          group.add(mesh);
          spinners.push({ node: mesh, axis: 'y', speed: 0.7, phase: yaw });
        } else if (d.anim === 'cloth') {
          const mesh = new Mesh(own(clothGeometry(d.size.x, d.size.y, 'banner')), clothMaterial(d.mat));
          mesh.position.set(d.pos.x, d.pos.y, d.pos.z);
          mesh.rotation.y = yaw;
          mesh.castShadow = true;
          group.add(mesh);
          const a = place(d.pos, yaw, -d.size.x / 2 - 0.06, d.size.y / 2 + 0.02, 0);
          const b = place(d.pos, yaw, d.size.x / 2 + 0.06, d.size.y / 2 + 0.02, 0);
          trim.cylinder(a, b, 0.035, 0.035, 6, navy);
        } else if (d.kind === 'box') texturedBox(buckets, d);
        else cylinderDecor(buckets, d);
        break;
      }
      case 'chevron':
        chevronDecor(trim, d);
        break;
      case 'light': {
        const color = glowColor(d.mat);
        const hx = d.size.x / 2;
        const hy = d.size.y / 2;
        trim.box(d.pos.x, d.pos.y + hy + 0.025, d.pos.z, d.size.x + 0.08, 0.05, d.size.z + 0.08, navy);
        trim.box(d.pos.x, d.pos.y, d.pos.z, hx * 1.7, hy * 1.7, d.size.z * 0.85, lin(color), 1);
        const material = new SpriteMaterial({
          map: lib.textures.get('soft'), color, transparent: true, depthWrite: false, blending: AdditiveBlending,
          opacity: 0.55,
        });
        materials.push(material);
        const sprite = new Sprite(material);
        const s = Math.max(0.5, Math.max(d.size.x, d.size.y, d.size.z) * 4);
        sprite.position.set(d.pos.x, d.pos.y, d.pos.z);
        sprite.scale.set(s, s, 1);
        group.add(sprite);
        lamps.push({ sprite, base: s, phase: d.pos.x * 1.7 + d.pos.z });
        break;
      }
      case 'sail': {
        const w = d.size.x;
        const h = d.size.y;
        const mesh = new Mesh(own(clothGeometry(w, h, 'sail')), clothMaterial(d.mat));
        mesh.position.set(d.pos.x, d.pos.y, d.pos.z);
        mesh.rotation.y = yaw;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
        const foot = place(d.pos, yaw, -w / 2 - 0.04, -h / 2 - 0.5, 0);
        const head = place(d.pos, yaw, -w / 2 - 0.04, h / 2 + 0.3, 0);
        const r = Math.max(0.05, w * 0.022);
        trim.cylinder(foot, head, r * 1.3, r * 0.8, 6, navy);
        const boomA = place(d.pos, yaw, -w / 2, -h / 2 - 0.02, 0);
        const boomB = place(d.pos, yaw, w / 2 + 0.1, -h / 2 + h * 0.07, 0);
        trim.cylinder(boomA, boomB, r * 0.7, r * 0.55, 6, navy);
        trim.box(head.x, head.y, head.z, r * 4, r * 4, r * 4, lin('#ffb648'), 0.9);
        break;
      }
      case 'vane': {
        const radius = Math.max(d.size.x, d.size.y) / 2;
        const rotor = new Group();
        const holder = new Group();
        holder.position.set(d.pos.x, d.pos.y, d.pos.z);
        holder.rotation.y = yaw;
        holder.add(rotor);
        group.add(holder);
        const blade = clothGeometry(radius * 0.34, radius * 0.86, 'banner', 4, 8);
        geometries.push(blade);
        const hub = new GeoBuilder();
        hub.cylinder(p3(0, 0, -0.2), p3(0, 0, 0.14), radius * 0.1, radius * 0.08, 8, navy);
        hub.box(0, 0, 0.16, radius * 0.07, radius * 0.07, 0.06, lin('#ffb648'), 0.8);
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          const dir = p3(-Math.sin(a), Math.cos(a), 0);
          hub.cylinder(p3(0, 0, 0), p3(dir.x * radius, dir.y * radius, 0), 0.045, 0.02, 5, navy);
          const mesh = new Mesh(blade, clothMaterial(d.mat));
          mesh.position.set(dir.x * radius * 0.55 + Math.cos(a) * radius * 0.17, dir.y * radius * 0.55 + Math.sin(a) * radius * 0.17, 0.03);
          mesh.rotation.set(0, 0.28, a);
          mesh.castShadow = true;
          rotor.add(mesh);
        }
        const hubMesh = new Mesh(own(hub.build({ glow: true })), lib.trim);
        rotor.add(hubMesh);
        spinners.push({ node: rotor, axis: 'z', speed: 0.9 + (Math.abs(d.pos.x + d.pos.z) % 1) * 0.5, phase: d.pos.x });
        break;
      }
      case 'roller': {
        const len = d.size.x;
        const r = d.size.y / 2;
        const b = new GeoBuilder();
        const steel = lin('#3a537c');
        const cable = lin('#2a2f38');
        b.cylinder(p3(-len / 2, 0, 0), p3(len / 2, 0, 0), r * 0.72, r * 0.72, 14, cable);
        for (let x = -len / 2 + 0.08; x < len / 2 - 0.04; x += 0.11) {
          b.cylinder(p3(x, 0, 0), p3(x + 0.05, 0, 0), r * 0.8, r * 0.8, 14, lin('#3d4553'), 0, false);
        }
        for (const s of [-1, 1]) {
          const x = (s * len) / 2;
          b.cylinder(p3(x - 0.04, 0, 0), p3(x + 0.04, 0, 0), r * 1.2, r * 1.2, 16, steel);
          for (let i = 0; i < 3; i++) {
            const a = (i / 3) * Math.PI * 2;
            b.cylinder(p3(x + s * 0.03, 0, 0), p3(x + s * 0.06, Math.cos(a) * r, Math.sin(a) * r), 0.03, 0.03, 5, lin('#eaa33a'));
          }
        }
        const mesh = new Mesh(own(b.build({ glow: true })), lib.trim);
        mesh.castShadow = true;
        const holder = new Group();
        holder.position.set(d.pos.x, d.pos.y, d.pos.z);
        holder.rotation.y = yaw;
        holder.add(mesh);
        group.add(holder);
        spinners.push({ node: mesh, axis: 'x', speed: 1.4, phase: d.pos.z });
        break;
      }
      case 'water': {
        const geo = own(new PlaneGeometry(d.size.x, d.size.z, 1, 1));
        const mesh = new Mesh(geo, lib.get('water'));
        mesh.position.set(d.pos.x, d.pos.y + d.size.y / 2, d.pos.z);
        mesh.rotation.set(-Math.PI / 2, 0, yaw);
        mesh.renderOrder = 1;
        group.add(mesh);
        break;
      }
    }
  }

  // Riding cables: dark line with end sheaves and bright distance beads.
  for (const c of map.cables) {
    const trim = buckets.get('trim', (c.a.x + c.b.x) / 2, (c.a.z + c.b.z) / 2);
    const dx = c.b.x - c.a.x;
    const dy = c.b.y - c.a.y;
    const dz = c.b.z - c.a.z;
    const len = Math.hypot(dx, dy, dz);
    trim.cylinder(c.a, c.b, 0.03, 0.03, 6, lin('#1c2230'), 0, false);
    for (let at = 3; at < len - 2; at += 4) {
      const t = at / len;
      const t2 = (at + 0.22) / len;
      trim.cylinder(
        p3(c.a.x + dx * t, c.a.y + dy * t, c.a.z + dz * t), p3(c.a.x + dx * t2, c.a.y + dy * t2, c.a.z + dz * t2),
        0.055, 0.055, 6, lin('#ffb648'), 0.55,
      );
    }
    for (const end of [c.a, c.b]) {
      trim.box(end.x, end.y, end.z, 0.26, 0.26, 0.26, lin('#31466b'));
      trim.box(end.x, end.y + 0.17, end.z, 0.34, 0.08, 0.34, shade(lin('#eaa33a'), 1), 0.35);
    }
  }

  const view: DecorView = {
    group,
    moving: spinners.map((s) => s.node),
    update(time) {
      for (const s of spinners) s.node.rotation[s.axis] = s.phase + time * s.speed;
      for (const l of lamps) {
        const k = l.base * (1 + Math.sin(time * 2.2 + l.phase) * 0.07);
        l.sprite.scale.set(k, k, 1);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
  return large ? fold(view, spinners, lamps, lib) : view;
}

/**
 * Large maps have hundreds of sails, rotors and lamps, each a draw call of its own. Fold them into
 * one batch per material (turning parts apart, so static shadows can leave them out), one sheet of
 * water and one field of lamp glows.
 */
function fold(view: DecorView, spinners: readonly Spinner[], lamps: readonly Lamp[], lib: MaterialLibrary): DecorView {
  const group = view.group;
  group.updateMatrixWorld(true);
  const turning = new Set<Object3D>();
  for (const s of spinners) s.node.traverse((o) => turning.add(o));
  const meshes: Mesh[] = [];
  group.traverse((o) => {
    if (o instanceof Mesh) meshes.push(o);
  });
  const water = lib.get('water');
  const still: Mesh[] = [];
  const sets = new Map<string, Mesh[]>();
  for (const m of meshes) {
    const material = m.material as ThreeMaterial;
    if (material === water) {
      still.push(m);
      continue;
    }
    // Shadow flags are per batch, so they are part of what may share one.
    const key = `${material.id}:${turning.has(m) ? 1 : 0}:${m.castShadow ? 1 : 0}:${m.receiveShadow ? 1 : 0}`;
    const set = sets.get(key);
    if (set) set.push(m);
    else sets.set(key, [m]);
  }

  const batches: BatchedMesh[] = [];
  const rotating: { batch: BatchedMesh; ids: number[]; parts: Mesh[] }[] = [];
  for (const parts of sets.values()) {
    const first = parts[0]!;
    const { mesh, ids } = batchParts(parts.map((m) => ({ geometry: m.geometry, matrix: m.matrixWorld })), first.material as ThreeMaterial);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    batches.push(mesh);
    if (turning.has(first)) rotating.push({ batch: mesh, ids, parts });
  }
  const sheet = still.length ? new Mesh(mergeWorld(still), water) : null;
  if (sheet) sheet.renderOrder = 1;
  const glows = lampField(lamps.map((l) => ({
    x: l.sprite.position.x, y: l.sprite.position.y, z: l.sprite.position.z, color: l.sprite.material.color, size: l.base, phase: l.phase,
  })), lib.textures.get('soft'));

  // Turning meshes stay, hidden, to carry the transforms that are copied into their batch.
  for (const m of meshes) {
    if (turning.has(m)) m.visible = false;
    else m.removeFromParent();
  }
  for (const l of lamps) l.sprite.removeFromParent();
  group.add(...batches, glows.mesh);
  if (sheet) group.add(sheet);

  return {
    group,
    moving: rotating.map((r) => r.batch),
    update(time) {
      for (const s of spinners) {
        s.node.rotation[s.axis] = s.phase + time * s.speed;
        s.node.updateMatrixWorld(true);
      }
      for (const r of rotating) r.parts.forEach((m, i) => r.batch.setMatrixAt(r.ids[i]!, m.matrixWorld));
      glows.update(time);
    },
    dispose() {
      for (const b of batches) b.dispose();
      sheet?.geometry.dispose();
      glows.dispose();
      view.dispose();
    },
  };
}

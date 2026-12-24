/** Sliding double doors that follow the authoritative open and broken state, drawn in two batches. */
import { Color, Group, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import type { BatchedMesh, BufferGeometry } from 'three';
import type { Sim } from '../sim/sim';
import { Flag } from '../world/brush';
import type { DoorDef, MapDef } from '../world/map';
import { batchParts } from './batching';
import type { BatchPart } from './batching';
import { GeoBuilder, lin } from './geometry';
import type { MaterialLibrary } from './materials';

interface DoorParts {
  id: number;
  base: Matrix4;
  /** Instance ids in the trim batch, and in the lamp batch. */
  left: number;
  right: number;
  remains: number;
  lamp: number;
  half: number;
  open: number;
  /** Last drawn state: 0 shut, 1 open, 2 broken. */
  state: number;
}

const LAMP = ['#ffb648', '#4be8cf', '#ff6a4a'];

export interface DoorView {
  group: Group;
  update(sim: Sim, dt: number): void;
  reset(): void;
  dispose(): void;
}

function panel(width: number, height: number, side: -1 | 1): BufferGeometry {
  const g = new GeoBuilder();
  const teal = lin('#2f8d89');
  const tealDark = lin('#1f625f');
  const navy = lin('#22365a');
  const saffron = lin('#eda53a');
  const half = width / 2;
  const cx = (side * half) / 2;
  g.box(cx, height / 2, 0, half - 0.01, height - 0.02, 0.11, teal);
  for (const z of [-0.062, 0.062]) {
    g.box(cx, height - 0.14, z, half - 0.1, 0.07, 0.02, navy);
    g.box(cx, 0.14, z, half - 0.1, 0.07, 0.02, navy);
    g.box(cx, height * 0.56, z, half - 0.22, height * 0.32, 0.015, tealDark);
    // Meeting-edge grip and a chevron half.
    g.box(side * 0.07, height * 0.45, z * 1.15, 0.045, 0.26, 0.02, saffron, 0.35);
    g.box(cx, height * 0.56, z * 1.12, half - 0.34, 0.05, 0.012, saffron, 0.2);
  }
  return g.build({ glow: true });
}

function frameAndRemains(width: number, height: number): [BufferGeometry, BufferGeometry] {
  const f = new GeoBuilder();
  const navy = lin('#22365a');
  for (const s of [-1, 1]) f.box((s * (width + 0.1)) / 2, height / 2, 0, 0.1, height, 0.26, navy);
  f.box(0, height + 0.06, 0, width + 0.3, 0.12, 0.28, navy);
  f.box(0, 0.008, 0, width, 0.016, 0.24, lin('#384a68'));
  const r = new GeoBuilder();
  const teal = lin('#2f8d89');
  // Torn plate stumps at the jambs and fragments on the floor.
  for (const s of [-1, 1]) {
    const x = (s * width) / 2;
    r.extrude([[x, 0], [x - s * 0.22, 0], [x - s * 0.07, height * 0.34], [x, height * 0.3]], -0.05, 0.05, teal);
    r.extrude([[x, height], [x - s * 0.3, height], [x - s * 0.1, height * 0.82], [x, height * 0.7]], -0.05, 0.05, teal);
  }
  for (let i = 0; i < 9; i++) {
    const t = i / 8 - 0.5;
    const z = ((i * 37) % 11) / 11 - 0.5;
    r.box(t * width * 1.1, 0.025 + ((i * 7) % 3) * 0.008, z * 1.1, 0.12 + ((i * 5) % 4) * 0.05, 0.035, 0.09 + ((i * 3) % 3) * 0.04, i % 3 ? teal : navy);
  }
  return [f.build({ glow: true }), r.build({ glow: true })];
}

/**
 * Where a door's two state lamps go, door-local [x, y, z]: above each face, just proud of a 0.4 m
 * wall, or where a roof or deeper masonry would swallow one, beside the door on the wall there.
 */
export function lampSpots(map: MapDef, def: DoorDef): [number, number, number][] {
  const { x: cx, y: cy, z: cz } = def.center;
  const near = map.brushes.filter((b) => b.flags & Flag.Solid && !(b.flags & Flag.Door)
    && b.min.x < cx + 2 && b.max.x > cx - 2 && b.min.z < cz + 2 && b.max.z > cz - 2 && b.min.y < cy + def.height + 0.5 && b.max.y > cy);
  const solid = (x: number, y: number, z: number): boolean => {
    const wx = cx + (def.axis === 'x' ? x : -z);
    const wz = cz + (def.axis === 'x' ? z : x);
    return near.some((b) => {
      for (let i = 0; i < b.planes.length; i += 4) if (b.planes[i]! * wx + b.planes[i + 1]! * (cy + y) + b.planes[i + 2]! * wz - b.planes[i + 3]! > 1e-6) return false;
      return true;
    });
  };
  return [-1, 1].map((side): [number, number, number] => {
    const above: [number, number, number] = [0, def.height + 0.06, side * 0.206];
    if (![-0.16, 0, 0.16].some((x) => solid(x, above[1], side * 0.212))) return above;
    // Clear of the frame post, on whatever wall stands beside the door.
    for (const end of [1, -1]) {
      const x = end * (def.width / 2 + 0.3);
      const y = def.height - 0.2;
      let face = 0;
      while (face < 0.5 && solid(x, y, side * (face + 0.01))) face += 0.01;
      if (face > 0 && face < 0.5) return [x, y, side * (face + 0.008)];
    }
    return above;
  });
}

export function createDoors(map: MapDef, lib: MaterialLibrary): DoorView {
  const group = new Group();
  const geometries: BufferGeometry[] = [];
  const bySize = new Map<string, { frame: BufferGeometry; remains: BufferGeometry; left: BufferGeometry; right: BufferGeometry }>();
  const shapes = (def: DoorDef) => {
    const key = `${def.width}x${def.height}`;
    let s = bySize.get(key);
    if (!s) {
      const [frame, remains] = frameAndRemains(def.width, def.height);
      s = { frame, remains, left: panel(def.width, def.height, -1), right: panel(def.width, def.height, 1) };
      bySize.set(key, s);
      geometries.push(s.frame, s.remains, s.left, s.right);
    }
    return s;
  };
  const byLamps = new Map<string, BufferGeometry>();
  const lampShape = (def: DoorDef) => {
    const spots = lampSpots(map, def);
    const key = spots.map((p) => p.map((v) => v.toFixed(3)).join()).join(';');
    let g = byLamps.get(key);
    if (!g) {
      const builder = new GeoBuilder();
      for (const [x, y, z] of spots) builder.box(x, y, z, 0.34, 0.045, 0.012, lin('#ffffff'));
      byLamps.set(key, (g = builder.build()));
      geometries.push(g);
    }
    return g;
  };

  const trim: BatchPart[] = [];
  const lamps: BatchPart[] = [];
  const doors: DoorParts[] = [];
  const up = new Vector3(0, 1, 0);
  const one = new Vector3(1, 1, 1);
  for (const def of map.doors) {
    const s = shapes(def);
    const rotation = new Quaternion().setFromAxisAngle(up, def.axis === 'x' ? 0 : -Math.PI / 2);
    const base = new Matrix4().compose(new Vector3(def.center.x, def.center.y, def.center.z), rotation, one);
    const at = trim.length;
    for (const geometry of [s.frame, s.left, s.right, s.remains]) trim.push({ geometry, matrix: base });
    lamps.push({ geometry: lampShape(def), matrix: base });
    doors.push({ id: def.id, base, left: at + 1, right: at + 2, remains: at + 3, lamp: lamps.length - 1, half: def.width / 2, open: 0, state: -1 });
  }

  const glow = new MeshBasicMaterial({ color: '#ffffff' });
  let parts: BatchedMesh | null = null;
  let lights: BatchedMesh | null = null;
  if (doors.length) {
    parts = batchParts(trim, lib.trim).mesh;
    parts.castShadow = true;
    parts.receiveShadow = true;
    lights = batchParts(lamps, glow).mesh;
    group.add(parts, lights);
  }

  const m = new Matrix4();
  const shift = new Matrix4();
  const color = new Color();
  const apply = (d: DoorParts) => {
    const slide = d.open * d.half * 0.95;
    parts!.setMatrixAt(d.left, m.multiplyMatrices(d.base, shift.makeTranslation(-slide, 0, 0)));
    parts!.setMatrixAt(d.right, m.multiplyMatrices(d.base, shift.makeTranslation(slide, 0, 0)));
  };
  const show = (d: DoorParts, state: number) => {
    d.state = state;
    parts!.setVisibleAt(d.left, state !== 2);
    parts!.setVisibleAt(d.right, state !== 2);
    parts!.setVisibleAt(d.remains, state === 2);
    lights!.setColorAt(d.lamp, color.set(LAMP[state]!));
  };
  for (const d of doors) show(d, 0);

  return {
    group,
    update(sim, dt) {
      for (const d of doors) {
        const door = sim.doors[d.id];
        if (!door) continue;
        const target = door.open ? 1 : 0;
        if (d.open !== target) {
          d.open = target > d.open ? Math.min(target, d.open + dt * 4.5) : Math.max(target, d.open - dt * 4.5);
          apply(d);
        }
        const state = door.broken ? 2 : door.open ? 1 : 0;
        if (state !== d.state) show(d, state);
      }
    },
    reset() {
      for (const d of doors) {
        d.open = 0;
        apply(d);
        show(d, 0);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      parts?.dispose();
      lights?.dispose();
      glow.dispose();
    },
  };
}

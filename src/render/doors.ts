/** Sliding double doors that follow the authoritative open and broken state, drawn in two batches. */
import { Color, Group, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import type { BatchedMesh, BufferGeometry } from 'three';
import type { Sim } from '../sim/sim';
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

export function createDoors(map: MapDef, lib: MaterialLibrary): DoorView {
  const group = new Group();
  const geometries: BufferGeometry[] = [];
  const bySize = new Map<string, { frame: BufferGeometry; remains: BufferGeometry; left: BufferGeometry; right: BufferGeometry; lamp: BufferGeometry }>();
  const shapes = (def: DoorDef) => {
    const key = `${def.width}x${def.height}`;
    let s = bySize.get(key);
    if (!s) {
      const [frame, remains] = frameAndRemains(def.width, def.height);
      const lamps = new GeoBuilder();
      // State lamps over both faces, just proud of a 0.4 m wall so they are not buried in it.
      for (const z of [-0.206, 0.206]) lamps.box(0, def.height + 0.06, z, 0.34, 0.045, 0.012, lin('#ffffff'));
      s = { frame, remains, left: panel(def.width, def.height, -1), right: panel(def.width, def.height, 1), lamp: lamps.build() };
      bySize.set(key, s);
      geometries.push(s.frame, s.remains, s.left, s.right, s.lamp);
    }
    return s;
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
    lamps.push({ geometry: s.lamp, matrix: base });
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

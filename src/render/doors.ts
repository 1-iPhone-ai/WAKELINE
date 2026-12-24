/** Sliding double doors that follow the authoritative open and broken state. */
import { Group, Mesh, MeshBasicMaterial } from 'three';
import type { BufferGeometry } from 'three';
import type { Sim } from '../sim/sim';
import type { MapDef } from '../world/map';
import { GeoBuilder, lin } from './geometry';
import type { MaterialLibrary } from './materials';

interface DoorMesh {
  id: number;
  left: Mesh;
  right: Mesh;
  remains: Mesh;
  lamps: MeshBasicMaterial;
  half: number;
  open: number;
}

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
  const materials: MeshBasicMaterial[] = [];
  const doors: DoorMesh[] = [];
  for (const def of map.doors) {
    const root = new Group();
    root.position.set(def.center.x, def.center.y, def.center.z);
    root.rotation.y = def.axis === 'x' ? 0 : -Math.PI / 2;
    const [frameGeo, remainsGeo] = frameAndRemains(def.width, def.height);
    const leftGeo = panel(def.width, def.height, -1);
    const rightGeo = panel(def.width, def.height, 1);
    geometries.push(frameGeo, remainsGeo, leftGeo, rightGeo);
    const frame = new Mesh(frameGeo, lib.trim);
    const left = new Mesh(leftGeo, lib.trim);
    const right = new Mesh(rightGeo, lib.trim);
    const remains = new Mesh(remainsGeo, lib.trim);
    for (const m of [frame, left, right, remains]) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    remains.visible = false;
    const lamps = new MeshBasicMaterial({ color: '#ffb648' });
    materials.push(lamps);
    const lampBuilder = new GeoBuilder();
    lampBuilder.box(0, def.height + 0.06, 0.145, 0.34, 0.045, 0.012, lin('#ffffff'));
    lampBuilder.box(0, def.height + 0.06, -0.145, 0.34, 0.045, 0.012, lin('#ffffff'));
    const lampGeo = lampBuilder.build();
    geometries.push(lampGeo);
    root.add(frame, left, right, remains, new Mesh(lampGeo, lamps));
    group.add(root);
    doors.push({ id: def.id, left, right, remains, lamps, half: def.width / 2, open: 0 });
  }

  const apply = (d: DoorMesh) => {
    const slide = d.open * d.half * 0.95;
    d.left.position.x = -slide;
    d.right.position.x = slide;
  };

  return {
    group,
    update(sim, dt) {
      for (const d of doors) {
        const state = sim.doors[d.id];
        if (!state) continue;
        const target = state.open ? 1 : 0;
        if (d.open !== target) {
          d.open = target > d.open ? Math.min(target, d.open + dt * 4.5) : Math.max(target, d.open - dt * 4.5);
          apply(d);
        }
        d.left.visible = d.right.visible = !state.broken;
        d.remains.visible = state.broken;
        d.lamps.color.set(state.broken ? '#ff6a4a' : state.open ? '#4be8cf' : '#ffb648');
      }
    },
    reset() {
      for (const d of doors) {
        d.open = 0;
        apply(d);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

/**
 * Loose gear and interactables: ground items (a distinct shape per type, instanced), crates,
 * flight logs, return stations and thrown charges in flight.
 */
import {
  AdditiveBlending, BufferAttribute, Color, CylinderGeometry, DynamicDrawUsage, Euler, Group, InstancedMesh, Matrix4,
  Mesh, MeshBasicMaterial, Quaternion, RingGeometry, Vector3,
} from 'three';
import type { BufferGeometry, Material } from 'three';
import { DT } from '../config/game';
import { squadStyle } from '../config/teams';
import type { GameEvent } from '../sim/events';
import type { Item } from '../sim/types';
import type { MapDef } from '../world/map';
import type { FrameContext } from './context';
import { GeoBuilder, lin } from './geometry';
import { HeldWeapons } from './held-weapons';
import { Shape } from './particles';
import type { Particles } from './particles';

const p = (x: number, y: number, z: number) => ({ x, y, z });
const CAPACITY = 220;

// ---------------------------------------------------------------- shapes (origin on the ground)

function ammoBox(accent: string, tall: number): BufferGeometry {
  const g = new GeoBuilder();
  g.box(0, tall / 2, 0, 0.24, tall, 0.16, lin('#39465c'));
  g.box(0, tall * 0.62, 0, 0.25, tall * 0.24, 0.17, lin(accent), 0.45);
  g.box(0, tall + 0.012, 0, 0.18, 0.024, 0.1, lin('#e6e0d3'));
  for (let i = -1; i <= 1; i++) g.cylinder(p(i * 0.055, tall + 0.024, 0), p(i * 0.055, tall + 0.075, 0), 0.018, 0.006, 6, lin('#d5a552'), 0.3);
  return g.build({ glow: true });
}

function cellModel(big: boolean): BufferGeometry {
  const g = new GeoBuilder();
  const h = big ? 0.34 : 0.22;
  const r = big ? 0.11 : 0.07;
  g.cylinder(p(0, 0.02, 0), p(0, h, 0), r, r, 6, lin('#63d8ff'), 0.55);
  g.cylinder(p(0, 0, 0), p(0, 0.05, 0), r * 1.2, r * 1.2, 6, lin('#e6e0d3'));
  g.cylinder(p(0, h - 0.02, 0), p(0, h + 0.035, 0), r * 1.2, r * 0.8, 6, lin('#e6e0d3'));
  if (big) g.cylinder(p(0, h * 0.45, 0), p(0, h * 0.6, 0), r * 1.12, r * 1.12, 6, lin('#27395c'));
  return g.build({ glow: true });
}

function dressingModel(): BufferGeometry {
  const g = new GeoBuilder();
  g.cylinder(p(-0.11, 0.085, 0), p(0.11, 0.085, 0), 0.085, 0.085, 12, lin('#f4efe4'), 0.15);
  g.cylinder(p(-0.025, 0.085, 0), p(0.025, 0.085, 0), 0.09, 0.09, 12, lin('#ff6b5a'), 0.45);
  g.box(0.06, 0.17, 0, 0.07, 0.012, 0.022, lin('#ff6b5a'), 0.6);
  g.box(0.06, 0.17, 0, 0.022, 0.012, 0.07, lin('#ff6b5a'), 0.6);
  return g.build({ glow: true });
}

export function fragModel(): BufferGeometry {
  const g = new GeoBuilder();
  g.ellipsoid(0, 0.085, 0, 0.078, 0.085, 0.078, lin('#313b4c'), 0, 10, 7);
  g.cylinder(p(0, 0.07, 0), p(0, 0.1, 0), 0.084, 0.084, 10, lin('#ff7a2a'), 0.8);
  g.cylinder(p(0, 0.16, 0), p(0, 0.2, 0), 0.028, 0.022, 6, lin('#a3adbc'));
  g.box(0.03, 0.19, 0, 0.07, 0.014, 0.02, lin('#a3adbc'));
  return g.build({ glow: true });
}

export function cloudCanister(): BufferGeometry {
  const g = new GeoBuilder();
  g.cylinder(p(0, 0.02, 0), p(0, 0.2, 0), 0.065, 0.065, 10, lin('#e6e8e4'), 0.15);
  g.cylinder(p(0, 0.08, 0), p(0, 0.12, 0), 0.07, 0.07, 10, lin('#5bd6c4'), 0.7);
  g.cylinder(p(0, 0.2, 0), p(0, 0.235, 0), 0.05, 0.03, 8, lin('#39465c'));
  g.cylinder(p(0, 0, 0), p(0, 0.025, 0), 0.05, 0.065, 8, lin('#39465c'));
  return g.build({ glow: true });
}

function shieldModel(): BufferGeometry {
  const g = new GeoBuilder();
  const hex = (r: number): [number, number][] => [[0, r * 1.15], [-r, r * 0.55], [-r * 0.75, -r * 0.75], [0, -r * 1.15], [r * 0.75, -r * 0.75], [r, r * 0.55]];
  const shift = (pts: [number, number][]): [number, number][] => pts.map(([x, y]) => [x, y + 0.2]);
  g.extrude(shift(hex(0.16)), -0.025, 0.025, lin('#ffffff'), 0.35);
  g.extrude(shift(hex(0.1)), -0.035, 0.035, lin('#8f9aa8'), 0.1);
  return g.build({ glow: true });
}

function attachmentModel(): BufferGeometry {
  const g = new GeoBuilder();
  const navy = lin('#27395c');
  g.box(0, 0.05, 0, 0.1, 0.04, 0.2, navy);
  g.cylinder(p(0, 0.12, -0.07), p(0, 0.12, 0.07), 0.05, 0.05, 10, lin('#a3adbc'));
  g.cylinder(p(0, 0.12, -0.075), p(0, 0.12, -0.085), 0.036, 0.036, 10, lin('#b58bff'), 1);
  g.box(0, 0.08, 0, 0.035, 0.04, 0.06, navy);
  return g.build({ glow: true });
}

function backpackModel(): BufferGeometry {
  const g = new GeoBuilder();
  g.box(0, 0.17, 0, 0.3, 0.32, 0.18, lin('#8d6b45'));
  g.box(0, 0.33, 0, 0.32, 0.06, 0.2, lin('#6f5233'));
  g.box(0, 0.12, -0.11, 0.22, 0.13, 0.05, lin('#a5815a'));
  g.box(0, 0.27, -0.095, 0.3, 0.025, 0.012, lin('#f4a235'), 0.35);
  for (const s of [-1, 1]) g.box(s * 0.08, 0.2, 0.1, 0.035, 0.26, 0.025, lin('#27395c'));
  return g.build({ glow: true });
}

function crateBase(): BufferGeometry {
  const g = new GeoBuilder();
  const shell = lin('#e9a23c');
  const navy = lin('#27395c');
  g.box(0, 0.21, 0, 0.92, 0.38, 0.6, shell);
  for (const x of [-0.4, 0.4]) g.box(x, 0.21, 0, 0.14, 0.42, 0.64, navy);
  g.box(0, 0.03, 0, 0.96, 0.06, 0.64, navy);
  g.box(0, 0.33, -0.31, 0.26, 0.05, 0.015, lin('#fff1cf'), 0.8);
  return g.build({ glow: true });
}

/** Hinged along the back edge, which is its local origin. */
function crateLid(): BufferGeometry {
  const g = new GeoBuilder();
  const navy = lin('#27395c');
  g.box(0, 0.055, -0.3, 0.94, 0.11, 0.62, lin('#f4b453'));
  for (const x of [-0.4, 0.4]) g.box(x, 0.065, -0.3, 0.15, 0.13, 0.66, navy);
  g.box(0, 0.115, -0.3, 0.3, 0.015, 0.14, lin('#e6e0d3'));
  return g.build({ glow: true });
}

function logModel(color: string): BufferGeometry {
  const g = new GeoBuilder();
  g.cylinder(p(0, 0.04, 0), p(0, 0.3, 0), 0.12, 0.12, 10, lin('#ff8a2a'), 0.35);
  g.ellipsoid(0, 0.3, 0, 0.12, 0.08, 0.12, lin('#ff8a2a'), 0.35, 10, 4, 'top');
  g.cylinder(p(0, 0, 0), p(0, 0.06, 0), 0.15, 0.15, 10, lin('#27395c'));
  g.cylinder(p(0, 0.14, 0), p(0, 0.21, 0), 0.127, 0.127, 10, lin(color), 0.9);
  g.cylinder(p(0, 0.36, 0), p(0, 0.42, 0), 0.025, 0.02, 6, lin('#fff1cf'), 1);
  return g.build({ glow: true });
}

function stationModel(): BufferGeometry {
  const g = new GeoBuilder();
  const navy = lin('#27395c');
  const ceramic = lin('#e6e0d3');
  g.cylinder(p(0, 0, 0), p(0, 0.18, 0), 0.75, 0.66, 8, navy);
  g.cylinder(p(0, 0.18, 0), p(0, 0.24, 0), 0.6, 0.6, 16, ceramic);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const x = Math.cos(a) * 0.5;
    const z = Math.sin(a) * 0.5;
    g.cylinder(p(x, 0.2, z), p(x * 0.55, 1.9, z * 0.55), 0.07, 0.04, 6, ceramic);
    g.cylinder(p(x * 0.62, 1.66, z * 0.62), p(x * 0.55, 1.9, z * 0.55), 0.06, 0.05, 6, lin('#f4a235'), 0.5);
  }
  g.cylinder(p(0, 0.2, 0), p(0, 1.2, 0), 0.14, 0.1, 8, navy);
  g.ellipsoid(0, 1.35, 0, 0.13, 0.17, 0.13, lin('#ffd27a'), 1, 10, 7);
  return g.build({ glow: true });
}

const AMMO_COLOR = { light: '#ffd23f', heavy: '#4be8cf', shells: '#ff6a4a' } as const;

function itemColor(item: Item): string {
  switch (item.type) {
    case 'weapon': return '#ffb648';
    case 'ammo': return AMMO_COLOR[item.ammo];
    case 'consumable': return item.kind === 'dressing' ? '#ff8a7a' : '#63d8ff';
    case 'throwable': return item.kind === 'frag' ? '#ff7a2a' : '#c9f1ec';
    case 'shield': return item.max > 100 ? '#ffd23f' : item.max > 75 ? '#b58bff' : item.max > 50 ? '#4be8cf' : '#cfd8e6';
    case 'attachment': return '#b58bff';
    default: return '#e0b070';
  }
}

interface Batch {
  mesh: InstancedMesh;
  count: number;
}

/** Open tube whose opacity fades out toward the top, for flight log and station beacons. */
function fadingTube(): BufferGeometry {
  const geometry = new CylinderGeometry(0.09, 0.09, 1, 8, 4, true);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 4);
  for (let i = 0; i < position.count; i++) colors.set([1, 1, 1, Math.pow(0.5 - position.getY(i), 1.4)], i * 4);
  geometry.setAttribute('color', new BufferAttribute(colors, 4));
  return geometry;
}

export class Pickups {
  readonly group = new Group();
  private readonly batches = new Map<string, Batch>();
  private readonly weapons: HeldWeapons;
  private readonly glows: InstancedMesh;
  private readonly glowGeometry = new RingGeometry(0.2, 0.36, 20).rotateX(-Math.PI / 2);
  private readonly glowMaterial = new MeshBasicMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0.8 });
  private readonly logMeshes = new Map<number, Mesh>();
  private readonly logGeometries = new Map<string, BufferGeometry>();
  private readonly beamGeometry = fadingTube();
  private readonly logBeamMaterial = new MeshBasicMaterial({ color: '#ff8a2a', vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false });
  private readonly logBeams = new Map<number, Mesh>();
  private readonly stationBeams: { mesh: Mesh; material: MeshBasicMaterial; id: number; active: boolean }[] = [];
  private stationMeshes: Mesh[] = [];
  private stationGeometry: BufferGeometry | null = null;
  private glowCount = 0;
  private trailClock = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly v = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  private readonly c = new Color();

  constructor(private readonly material: Material, private readonly particles: Particles) {
    const weaponGroup = new Group();
    this.weapons = new HeldWeapons(weaponGroup, material);
    this.glows = new InstancedMesh(this.glowGeometry, this.glowMaterial, CAPACITY * 2);
    this.glows.instanceMatrix.setUsage(DynamicDrawUsage);
    this.glows.frustumCulled = false;
    this.glows.setColorAt(0, this.c);
    this.glows.count = 0;
    this.group.add(weaponGroup, this.glows);
  }

  loadMap(map: MapDef): void {
    this.clearStations();
    if (!map.stations.length) return;
    this.stationGeometry = stationModel();
    for (const st of map.stations) {
      const mesh = new Mesh(this.stationGeometry, this.material);
      mesh.position.set(st.pos.x, st.pos.y, st.pos.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.stationMeshes.push(mesh);
      const material = new MeshBasicMaterial({ color: '#ffb83d', vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false });
      const beam = new Mesh(this.beamGeometry, material);
      beam.position.set(st.pos.x, st.pos.y + 16, st.pos.z);
      beam.scale.set(1, 30, 1);
      this.group.add(beam);
      this.stationBeams.push({ mesh: beam, material, id: st.id, active: false });
    }
  }

  private clearStations(): void {
    for (const m of this.stationMeshes) this.group.remove(m);
    for (const b of this.stationBeams) {
      this.group.remove(b.mesh);
      b.material.dispose();
    }
    this.stationMeshes = [];
    this.stationBeams.length = 0;
    this.stationGeometry?.dispose();
    this.stationGeometry = null;
  }

  reset(): void {
    for (const m of this.logMeshes.values()) this.group.remove(m);
    for (const m of this.logBeams.values()) this.group.remove(m);
    this.logMeshes.clear();
    this.logBeams.clear();
    for (const b of this.stationBeams) b.active = false;
  }

  handle(events: readonly GameEvent[]): void {
    for (const e of events) {
      if (e.t !== 'station') continue;
      const beam = this.stationBeams.find((b) => b.id === e.station);
      if (beam) beam.active = e.phase === 'start';
    }
  }

  private batch(key: string, make: () => BufferGeometry): Batch {
    let b = this.batches.get(key);
    if (!b) {
      const mesh = new InstancedMesh(make(), this.material, CAPACITY);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      this.group.add(mesh);
      b = { mesh, count: 0 };
      this.batches.set(key, b);
    }
    return b;
  }

  private put(key: string, make: () => BufferGeometry, x: number, y: number, z: number, rx: number, ry: number, rz: number, scale: number): void {
    const b = this.batch(key, make);
    if (b.count >= CAPACITY) return;
    this.q.setFromEuler(this.e.set(rx, ry, rz, 'YXZ'));
    this.m.compose(this.v.set(x, y, z), this.q, this.s.set(scale, scale, scale));
    b.mesh.setMatrixAt(b.count++, this.m);
  }

  private glow(x: number, y: number, z: number, color: string, scale: number, strength: number): void {
    if (this.glowCount >= CAPACITY * 2) return;
    this.m.compose(this.v.set(x, y + 0.02, z), this.q.identity(), this.s.set(scale, 1, scale));
    this.glows.setMatrixAt(this.glowCount, this.m);
    this.glows.setColorAt(this.glowCount, this.c.set(color).multiplyScalar(strength));
    this.glowCount++;
  }

  private item(item: Item, id: number, x: number, y: number, z: number, time: number): void {
    const phase = id * 1.37;
    const spin = time * 0.9 + phase;
    const bob = 0.1 + Math.sin(time * 2 + phase) * 0.035;
    const pulse = 0.75 + Math.sin(time * 3 + phase) * 0.25;
    this.glow(x, y, z, itemColor(item), item.type === 'weapon' ? 1.6 : 1, pulse * 0.7);
    switch (item.type) {
      case 'weapon': {
        const w = this.weapons.get(item.weapon.id);
        this.q.setFromEuler(this.e.set(0, spin * 0.6, 1.35, 'YXZ'));
        this.m.compose(this.v.set(x, y + bob + 0.06, z), this.q, this.s.set(1.15, 1.15, 1.15));
        this.weapons.add(w, this.m);
        break;
      }
      case 'ammo': {
        const ammo = item.ammo;
        this.put(`ammo:${ammo}`, () => ammoBox(AMMO_COLOR[ammo], ammo === 'heavy' ? 0.17 : ammo === 'shells' ? 0.11 : 0.13), x, y + bob * 0.5, z, 0, spin, 0, 1.1);
        break;
      }
      case 'consumable':
        if (item.kind === 'dressing') this.put('dressing', dressingModel, x, y + bob, z, 0, spin, 0, 1.15);
        else this.put(item.kind, () => cellModel(item.kind === 'pack'), x, y + bob, z, 0, spin, 0.12, 1.1);
        break;
      case 'throwable':
        if (item.kind === 'frag') this.put('frag', fragModel, x, y + bob, z, 0, spin, 0.2, 1.35);
        else this.put('canister', cloudCanister, x, y + bob, z, 0, spin, 0.2, 1.3);
        break;
      case 'shield':
        this.put(`shield:${itemColor(item)}`, () => {
          const g = shieldModel();
          const color = g.getAttribute('color');
          const tint = new Color(itemColor(item));
          for (let i = 0; i < color.count; i++) color.setXYZ(i, color.getX(i) * tint.r, color.getY(i) * tint.g, color.getZ(i) * tint.b);
          return g;
        }, x, y + bob, z, 0, spin, 0, 1.15);
        break;
      case 'attachment':
        this.put('attachment', attachmentModel, x, y + bob, z, 0, spin, 0.15, 1.15);
        break;
      case 'backpack':
        this.put('backpack', backpackModel, x, y + bob * 0.4, z, 0, spin, 0, 1);
        break;
    }
  }

  update(ctx: FrameContext): void {
    const { sim, camera, time } = ctx;
    const range = ctx.quality.itemDistance;
    const cx = camera.position.x;
    const cz = camera.position.z;
    for (const b of this.batches.values()) b.count = 0;
    this.weapons.begin();
    this.glowCount = 0;

    for (const g of sim.items) {
      const dx = g.pos.x - cx;
      const dz = g.pos.z - cz;
      if (dx * dx + dz * dz > range * range) continue;
      this.item(g.item, g.id, g.pos.x, g.pos.y, g.pos.z, time);
    }
    for (const c of sim.crates) {
      const dx = c.pos.x - cx;
      const dz = c.pos.z - cz;
      if (dx * dx + dz * dz > range * range * 4) continue;
      const yaw = (c.id % 4) * (Math.PI / 2) + 0.12;
      this.put('crate', crateBase, c.pos.x, c.pos.y, c.pos.z, 0, yaw, 0, 1);
      // The lid swings on the back edge when opened.
      this.v.set(0, 0.4, 0.3).applyEuler(this.e.set(0, yaw, 0, 'YXZ'));
      this.put('crateLid', crateLid, c.pos.x + this.v.x, c.pos.y + this.v.y, c.pos.z + this.v.z, c.opened ? 1.9 : 0, yaw, 0, 1);
      if (!c.opened) this.glow(c.pos.x, c.pos.y, c.pos.z, '#ffb648', 2.4, 0.5 + Math.sin(time * 2.5 + c.id) * 0.2);
    }

    // Thrown charges, extrapolated back to the rendered moment.
    this.trailClock += ctx.dt;
    const trail = this.trailClock > 0.03;
    if (trail) this.trailClock = 0;
    for (const t of sim.throwables) {
      const back = t.resting ? 0 : (1 - ctx.alpha) * DT;
      const x = t.pos.x - t.vel.x * back;
      const y = t.pos.y - t.vel.y * back;
      const z = t.pos.z - t.vel.z * back;
      const tumble = t.resting ? 1.4 : time * 11 + t.id;
      if (t.kind === 'frag') {
        this.put('frag', fragModel, x, y - 0.085, z, tumble, t.id, 0, 1.25);
        const left = Math.max(0, t.fuseAt - ctx.simTime);
        if (Math.sin((FUSE_BLINK / (left + 0.35)) * 6) > 0.2) {
          this.particles.light.spawn({ x, y: y + 0.08, z, color: lin('#ff5a2a'), alpha: 0.95, life: 0.02, size: 0.45, shape: Shape.Glow });
        }
      } else this.put('canister', cloudCanister, x, y - 0.1, z, tumble, t.id, 0, 1.25);
      if (trail && !t.resting && ctx.dt > 0) {
        this.particles.dust.spawn({
          x, y, z, color: lin(t.kind === 'frag' ? '#8f95a0' : '#e8f2f0'), alpha: 0.45, life: 0.45, size: 0.08, size1: 0.3, shape: Shape.Puff,
        });
      }
    }

    this.updateLogs(ctx);
    for (const b of this.stationBeams) {
      b.material.opacity = b.active ? 0.8 + Math.sin(time * 14) * 0.2 : 0.35 + Math.sin(time * 1.7 + b.id) * 0.08;
      b.mesh.scale.x = b.mesh.scale.z = b.active ? 3.2 : 1;
    }

    for (const b of this.batches.values()) {
      b.mesh.count = b.count;
      b.mesh.visible = b.count > 0;
      if (b.count) b.mesh.instanceMatrix.needsUpdate = true;
    }
    this.weapons.end();
    this.glows.count = this.glowCount;
    this.glows.visible = this.glowCount > 0;
    if (this.glowCount) {
      this.glows.instanceMatrix.needsUpdate = true;
      this.glows.instanceColor!.needsUpdate = true;
    }
  }

  private updateLogs(ctx: FrameContext): void {
    const { sim, time } = ctx;
    for (const log of sim.logs) {
      let mesh = this.logMeshes.get(log.id);
      if (!mesh) {
        const color = squadStyle(log.squad, ctx.viewerSquad).color;
        let geometry = this.logGeometries.get(color);
        if (!geometry) this.logGeometries.set(color, (geometry = logModel(color)));
        mesh = new Mesh(geometry, this.material);
        mesh.castShadow = true;
        this.logMeshes.set(log.id, mesh);
        this.group.add(mesh);
        const beam = new Mesh(this.beamGeometry, this.logBeamMaterial);
        beam.scale.set(1, 9, 1);
        this.logBeams.set(log.id, beam);
        this.group.add(beam);
      }
      const beam = this.logBeams.get(log.id)!;
      const free = log.holder === null;
      mesh.visible = free;
      beam.visible = free && log.squad === ctx.viewerSquad;
      mesh.position.set(log.pos.x, log.pos.y + 0.06 + Math.sin(time * 2 + log.id) * 0.03, log.pos.z);
      mesh.rotation.y = time * 0.8;
      beam.position.set(log.pos.x, log.pos.y + 4.9, log.pos.z);
    }
    if (this.logMeshes.size > sim.logs.length) {
      for (const [id, mesh] of this.logMeshes) {
        if (sim.logs.some((l) => l.id === id)) continue;
        this.group.remove(mesh);
        this.group.remove(this.logBeams.get(id)!);
        this.logMeshes.delete(id);
        this.logBeams.delete(id);
      }
    }
  }

  dispose(): void {
    this.reset();
    this.clearStations();
    for (const b of this.batches.values()) {
      b.mesh.geometry.dispose();
      b.mesh.dispose();
    }
    this.batches.clear();
    for (const g of this.logGeometries.values()) g.dispose();
    this.logGeometries.clear();
    this.weapons.dispose();
    this.glowGeometry.dispose();
    this.glowMaterial.dispose();
    this.glows.dispose();
    this.beamGeometry.dispose();
    this.logBeamMaterial.dispose();
  }
}

const FUSE_BLINK = 3;

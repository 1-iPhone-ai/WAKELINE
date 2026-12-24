/**
 * Short-lived, pooled combat effects driven by game events: tracers, muzzle flashes, material
 * impacts and marks, shield, flesh and head feedback, explosions and ability flourishes.
 */
import {
  AdditiveBlending, BufferAttribute, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute,
  InstancedBufferGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, PointLight, Quaternion,
  RingGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { BufferGeometry, Color } from 'three';
import { WAKE } from '../config/tuning';
import { squadStyle } from '../config/teams';
import { WEAPONS } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { addS, normalize, sub, vec } from '../core/math';
import { rayActor } from '../sim/combat/hitbox';
import type { GameEvent } from '../sim/events';
import { Flag } from '../world/brush';
import type { Material } from '../world/brush';
import { QUALITY } from './context';
import type { FrameContext, QualityPreset } from './context';
import { lin } from './geometry';
import { SURFACE_COLOR } from './materials';
import { Particles, Shape } from './particles';
import type { TextureLibrary } from './textures';

const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

const METALS: ReadonlySet<string> = new Set(['steel', 'rail', 'pipe', 'deck', 'teal', 'marker', 'dark']);
const POWDERS: ReadonlySet<string> = new Set(['salt', 'concrete', 'ceramic', 'tile', 'roof']);

// ---------------------------------------------------------------- tracers

const TRACER_VERTEX = /* glsl */ `
  attribute vec2 corner;
  attribute vec3 aTail;
  attribute vec3 aHead;
  attribute vec4 aColor;
  varying vec2 vUv;
  varying vec3 vColor;
  void main() {
    vec3 p = mix(aTail, aHead, corner.x);
    vec3 axis = aHead - aTail;
    vec3 toCam = cameraPosition - p;
    vec3 side = cross(axis, toCam);
    float l = length(side);
    side = l > 0.00001 ? side / l : vec3(0.0, 1.0, 0.0);
    // Keep distant rounds at least about a pixel wide.
    float width = max(aColor.a, length(toCam) * 0.0014);
    p += side * corner.y * width;
    vUv = corner;
    vColor = aColor.rgb;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;

const TRACER_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;
  void main() {
    float across = 1.0 - abs(vUv.y);
    float along = smoothstep(0.0, 0.85, vUv.x);
    float a = along * smoothstep(0.0, 0.55, across);
    if (a < 0.01) discard;
    vec3 col = mix(vColor, vec3(1.0, 0.9, 0.55), smoothstep(0.7, 1.0, across) * along);
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const MAX_TRACERS = 200;

class Tracers {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly tail = new InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 3), 3);
  private readonly head = new InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 3), 3);
  private readonly color = new InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 4), 4);
  private count = 0;

  constructor() {
    this.geometry.setAttribute('corner', new BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2));
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [name, a] of [['aTail', this.tail], ['aHead', this.head], ['aColor', this.color]] as const) {
      a.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute(name, a);
    }
    this.material = new ShaderMaterial({
      vertexShader: TRACER_VERTEX, fragmentShader: TRACER_FRAGMENT, transparent: true, depthWrite: false,
      // The quad's winding flips with the viewing side, so neither face may be culled.
      side: DoubleSide,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  begin(): void {
    this.count = 0;
  }

  push(tx: number, ty: number, tz: number, hx: number, hy: number, hz: number, color: Color, width: number): void {
    if (this.count >= MAX_TRACERS) return;
    const i = this.count++;
    this.tail.setXYZ(i, tx, ty, tz);
    this.head.setXYZ(i, hx, hy, hz);
    this.color.setXYZW(i, color.r, color.g, color.b, width);
  }

  end(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    for (const a of [this.tail, this.head, this.color]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** A tracer drawn for a round that hit before it ever showed up in the simulation state. */
interface Streak {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  speed: number;
  max: number;
  born: number;
  skip: number;
  color: Color;
  width: number;
}

interface Shockwave {
  mesh: Mesh;
  material: MeshBasicMaterial;
  born: number;
  life: number;
  from: number;
  to: number;
}

export class Effects {
  readonly group = new Group();
  readonly particles: Particles;
  /** Camera shake requested this frame, 0..1. */
  shake = 0;
  private readonly tracers = new Tracers();
  private streaks: Streak[] = [];
  private readonly decals: InstancedMesh;
  private readonly decalGeometry: BufferGeometry = new PlaneGeometry(1, 1);
  private readonly decalMaterial: MeshBasicMaterial;
  private readonly decalBorn: Float32Array;
  private decalNext = 0;
  private readonly rings: Shockwave[] = [];
  private readonly ringGeometry = new RingGeometry(0.9, 1, 48);
  private ringNext = 0;
  private readonly lights: { light: PointLight; born: number; power: number; life: number }[] = [];
  private lightNext = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly roll = new Quaternion();
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private readonly n = new Vector3();
  private decalCount = QUALITY.high.decals;

  constructor(textures: TextureLibrary, private readonly clock: { value: number }) {
    this.particles = new Particles(QUALITY.high.particles, clock);
    this.decalMaterial = new MeshBasicMaterial({
      map: textures.get('bulletHole'), transparent: true, depthWrite: false, polygonOffset: true,
      polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.decals = new InstancedMesh(this.decalGeometry, this.decalMaterial, QUALITY.high.decals);
    this.decals.instanceMatrix.setUsage(DynamicDrawUsage);
    this.decals.frustumCulled = false;
    this.decalBorn = new Float32Array(QUALITY.high.decals).fill(-1);
    this.group.add(this.particles.dust.mesh, this.particles.light.mesh, this.tracers.mesh, this.decals);
    for (let i = 0; i < 4; i++) {
      const material = new MeshBasicMaterial({ color: '#ffd59a', transparent: true, depthWrite: false, blending: AdditiveBlending });
      const mesh = new Mesh(this.ringGeometry, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.rings.push({ mesh, material, born: -10, life: 0.3, from: 1, to: 6 });
      this.group.add(mesh);
    }
    this.reset();
  }

  /** Flash lights and the number of retained impact marks follow the quality preset. */
  setQuality(quality: QualityPreset): void {
    while (this.lights.length > quality.flashLights) {
      const l = this.lights.pop()!;
      this.group.remove(l.light);
      l.light.dispose();
    }
    while (this.lights.length < quality.flashLights) {
      const light = new PointLight('#ffc98a', 0, 14, 2);
      this.lights.push({ light, born: -10, power: 0, life: 0.1 });
      this.group.add(light);
    }
    if (quality.decals !== this.decalCount) {
      this.decalCount = quality.decals;
      this.decals.count = quality.decals;
      this.decalNext = 0;
    }
  }

  reset(): void {
    this.particles.clear();
    this.streaks = [];
    this.shake = 0;
    this.decalBorn.fill(-1);
    this.decalNext = 0;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < QUALITY.high.decals; i++) this.decals.setMatrixAt(i, this.m);
    this.decals.instanceMatrix.needsUpdate = true;
    for (const r of this.rings) {
      r.born = -10;
      r.mesh.visible = false;
    }
    for (const l of this.lights) {
      l.born = -10;
      l.light.intensity = 0;
    }
    this.tracers.begin();
    this.tracers.end();
  }

  // ------------------------------------------------------------ building blocks

  private flash(pos: Vec3, color: string, power: number, life: number): void {
    const l = this.lights[this.lightNext++ % Math.max(1, this.lights.length)];
    if (!l) return;
    l.light.position.set(pos.x, pos.y, pos.z);
    l.light.color.set(color);
    l.born = this.clock.value;
    l.power = power;
    l.life = life;
    l.light.intensity = power;
  }

  /** Ground-plane expanding ring (explosions, landings, deployments). */
  ring(pos: Vec3, color: string, from: number, to: number, life: number): void {
    const r = this.rings[this.ringNext++ % this.rings.length]!;
    r.mesh.position.set(pos.x, pos.y + 0.04, pos.z);
    r.material.color.set(color);
    r.born = this.clock.value;
    r.life = life;
    r.from = from;
    r.to = to;
    r.mesh.visible = true;
  }

  private decal(pos: Vec3, normal: Vec3, size: number, color: string): void {
    const i = this.decalNext;
    this.decalNext = (i + 1) % this.decalCount;
    this.n.set(normal.x, normal.y, normal.z).normalize();
    this.q.setFromUnitVectors(this.v.set(0, 0, 1), this.n);
    this.roll.setFromAxisAngle(this.v.set(0, 0, 1), rand(0, Math.PI * 2));
    this.q.multiply(this.roll);
    this.v.set(pos.x, pos.y, pos.z).addScaledVector(this.n, 0.008);
    this.m.compose(this.v, this.q, this.s.set(size, size, size));
    this.decals.setMatrixAt(i, this.m);
    this.decals.setColorAt(i, lin(color));
    this.decalBorn[i] = this.clock.value;
    this.decals.instanceMatrix.needsUpdate = true;
    this.decals.instanceColor!.needsUpdate = true;
  }

  /** Scatter particles around a direction. */
  spray(
    pos: Vec3, dir: Vec3, count: number,
    o: { color: string; shape: number; speed: number; spread: number; size: number; size1?: number; life: number;
      gravity?: number; drag?: number; alpha?: number; additive?: boolean; spin?: number; floor?: number },
  ): void {
    const pool = o.additive ? this.particles.light : this.particles.dust;
    const color = lin(o.color);
    for (let i = 0; i < count; i++) {
      const vx = dir.x * o.speed * rand(0.4, 1) + rand(-1, 1) * o.spread;
      const vy = dir.y * o.speed * rand(0.4, 1) + rand(-1, 1) * o.spread;
      const vz = dir.z * o.speed * rand(0.4, 1) + rand(-1, 1) * o.spread;
      pool.spawn({
        x: pos.x, y: pos.y, z: pos.z, vx, vy, vz, color, alpha: o.alpha, life: o.life * rand(0.7, 1.2),
        size: o.size * rand(0.75, 1.25), size1: o.size1, gravity: o.gravity, drag: o.drag, shape: o.shape,
        spin: o.spin ? rand(-o.spin, o.spin) : 0, floor: o.floor,
      });
    }
  }

  private glow(pos: Vec3, color: string, size: number, life: number, alpha = 1, size1 = size * 1.4): void {
    this.particles.light.spawn({ x: pos.x, y: pos.y, z: pos.z, color: lin(color), alpha, life, size, size1, shape: Shape.Glow });
  }

  private burstRing(pos: Vec3, color: string, size: number, size1: number, life: number, alpha = 1): void {
    this.particles.dust.spawn({ x: pos.x, y: pos.y, z: pos.z, color: lin(color), alpha, life, size, size1, shape: Shape.Ring });
  }

  // ------------------------------------------------------------ specific effects

  private muzzle(pos: Vec3, dir: Vec3, reducedFlash: boolean): void {
    const k = reducedFlash ? 0.5 : 1;
    const a = reducedFlash ? 0.3 : 1;
    const p = addS(pos, dir, 0.12);
    this.glow(p, '#ffc869', 0.55 * k, 0.05, a);
    this.particles.light.spawn({ x: p.x, y: p.y, z: p.z, color: lin('#fff1c4'), alpha: a, life: 0.04, size: 0.3 * k, shape: Shape.Shard, spin: 40 });
    if (!reducedFlash) {
      this.spray(p, dir, 3, { color: '#ffb245', shape: Shape.Spark, speed: 9, spread: 2.2, size: 0.07, life: 0.08, additive: true });
      this.flash(p, '#ffbf6e', 9, 0.07);
    }
  }

  private impact(pos: Vec3, normal: Vec3, mat: Material | 'body' | 'guard' | 'device', extra: boolean): void {
    if (mat === 'body') return;
    const n = normal;
    if (mat === 'guard') {
      this.spray(pos, n, 8, { color: '#bff6ff', shape: Shape.Hex, speed: 3, spread: 1.6, size: 0.1, size1: 0.02, life: 0.3 });
      this.glow(pos, '#8fe8ff', 0.4, 0.12);
      return;
    }
    if (mat === 'device') {
      this.spray(pos, n, 9, { color: '#ffd37a', shape: Shape.Spark, speed: 6, spread: 3, size: 0.07, life: 0.22, gravity: -12, additive: true });
      return;
    }
    const color = SURFACE_COLOR[mat];
    if (mat === 'water') {
      this.spray(pos, { x: 0, y: 1, z: 0 }, 10, { color: '#e6fbf8', shape: Shape.Puff, speed: 4, spread: 1.2, size: 0.12, size1: 0.3, life: 0.45, gravity: -11 });
      this.ring(pos, '#c9f6ee', 0.1, 0.8, 0.45);
      return;
    }
    if (mat === 'glass') {
      this.spray(pos, n, 10, { color: '#d9fbff', shape: Shape.Shard, speed: 3.5, spread: 2.2, size: 0.09, life: 0.4, gravity: -13, spin: 18 });
      this.glow(pos, '#d9fbff', 0.3, 0.07, 0.8);
      this.decal(pos, n, 0.22, '#eefdff');
      return;
    }
    if (METALS.has(mat)) {
      this.spray(pos, n, 8, { color: '#ffc65c', shape: Shape.Spark, speed: 7, spread: 3.2, size: 0.06, life: 0.2, gravity: -13, additive: true });
      this.glow(pos, '#ffdd9a', 0.28, 0.06);
      if (extra) this.spray(pos, n, 2, { color: '#8793a6', shape: Shape.Puff, speed: 1, spread: 0.4, size: 0.1, size1: 0.35, life: 0.35, alpha: 0.55, drag: 3 });
      this.decal(pos, n, 0.1, '#e9edf5');
      this.decal(pos, n, 0.065, '#161a22');
      return;
    }
    const powder = POWDERS.has(mat);
    const floor = n.y > 0.7 ? pos.y - 0.02 : undefined;
    // Dust a shade darker than the surface so it reads against pale salt and ceramic.
    const dust = powder ? '#b3a998' : color;
    this.spray(pos, n, powder ? 5 : 3, { color: dust, shape: Shape.Puff, speed: 1.8, spread: 0.7, size: 0.12, size1: 0.55, life: 0.5, alpha: 0.75, drag: 3.5, floor });
    this.spray(pos, n, 6, {
      color: mat === 'salt' ? '#f7f3ea' : color, shape: Shape.Chip, speed: 3.6, spread: 1.8, size: 0.045, life: 0.45, gravity: -14, spin: 14,
    });
    this.decal(pos, n, 0.13, mat === 'salt' || mat === 'ceramic' || mat === 'tile' ? '#6d655a' : '#241d18');
  }

  private bodyHit(pos: Vec3, shield: number, health: number, head: boolean, reducedFlash: boolean): void {
    const zero = { x: 0, y: 0, z: 0 };
    if (shield > 0) {
      this.spray(pos, zero, 7, { color: '#8fefff', shape: Shape.Hex, speed: 0, spread: 2.4, size: 0.13, size1: 0.04, life: 0.28, drag: 4, additive: false });
      this.glow(pos, '#63d8ff', reducedFlash ? 0.25 : 0.55, 0.1, reducedFlash ? 0.4 : 0.9);
    }
    if (health > 0) {
      this.spray(pos, zero, 5, { color: '#ff5a43', shape: Shape.Puff, speed: 0, spread: 1.1, size: 0.1, size1: 0.3, life: 0.3, drag: 4, alpha: 0.85 });
      this.spray(pos, zero, 5, { color: '#c22f22', shape: Shape.Chip, speed: 0, spread: 2, size: 0.05, life: 0.32, gravity: -10, spin: 12 });
    }
    if (head) {
      this.burstRing(pos, '#ffd23f', 0.15, 0.9, 0.24);
      this.spray(pos, zero, 6, { color: '#ffd23f', shape: Shape.Spark, speed: 0, spread: 5, size: 0.08, life: 0.18, additive: true });
    }
  }

  private shieldBreak(pos: Vec3, reducedFlash: boolean): void {
    const zero = { x: 0, y: 0.3, z: 0 };
    this.spray(pos, zero, 22, { color: '#a5f3ff', shape: Shape.Hex, speed: 2, spread: 3.6, size: 0.17, size1: 0.05, life: 0.55, gravity: -5, drag: 1.5, spin: 8 });
    this.spray(pos, zero, 10, { color: '#ffffff', shape: Shape.Shard, speed: 2, spread: 4.5, size: 0.1, life: 0.4, gravity: -8, spin: 20 });
    this.burstRing(pos, '#63d8ff', 0.3, 2.2, 0.35);
    this.glow(pos, '#8fe8ff', reducedFlash ? 0.6 : 1.4, 0.16, reducedFlash ? 0.35 : 0.9);
  }

  private explosion(pos: Vec3, ctx: FrameContext): void {
    const reduced = ctx.settings.access.reducedFlash;
    const extra = ctx.settings.access.extraEffects;
    const d = ctx.quality.density;
    const up = { x: 0, y: 1, z: 0 };
    const ground = ctx.sim.world.groundAt(pos.x, pos.y + 0.1, pos.z, 2.5);
    const base = { x: pos.x, y: ground ? ground.y : pos.y - 0.25, z: pos.z };
    const floor = ground ? ground.y : undefined;
    // Lifted clear of the ground so the billboard does not end in a hard line.
    this.glow({ x: pos.x, y: pos.y + 1.1, z: pos.z }, '#ffe09a', reduced ? 1.6 : 2.8, 0.12, reduced ? 0.3 : 0.85, reduced ? 2.2 : 4);
    this.spray(pos, up, Math.ceil(14 * d), { color: '#ff9b36', shape: Shape.Glow, speed: 3, spread: 3.4, size: 0.9, size1: 1.9, life: 0.34, drag: 3, additive: true, alpha: reduced ? 0.45 : 0.9, floor });
    this.spray(pos, up, Math.ceil(10 * d), { color: '#ff7a2a', shape: Shape.Puff, speed: 3, spread: 3, size: 0.8, size1: 1.8, life: 0.36, drag: 3.5, alpha: 0.9, floor });
    this.spray(pos, up, Math.ceil(14 * d), { color: '#56504b', shape: Shape.Puff, speed: 2.2, spread: 2.2, size: 0.9, size1: 3, life: 1.5, drag: 1.8, alpha: 0.7, floor });
    this.spray(pos, up, Math.ceil(30 * d), { color: '#ffc14d', shape: Shape.Spark, speed: 9, spread: 11, size: 0.1, life: 0.5, gravity: -15, additive: true });
    if (extra) this.spray(pos, up, Math.ceil(16 * d), { color: '#3b4458', shape: Shape.Chip, speed: 7, spread: 6, size: 0.09, life: 0.9, gravity: -16, spin: 16 });
    this.ring(base, '#ffd59a', 0.6, 6, 0.32);
    if (ground) this.decal(base, ground.normal, 2.4, '#2a231d');
    this.flash({ x: pos.x, y: pos.y + 0.6, z: pos.z }, '#ffb15c', reduced ? 10 : 60, 0.25);
    if (ctx.viewer) {
      const dist = Math.hypot(pos.x - ctx.viewer.pos.x, pos.y - ctx.viewer.pos.y - 1, pos.z - ctx.viewer.pos.z);
      this.shake = Math.max(this.shake, Math.max(0, 1 - dist / 14));
    }
  }

  private landingDust(pos: Vec3, count: number, spread: number): void {
    const color = lin('#cfc4b0');
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand(0, 0.5);
      this.particles.dust.spawn({
        x: pos.x + Math.cos(a) * 0.25, y: pos.y + 0.06, z: pos.z + Math.sin(a) * 0.25,
        vx: Math.cos(a) * spread, vy: rand(0.1, 0.5), vz: Math.sin(a) * spread,
        color, alpha: 0.6, life: rand(0.3, 0.55), size: 0.12, size1: 0.5, drag: 4, shape: Shape.Puff, floor: pos.y - 0.02,
      });
    }
  }

  // ------------------------------------------------------------ events

  handle(events: readonly GameEvent[], ctx: FrameContext): void {
    const { sim } = ctx;
    const reduced = ctx.settings.access.reducedFlash;
    const extra = ctx.settings.access.extraEffects;
    const viewerId = ctx.hiddenId;
    const colorOf = (squad: number) => squadStyle(squad, ctx.viewerSquad).color;
    for (const e of events) {
      switch (e.t) {
        case 'shot': {
          const mine = e.actor === viewerId;
          if (!mine) this.muzzle(e.pos, e.dir, reduced);
          else if (!reduced) this.flash(addS(e.pos, e.dir, 0.3), '#ffbf6e', 5, 0.06);
          this.streak(e.actor, e.pos, e.dir, WEAPONS[e.weapon], ctx);
          break;
        }
        case 'impact':
          this.impact(e.pos, e.normal, e.mat, extra);
          break;
        case 'hit':
          if (e.victim !== viewerId && e.source !== 'zone' && e.source !== 'bleed' && e.source !== 'bounds') {
            this.bodyHit(e.pos, e.shield, e.health, e.part === 'head', reduced);
          }
          break;
        case 'guardHit':
          if (e.victim !== viewerId) this.impact(e.pos, { x: 0, y: 0.2, z: 0 }, 'guard', extra);
          break;
        case 'shieldBreak':
          if (e.victim !== viewerId) this.shieldBreak(e.pos, reduced);
          break;
        case 'explosion':
          this.explosion(e.pos, ctx);
          break;
        case 'cloud':
          this.spray(e.pos, { x: 0, y: 0.3, z: 0 }, 14, { color: '#dfe8e8', shape: Shape.Puff, speed: 1, spread: 5, size: 0.8, size1: 2.6, life: 0.8, drag: 3, alpha: 0.8 });
          break;
        case 'down': {
          const a = sim.actor(e.victim);
          if (a && e.victim !== viewerId) {
            const at = { x: e.pos.x, y: e.pos.y + 0.8, z: e.pos.z };
            this.burstRing(at, colorOf(a.squad), 0.3, 1.8, 0.4);
            this.spray(at, { x: 0, y: 0.4, z: 0 }, 12, { color: colorOf(a.squad), shape: Shape.Shard, speed: 2, spread: 2.4, size: 0.11, life: 0.5, gravity: -9, spin: 14 });
          }
          break;
        }
        case 'elim': {
          const a = sim.actor(e.victim);
          if (!a || e.victim === viewerId) break;
          const at = { x: e.pos.x, y: e.pos.y + 0.6, z: e.pos.z };
          this.spray(at, { x: 0, y: 1, z: 0 }, 18, { color: '#fbf8f0', shape: Shape.Shard, speed: 3, spread: 1.6, size: 0.13, size1: 0.02, life: 0.7, gravity: -7, spin: 12 });
          this.spray(at, { x: 0, y: 1, z: 0 }, 14, { color: colorOf(a.squad), shape: Shape.Chip, speed: 3.4, spread: 2, size: 0.07, life: 0.8, gravity: -9, spin: 14 });
          this.spray(at, { x: 0, y: 0, z: 0 }, 6, { color: '#d8d2c6', shape: Shape.Puff, speed: 0, spread: 0.8, size: 0.4, size1: 1.3, life: 0.7, alpha: 0.6, drag: 2 });
          this.ring(e.pos, colorOf(a.squad), 0.2, 1.6, 0.45);
          break;
        }
        case 'revived': {
          const a = sim.actor(e.actor);
          const color = colorOf(a?.squad ?? ctx.viewerSquad);
          if (e.actor !== viewerId) {
            this.spray({ x: e.pos.x, y: e.pos.y + 0.3, z: e.pos.z }, { x: 0, y: 1, z: 0 }, 14, { color, shape: Shape.Chip, speed: 2, spread: 0.5, size: 0.07, life: 0.8, drag: 1.5 });
          }
          this.ring(e.pos, color, 0.3, 1.4, 0.5);
          break;
        }
        case 'device': {
          const color = colorOf(e.squad);
          if (e.phase === 'deploy') {
            if (e.kind !== 'gust') this.ring(e.pos, color, 0.2, 1.6, 0.45);
            this.glow(e.pos, color, 0.8, 0.18, 0.7);
          } else if (e.phase === 'hit') this.impact(e.pos, { x: 0, y: 1, z: 0 }, 'device', extra);
          else if (e.phase === 'destroyed') {
            this.impact(e.pos, { x: 0, y: 1, z: 0 }, 'device', extra);
            this.spray(e.pos, { x: 0, y: 1, z: 0 }, 10, { color: '#31466b', shape: Shape.Chip, speed: 3, spread: 2.2, size: 0.09, life: 0.7, gravity: -12, spin: 14 });
            this.burstRing(e.pos, color, 0.2, 1.4, 0.3);
          } else this.burstRing(e.pos, color, 0.6, 0.1, 0.3, 0.7);
          break;
        }
        case 'trip': {
          const color = colorOf(e.squad);
          this.burstRing(e.pos, color, 0.2, 1.6, 0.4);
          this.spray(e.pos, e.dir, 8, { color, shape: Shape.Spark, speed: 6, spread: 1.5, size: 0.08, life: 0.35 });
          break;
        }
        case 'ability': {
          if (e.actor === viewerId) break;
          const a = sim.actor(e.actor);
          if (!a) break;
          this.ring(e.pos, colorOf(a.squad), 0.3, 1.5, 0.35);
          this.spray({ x: e.pos.x, y: e.pos.y + 1, z: e.pos.z }, { x: 0, y: 1, z: 0 }, 8, { color: colorOf(a.squad), shape: Shape.Spark, speed: 2, spread: 2.5, size: 0.08, life: 0.3 });
          break;
        }
        case 'door':
          if (e.broken) {
            const at = { x: e.pos.x, y: e.pos.y + 1.1, z: e.pos.z };
            this.spray(at, { x: 0, y: 0.3, z: 0 }, 24, { color: '#2f8d89', shape: Shape.Chip, speed: 2, spread: 4, size: 0.13, life: 0.8, gravity: -13, spin: 14 });
            this.spray(at, { x: 0, y: 0, z: 0 }, 8, { color: '#8f98a3', shape: Shape.Puff, speed: 0, spread: 1.4, size: 0.5, size1: 1.4, life: 0.7, drag: 2, alpha: 0.6 });
          }
          break;
        case 'sound':
          if (!extra) break;
          if (e.kind === 'land' && e.loud >= 14) this.landingDust(e.pos, e.loud > 20 ? 14 : 7, e.loud > 20 ? 2.6 : 1.4);
          else if (e.kind === 'slide') this.landingDust(e.pos, 6, 1);
          else if (e.kind === 'rebound') this.spray({ x: e.pos.x, y: e.pos.y + 0.6, z: e.pos.z }, { x: 0, y: 0, z: 0 }, 7, { color: '#fff4dc', shape: Shape.Spark, speed: 0, spread: 3.5, size: 0.07, life: 0.2 });
          break;
        case 'wakeStart': {
          const w = sim.wakes.find((x) => x.id === e.wake);
          if (!w || w.points.length < 2) break;
          if (ctx.viewer && Math.hypot(e.pos.x - ctx.viewer.pos.x, e.pos.z - ctx.viewer.pos.z) > WAKE.rippleRadius) break;
          const a = w.points[w.points.length - 2]!;
          const b = w.points[w.points.length - 1]!;
          const dir = normalize(sub(b, a));
          const color = colorOf(w.squad);
          const at = vec(e.pos.x, e.pos.y + 0.15, e.pos.z);
          this.ring(at, color, 0.3, 2.4, 0.5);
          if (e.creator !== viewerId) {
            this.spray(at, dir, Math.ceil(12 * ctx.quality.density), { color, shape: Shape.Spark, speed: 9, spread: 0.8, size: 0.1, life: 0.45, drag: 2 });
          }
          break;
        }
        case 'wakeRide':
          if (e.rider !== viewerId) {
            const a = sim.actor(e.rider);
            if (a) this.ring(a.pos, '#d9fff6', 0.2, 1.2, 0.3);
          }
          break;
        case 'heal':
          if (e.phase === 'done' && e.actor !== viewerId) {
            this.spray({ x: e.pos.x, y: e.pos.y + 1, z: e.pos.z }, { x: 0, y: 1, z: 0 }, 9, { color: e.kind === 'dressing' ? '#ffd0c4' : '#8fefff', shape: Shape.Hex, speed: 1.4, spread: 0.6, size: 0.1, life: 0.6 });
          }
          break;
        case 'pickup':
          this.spray({ x: e.pos.x, y: e.pos.y + 0.25, z: e.pos.z }, { x: 0, y: 1, z: 0 }, 6, { color: '#ffffff', shape: Shape.Shard, speed: 1.4, spread: 0.8, size: 0.06, life: 0.3 });
          break;
        case 'returned':
          this.spray(e.pos, { x: 0, y: 1, z: 0 }, 30, { color: '#ffd27a', shape: Shape.Spark, speed: 9, spread: 0.6, size: 0.14, life: 0.9, drag: 1.2 });
          this.ring(e.pos, '#ffd27a', 0.4, 3, 0.7);
          break;
        case 'crate': {
          // The lid comes up: a puff of dust and a few bright chips.
          const lid = { x: e.pos.x, y: e.pos.y + 0.45, z: e.pos.z };
          this.spray(lid, { x: 0, y: 1, z: 0 }, 10, { color: '#ffc45a', shape: Shape.Shard, speed: 2.6, spread: 1.4, size: 0.08, life: 0.55, gravity: -9, spin: 12 });
          this.spray(lid, { x: 0, y: 0.4, z: 0 }, 6, { color: '#e9e1d0', shape: Shape.Puff, speed: 1.2, spread: 1.3, size: 0.2, size1: 0.6, life: 0.55, drag: 3, alpha: 0.6 });
          this.ring(e.pos, '#ffd27a', 0.3, 1.1, 0.35);
          break;
        }
        case 'logTaken': {
          const carrier = sim.actor(e.actor);
          if (!carrier) break;
          const at = { x: carrier.pos.x, y: carrier.pos.y + 0.2, z: carrier.pos.z };
          this.spray(at, { x: 0, y: 1, z: 0 }, 12, { color: colorOf(carrier.squad), shape: Shape.Hex, speed: 2.4, spread: 0.7, size: 0.09, life: 0.6, drag: 1.5 });
          this.ring(at, colorOf(carrier.squad), 0.2, 1.3, 0.45);
          break;
        }
        default:
          break;
      }
    }
  }

  /** Rounds that hit on their first tick never appear in the state; draw them from the shot. */
  private streak(actorId: number, pos: Vec3, dir: Vec3, weapon: (typeof WEAPONS)[keyof typeof WEAPONS], ctx: FrameContext): void {
    const { sim } = ctx;
    const owner = sim.actor(actorId);
    if (!owner) return;
    let flying = false;
    for (const p of sim.projectiles) {
      if (p.owner === actorId && p.age <= ctx.dt + 0.05) {
        flying = true;
        break;
      }
    }
    if (flying) return;
    const pellets = weapon.pellets;
    const spread = pellets > 1 ? Math.tan((weapon.pelletSpread * Math.PI) / 180) : 0;
    const mine = owner.squad === ctx.viewerSquad;
    for (let i = 0; i < pellets; i++) {
      let d = dir;
      if (spread) d = normalize(vec(dir.x + rand(-spread, spread), dir.y + rand(-spread, spread), dir.z + rand(-spread, spread)));
      let reach = Math.min(weapon.range, 80);
      reach *= sim.world.ray(pos, addS(pos, d, reach), Flag.Shot).fraction;
      for (const o of sim.actors) {
        if (o.id === actorId || o.life === 'out' || o.squad === owner.squad) continue;
        // With the world, as the hit code does: a downed head past a thin wall does not stop it.
        const h = rayActor(pos, d, reach, o, sim.world);
        if (h) reach = h.t;
      }
      if (this.streaks.length > 48) this.streaks.shift();
      this.streaks.push({
        x: pos.x, y: pos.y, z: pos.z, dx: d.x, dy: d.y, dz: d.z, speed: weapon.speed, max: reach,
        born: this.clock.value - 0.012, skip: actorId === ctx.hiddenId ? 1.6 : 0,
        color: lin(mine ? '#ff9a14' : '#ff3520'), width: pellets > 1 ? 0.018 : 0.03,
      });
    }
  }

  // ------------------------------------------------------------ per frame

  update(ctx: FrameContext): void {
    const now = this.clock.value;
    this.tracers.begin();
    for (const p of ctx.sim.projectiles) {
      const def = WEAPONS[p.weapon];
      const sx = p.pos.x - p.prev.x;
      const sy = p.pos.y - p.prev.y;
      const sz = p.pos.z - p.prev.z;
      const step = Math.hypot(sx, sy, sz);
      if (step < 1e-6) continue;
      const travelled = p.travelled - (1 - ctx.alpha) * step;
      const skip = p.owner === ctx.hiddenId ? 1.6 : 0;
      const len = Math.min(Math.min(9, def.speed * 0.018), travelled - skip);
      if (len <= 0.05) continue;
      const hx = p.prev.x + sx * ctx.alpha;
      const hy = p.prev.y + sy * ctx.alpha;
      const hz = p.prev.z + sz * ctx.alpha;
      const k = len / step;
      this.tracers.push(
        hx - sx * k, hy - sy * k, hz - sz * k, hx, hy, hz,
        lin(p.squad === ctx.viewerSquad ? '#ff9a14' : '#ff3520'), def.pellets > 1 ? 0.018 : 0.03,
      );
    }
    let keep = 0;
    for (const s of this.streaks) {
      const d = Math.max(0, now - s.born) * s.speed;
      const head = Math.min(s.max, d);
      const tail = Math.max(s.skip, d - Math.min(9, s.speed * 0.018));
      if (tail >= s.max) continue;
      this.streaks[keep++] = s;
      if (head > tail) {
        this.tracers.push(
          s.x + s.dx * tail, s.y + s.dy * tail, s.z + s.dz * tail, s.x + s.dx * head, s.y + s.dy * head, s.z + s.dz * head,
          s.color, s.width,
        );
      }
    }
    this.streaks.length = keep;
    this.tracers.end();

    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      const t = (now - r.born) / r.life;
      if (t >= 1) {
        r.mesh.visible = false;
        continue;
      }
      const s = r.from + (r.to - r.from) * (1 - (1 - t) * (1 - t));
      r.mesh.scale.set(s, s, s);
      r.material.opacity = (1 - t) * 0.6;
    }
    for (const l of this.lights) {
      const t = (now - l.born) / l.life;
      l.light.intensity = t >= 1 || t < 0 ? 0 : l.power * (1 - t) * (1 - t);
    }
    // Retire old impact marks a few at a time.
    let changed = false;
    for (let i = 0; i < this.decalCount; i++) {
      const born = this.decalBorn[i]!;
      if (born >= 0 && now - born > 25) {
        this.decalBorn[i] = -1;
        this.decals.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        changed = true;
      }
    }
    if (changed) this.decals.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.particles.dispose();
    this.tracers.dispose();
    this.decalGeometry.dispose();
    this.decalMaterial.dispose();
    this.decals.dispose();
    this.ringGeometry.dispose();
    for (const r of this.rings) r.material.dispose();
    for (const l of this.lights) l.light.dispose();
  }
}

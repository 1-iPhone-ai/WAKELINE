/**
 * Other contestants: skinned procedural specialists posed every frame from the authoritative
 * state so that head and body line up with the hit volumes, plus practice targets, the downed
 * guard shield, held weapons and contact shadows.
 */
import {
  Bone as ThreeBone, CylinderGeometry, DoubleSide, DynamicDrawUsage, Frustum, Group, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Quaternion, ShaderMaterial, Skeleton, SkinnedMesh, Sphere,
  Euler, Vector3, Color,
} from 'three';
import type { BufferGeometry } from 'three';
import { squadStyle } from '../config/teams';
import type { SpecialistId } from '../config/specialists';
import { MELEE, MOVE } from '../config/tuning';
import { lerpN, wrapAngle } from '../core/math';
import type { GameEvent } from '../sim/events';
import type { Actor } from '../sim/types';
import { Bone, BONE_COUNT, buildSpecialist, buildTarget, LIMB, SHOULDER } from './character-geometry';
import type { FrameContext } from './context';
import { HeldWeapons } from './held-weapons';
import type { HeldWeapon } from './held-weapons';
import { withGlow } from './materials';
import type { TextureLibrary } from './textures';

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

// Scratch objects for posing (no per-frame allocations).
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _u = new Vector3();
const _n = new Vector3();
const _m = new Matrix4();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _e = new Euler();
const _sphere = new Sphere();
const _one = new Vector3(1, 1, 1);
const _v = new Vector3();
const _s = new Vector3();

const hips = new Vector3();
const waist = new Vector3();
const neck = new Vector3();
const head = new Vector3();
const footL = new Vector3();
const footR = new Vector3();
const handL = new Vector3();
const handR = new Vector3();
const shoulderL = new Vector3();
const shoulderR = new Vector3();
const hipL = new Vector3();
const hipR = new Vector3();
const joint = new Vector3();
const end = new Vector3();
const gunPos = new Vector3();
const gunQuat = new Quaternion();
const torsoQuat = new Quaternion();
const hipsQuat = new Quaternion();
const tmp = new Vector3();

/** Point a limb bone's -Y from `from` to `to`, keeping its -Z toward the given front direction. */
function orientLimb(bone: ThreeBone, from: Vector3, to: Vector3, fx: number, fy: number, fz: number): void {
  bone.position.copy(from);
  _y.subVectors(from, to).normalize();
  _z.set(-fx, -fy, -fz).addScaledVector(_y, -(-fx * _y.x - fy * _y.y - fz * _y.z));
  if (_z.lengthSq() < 1e-6) _z.set(1, 0, 0).addScaledVector(_y, -_y.x);
  _z.normalize();
  _x.crossVectors(_y, _z);
  bone.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

/** Orientation with +Y along `from`->`to` and +Z toward the actor's back, twisted about vertical. */
function spineQuat(out: Quaternion, from: Vector3, to: Vector3, twist: number): void {
  _y.subVectors(to, from).normalize();
  _z.set(Math.sin(twist), 0, Math.cos(twist));
  _z.addScaledVector(_y, -_z.dot(_y)).normalize();
  _x.crossVectors(_y, _z);
  out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

/** Two-bone inverse kinematics; writes `joint` and the reachable `end`. */
function solve(root: Vector3, target: Vector3, a: number, b: number, px: number, py: number, pz: number): void {
  _u.subVectors(target, root);
  let d = _u.length();
  if (d < 1e-5) _u.set(0, -1, 0);
  else _u.divideScalar(d);
  d = clamp(d, Math.abs(a - b) + 0.02, a + b - 0.003);
  const along = (a * a - b * b + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a * a - along * along));
  _n.set(px, py, pz);
  _n.addScaledVector(_u, -_n.dot(_u));
  if (_n.lengthSq() < 1e-6) _n.set(0, 0, -1).addScaledVector(_u, _u.z);
  _n.normalize();
  joint.copy(root).addScaledVector(_u, along).addScaledVector(_n, h);
  end.copy(root).addScaledVector(_u, d);
}

/** A point given in a bone frame, returned in actor space. */
function inFrame(out: Vector3, origin: Vector3, q: Quaternion, x: number, y: number, z: number): Vector3 {
  return out.set(x, y, z).applyQuaternion(q).add(origin);
}

const approach = (from: number, target: number, k: number): number => from + (target - from) * k;

/** Relaxed weapon carry per specialist: offset from the chest pivot, then pitch and yaw. */
const IDLE_CARRY: Record<SpecialistId, readonly [number, number, number, number, number]> = {
  skiff: [0.23, -0.37, -0.04, -1.05, 0.1],
  spool: [0.07, -0.19, -0.2, 0.28, 1.15],
  gauge: [0.21, -0.36, -0.07, -0.85, -0.05],
};

const toward = (v: Vector3, x: number, y: number, z: number, w: number): void => {
  if (w <= 0.001) return;
  v.x += (x - v.x) * w;
  v.y += (y - v.y) * w;
  v.z += (z - v.z) * w;
};

interface Weights {
  crouch: number;
  slide: number;
  down: number;
  air: number;
  mantle: number;
  cable: number;
  dive: number;
  sprint: number;
  aim: number;
  reload: number;
  heal: number;
  revive: number;
  idle: number;
  gun: number;
  move: number;
  guard: number;
}

const zeroWeights = (): Weights => ({
  crouch: 0, slide: 0, down: 0, air: 0, mantle: 0, cable: 0, dive: 0, sprint: 0, aim: 0, reload: 0, heal: 0,
  revive: 0, idle: 0, gun: 1, move: 0, guard: 0,
});

interface ActorView {
  key: string;
  specialist: SpecialistId;
  target: boolean;
  root: Group;
  mesh: Mesh;
  bones: ThreeBone[];
  material: MeshLambertMaterial;
  shield: Mesh | null;
  shieldMaterial: ShaderMaterial | null;
  w: Weights;
  fresh: boolean;
  phase: number;
  /** Forward tip of the whole body while diving, radians, and the way it is travelling. */
  lean: number;
  heading: number;
  spin: number;
  seed: number;
  flash: number;
  flashColor: Color;
  /** Render time the collapse started, or -1. */
  outAt: number;
  wasAlive: boolean;
  stance: number;
}

function shieldMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uTime: { value: 0 }, uFlash: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uFlash;
      varying vec2 vUv;
      float hexEdge(vec2 p) {
        vec2 r = vec2(1.0, 1.732);
        vec2 a = mod(p, r) - r * 0.5;
        vec2 b = mod(p - r * 0.5, r) - r * 0.5;
        vec2 g = dot(a, a) < dot(b, b) ? a : b;
        g = abs(g);
        return smoothstep(0.38, 0.48, max(g.x, dot(g, vec2(0.5, 0.866))));
      }
      void main() {
        vec2 p = vec2(vUv.x * 1.2, vUv.y * 0.85) * 8.5;
        float cell = hexEdge(p);
        vec2 b = min(vUv, 1.0 - vUv) * vec2(1.2, 0.85);
        float rim = 1.0 - smoothstep(0.0, 0.05, min(b.x, b.y));
        float sweep = smoothstep(0.93, 1.0, sin(vUv.y * 5.0 - uTime * 3.0));
        float a = 0.1 + cell * 0.32 + rim * 0.75 + sweep * 0.14 + uFlash * 0.5;
        gl_FragColor = vec4(mix(uColor, vec3(1.0), rim * 0.35 + uFlash * 0.6), clamp(a, 0.0, 0.95));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export class Characters {
  readonly group = new Group();
  private readonly views = new Map<number, ActorView>();
  private readonly geometries = new Map<string, BufferGeometry>();
  private readonly weapons: HeldWeapons;
  private readonly weaponGroup = new Group();
  private readonly weaponMaterial = withGlow(new MeshLambertMaterial({ vertexColors: true }));
  private readonly blobs: InstancedMesh;
  private readonly blobGeometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly blobMaterial: MeshBasicMaterial;
  private readonly shieldGeometry = new CylinderGeometry(0.62, 0.62, 0.85, 20, 1, true, Math.PI - 0.96, 1.92);
  private readonly frustum = new Frustum();
  private readonly viewProjection = new Matrix4();
  private blobCount = 0;

  constructor(textures: TextureLibrary) {
    this.weapons = new HeldWeapons(this.weaponGroup, this.weaponMaterial);
    this.blobMaterial = new MeshBasicMaterial({
      map: textures.get('soft'), color: '#000000', transparent: true, opacity: 0.55, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    });
    this.blobs = new InstancedMesh(this.blobGeometry, this.blobMaterial, 96);
    this.blobs.instanceMatrix.setUsage(DynamicDrawUsage);
    this.blobs.frustumCulled = false;
    this.group.add(this.weaponGroup, this.blobs);
  }

  reset(): void {
    for (const v of this.views.values()) this.remove(v);
    this.views.clear();
    this.blobs.count = 0;
    this.weapons.begin();
    this.weapons.end();
  }

  private remove(v: ActorView): void {
    this.group.remove(v.root);
    v.material.dispose();
    v.shieldMaterial?.dispose();
    if (v.mesh instanceof SkinnedMesh) v.mesh.skeleton.dispose();
  }

  private geometry(key: string, make: () => BufferGeometry): BufferGeometry {
    let g = this.geometries.get(key);
    if (!g) this.geometries.set(key, (g = make()));
    return g;
  }

  private create(a: Actor, key: string, color: string, highContrast: boolean): ActorView {
    const root = new Group();
    const material = withGlow(new MeshLambertMaterial({ vertexColors: true }));
    const target = a.appearance === 'target';
    const bones: ThreeBone[] = [];
    let mesh: Mesh;
    if (target) {
      mesh = new Mesh(this.geometry('target:1.8', () => buildTarget(MOVE.standHeight)), material);
      root.add(mesh);
    } else {
      const geometry = this.geometry(key, () => buildSpecialist(a.specialist, color, highContrast));
      const skinned = new SkinnedMesh(geometry, material);
      const inverses: Matrix4[] = [];
      for (let i = 0; i < BONE_COUNT; i++) {
        const b = new ThreeBone();
        bones.push(b);
        inverses.push(new Matrix4());
        root.add(b);
      }
      skinned.bind(new Skeleton(bones, inverses), new Matrix4());
      skinned.frustumCulled = false;
      mesh = skinned;
      root.add(skinned);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    this.group.add(root);
    return {
      key, specialist: a.specialist, target, root, mesh, bones, material, shield: null, shieldMaterial: null,
      w: zeroWeights(), fresh: true, phase: a.id * 1.7, lean: 0, heading: a.yaw, spin: 0, seed: (a.id * 0.618) % 1, flash: 0,
      flashColor: new Color(), outAt: -1, wasAlive: a.life !== 'out', stance: MOVE.standHeight,
    };
  }

  /** React to hits with a short body flash. */
  handle(events: readonly GameEvent[], reducedFlash: boolean): void {
    const k = reducedFlash ? 0.4 : 1;
    for (const e of events) {
      if (e.t === 'hit') {
        const v = this.views.get(e.victim);
        if (!v) continue;
        v.flashColor.set(e.part === 'head' ? '#ffd35a' : e.shield > 0 ? '#62dcff' : '#ff5a40');
        v.flash = 0.3 * k;
      } else if (e.t === 'shieldBreak') {
        const v = this.views.get(e.victim);
        if (!v) continue;
        v.flashColor.set('#c4f6ff');
        v.flash = 0.55 * k;
      } else if (e.t === 'guardHit') {
        const v = this.views.get(e.victim);
        if (v?.shieldMaterial) v.shieldMaterial.uniforms.uFlash!.value = k;
      }
    }
  }

  update(ctx: FrameContext): void {
    const { sim, dt, camera } = ctx;
    const highContrast = ctx.settings.access.highContrast;
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection);
    this.weapons.begin();
    this.blobCount = 0;
    const blobs = ctx.quality.shadows !== 'dynamic';

    for (const a of sim.actors) {
      const color = a.appearance === 'target' ? '#eaa33a' : squadStyle(a.squad, ctx.viewerSquad).color;
      const key = a.appearance === 'target' ? 'target' : `${a.specialist}:${color}:${highContrast ? 1 : 0}`;
      let v = this.views.get(a.id);
      if (v && v.key !== key) {
        this.remove(v);
        v = undefined;
      }
      if (!v) {
        if (a.life === 'out') continue;
        v = this.create(a, key, color, highContrast);
        this.views.set(a.id, v);
      }
      if (a.life === 'out') {
        this.collapse(v, a, ctx);
        continue;
      }
      if (v.outAt >= 0 || !v.wasAlive) {
        v.outAt = -1;
        v.wasAlive = true;
        v.fresh = true;
        v.root.scale.set(1, 1, 1);
      }

      // Interpolated feet position and facing.
      let x = a.pos.x;
      let y = a.pos.y;
      let z = a.pos.z;
      const jx = a.pos.x - a.prevPos.x;
      const jy = a.pos.y - a.prevPos.y;
      const jz = a.pos.z - a.prevPos.z;
      if (jx * jx + jy * jy + jz * jz < 9) {
        x = a.prevPos.x + jx * ctx.alpha;
        y = a.prevPos.y + jy * ctx.alpha;
        z = a.prevPos.z + jz * ctx.alpha;
      }
      let yaw = a.prevYaw + wrapAngle(a.yaw - a.prevYaw) * ctx.alpha;
      // Divers face the way they are flying, whatever they are looking at.
      if (a.dive?.phase === 'fall') v.heading = Math.hypot(a.vel.x, a.vel.z) > 4 ? Math.atan2(-a.vel.x, -a.vel.z) : yaw;
      yaw += wrapAngle(v.heading - yaw) * v.w.dive;
      v.root.position.set(x, y, z);
      // A diver tips forward about the hips, further the faster they fall, and rights to land.
      const tip = a.dive?.phase === 'fall' ? clamp((-a.vel.y - 9) / 14, 0, 1) * 1.05 + 0.12 : 0;
      v.lean = v.fresh ? tip : approach(v.lean, tip, 1 - Math.exp(-dt * 5));
      if (v.lean > 0.005) {
        const swing = 0.95 * Math.sin(v.lean);
        v.root.position.set(x + swing * Math.sin(yaw), y + 0.95 * (1 - Math.cos(v.lean)), z + swing * Math.cos(yaw));
      }
      v.root.rotation.set(v.lean > 0.005 ? -v.lean : 0, yaw, 0, 'YXZ');

      const hidden = a.id === ctx.hiddenId;
      _sphere.center.set(x, y + 0.9, z);
      _sphere.radius = ctx.quality.shadows === 'dynamic' ? 3.5 : 1.6;
      const visible = !hidden && this.frustum.intersectsSphere(_sphere);
      if (blobs && !a.dive) this.blob(a, x, y, z, ctx);
      v.root.visible = visible;
      if (!visible) {
        v.fresh = true;
        continue;
      }

      if (v.flash > 0.001) {
        v.material.emissive.copy(v.flashColor).multiplyScalar(v.flash);
        v.flash *= Math.exp(-dt * 14);
      } else if (v.flash !== 0) {
        v.flash = 0;
        v.material.emissive.setRGB(0, 0, 0);
      }

      if (v.target) this.poseTarget(v, a);
      else this.pose(v, a, ctx);
      v.fresh = false;
    }
    // Views of actors that left the match.
    if (this.views.size > sim.actors.length) {
      for (const [id, v] of this.views) {
        if (!sim.actor(id)) {
          this.remove(v);
          this.views.delete(id);
        }
      }
    }
    this.weapons.end();
    this.blobs.count = this.blobCount;
    this.blobs.visible = this.blobCount > 0;
    if (this.blobCount) this.blobs.instanceMatrix.needsUpdate = true;
  }

  private blob(a: Actor, x: number, y: number, z: number, ctx: FrameContext): void {
    if (this.blobCount >= 96) return;
    let ground = y;
    let height = 0;
    if (!a.move.grounded) {
      const hit = ctx.sim.world.groundAt(x, y + 0.2, z, 8);
      if (!hit) return;
      ground = hit.y;
      height = y - ground;
    }
    const size = (a.life === 'downed' ? 1.5 : 1.05) * clamp(1 - height / 10, 0.45, 1);
    this.blobs.setMatrixAt(this.blobCount++, _m.compose(_v.set(x, ground + 0.015, z), _q.identity(), _s.set(size, 1, size)));
  }

  private collapse(v: ActorView, a: Actor, ctx: FrameContext): void {
    if (v.wasAlive) {
      v.wasAlive = false;
      v.outAt = ctx.time;
    }
    if (v.outAt < 0) return;
    const t = (ctx.time - v.outAt) / 0.5;
    if (t >= 1 || a.id === ctx.hiddenId) {
      v.root.visible = false;
      v.outAt = -1;
      return;
    }
    const k = t * t;
    v.root.scale.set(1 + k * 0.5, Math.max(0.04, 1 - k * 1.05), 1 + k * 0.5);
    if (v.shield) v.shield.visible = false;
  }

  private poseTarget(v: ActorView, a: Actor): void {
    const height = a.move.crouched ? MOVE.crouchHeight : MOVE.standHeight;
    if (height !== v.stance) {
      v.stance = height;
      v.mesh.geometry = this.geometry(`target:${height}`, () => buildTarget(height));
    }
  }

  // ------------------------------------------------------------ specialist pose

  private pose(v: ActorView, a: Actor, ctx: FrameContext): void {
    const { sim, dt, time } = ctx;
    const w = v.w;
    const m = a.move;
    const downed = a.life === 'downed';
    const yaw = v.root.rotation.y;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const localX = a.vel.x * cos - a.vel.z * sin;
    const localZ = a.vel.x * sin + a.vel.z * cos;
    const speed = Math.hypot(localX, localZ);
    const aiming = !downed && (a.ads > 0.35 || sim.time - a.lastShotAt < 1.1);
    const reviving = a.interaction?.kind === 'revive';
    const weapon = a.weapons[a.active] ?? null;
    const handsBusy = !!m.cable || !!m.mantle || !!a.dive || reviving || !!a.heal || downed || !!a.throwState;
    const idle = speed < 0.3 && m.grounded && !aiming && !m.crouched && !m.sliding && !handsBusy && !a.reload && !a.melee && sim.time - a.lastShotAt > 3;

    const rate = v.fresh ? 1 : 1 - Math.exp(-dt * 13);
    const slow = v.fresh ? 1 : 1 - Math.exp(-dt * 3);
    w.down = approach(w.down, downed ? 1 : 0, v.fresh ? 1 : 1 - Math.exp(-dt * 9));
    w.crouch = approach(w.crouch, !downed && m.crouched && !m.sliding && !m.mantle ? 1 : 0, rate);
    w.slide = approach(w.slide, !downed && m.sliding ? 1 : 0, rate);
    w.air = approach(w.air, !downed && !m.grounded && !m.cable && !m.mantle && !a.dive ? 1 : 0, rate);
    w.mantle = approach(w.mantle, !downed && m.mantle ? 1 : 0, rate);
    w.cable = approach(w.cable, !downed && (m.cable || a.dive?.phase === 'rail') ? 1 : 0, rate);
    w.dive = approach(w.dive, !downed && a.dive?.phase === 'fall' ? 1 : 0, rate);
    w.sprint = approach(w.sprint, !downed && m.sprinting && speed > 5 && !aiming ? 1 : 0, rate);
    w.aim = approach(w.aim, aiming ? 1 : 0, rate);
    w.reload = approach(w.reload, a.reload ? 1 : 0, rate);
    w.heal = approach(w.heal, a.heal ? 1 : 0, rate);
    w.revive = approach(w.revive, reviving ? 1 : 0, rate);
    w.idle = approach(w.idle, idle ? 1 : 0, idle ? slow : rate);
    w.gun = approach(w.gun, weapon && !a.holstered && !handsBusy ? 1 : 0, rate);
    w.move = approach(w.move, m.grounded && !m.sliding ? clamp(speed / 1.6, 0, 1) : 0, rate);
    w.guard = approach(w.guard, downed && a.down?.guardUp ? 1 : 0, rate);

    const id = v.specialist;
    const stride = lerpN(1.25, 2.4, w.sprint);
    if (m.grounded && !m.sliding) v.phase = (v.phase + (speed * dt / stride) * Math.PI * 2) % (Math.PI * 2);

    // ---- joint targets, actor space (front is -Z, the actor's left is -X)
    const breathe = Math.sin(time * 1.9 + v.seed * 7) * 0.006;
    hips.set(0, 0.945, 0.015);
    neck.set(0, 1.465 + breathe, 0);
    head.set(0, 1.63 + breathe * 0.5, 0);
    footL.set(-0.125, LIMB.ankle, -0.045);
    footR.set(0.135, LIMB.ankle, 0.075);
    if (id === 'spool') {
      footL.x -= 0.025;
      footR.x += 0.025;
    }

    if (w.air > 0.001) {
      toward(hips, 0, 0.975, 0.02, w.air);
      toward(neck, 0, 1.485, -0.03, w.air);
      toward(footL, -0.125, 0.36, -0.1, w.air);
      toward(footR, 0.14, 0.2, 0.17, w.air);
    }
    if (w.crouch > 0.001) {
      toward(hips, 0, 0.42, 0.17, w.crouch);
      toward(neck, 0, 0.855, -0.015, w.crouch);
      toward(head, 0, 0.98, -0.015, w.crouch);
      toward(footL, -0.16, LIMB.ankle, -0.18, w.crouch);
      toward(footR, 0.17, LIMB.ankle, 0.2, w.crouch);
    }

    // Walk and run cycle.
    const moving = w.move * (1 - w.slide) * (1 - w.down);
    if (moving > 0.01 && speed > 0.05) {
      const dx = localX / speed;
      const dz = localZ / speed;
      const amp = lerpN(0.27, 0.5, w.sprint) * (1 - w.crouch * 0.45) * moving;
      const lift = lerpN(0.11, 0.26, w.sprint) * (1 - w.crouch * 0.5) * moving;
      const c = Math.cos(v.phase);
      const s = Math.sin(v.phase);
      footL.x += dx * amp * c * 0.7;
      footL.z += dz * amp * c;
      footL.y += lift * Math.max(0, -s);
      footR.x -= dx * amp * c * 0.7;
      footR.z -= dz * amp * c;
      footR.y += lift * Math.max(0, s);
      const bob = Math.abs(s) * 0.035 * moving * (1 - w.crouch * 0.6);
      hips.y += bob - 0.02 * moving;
      neck.y += bob * 0.6;
      const lean = 0.035 * moving + 0.11 * w.sprint;
      neck.x += dx * lean;
      neck.z += dz * lean;
      head.x += dx * lean * 0.35;
      head.z += dz * lean * 0.35;
    }

    if (w.idle > 0.01) {
      if (id === 'skiff') {
        const sway = Math.sin(time * 0.85 + v.seed * 9) * 0.035;
        hips.x += sway * w.idle;
        neck.x += sway * 0.35 * w.idle;
        toward(footL, -0.16, LIMB.ankle, -0.07, w.idle);
      } else if (id === 'spool') {
        toward(footL, -0.205, LIMB.ankle, 0.0, w.idle);
        toward(footR, 0.205, LIMB.ankle, 0.03, w.idle);
        hips.y -= 0.02 * w.idle;
      } else {
        toward(footL, -0.1, LIMB.ankle, -0.02, w.idle);
        toward(footR, 0.12, LIMB.ankle, 0.09, w.idle);
        neck.z += 0.015 * w.idle;
      }
    }
    if (w.slide > 0.001) {
      toward(hips, 0.02, 0.31, 0.03, w.slide);
      toward(neck, 0.02, 0.805, 0.1, w.slide);
      toward(head, 0, 0.975, 0.035, w.slide);
      toward(footL, -0.12, 0.12, -0.66, w.slide);
      toward(footR, 0.22, 0.11, -0.14, w.slide);
    }
    if (w.mantle > 0.001) {
      toward(hips, 0, 0.86, 0.1, w.mantle);
      toward(neck, 0, 1.4, -0.07, w.mantle);
      toward(footL, -0.13, 0.42, 0.1, w.mantle);
      toward(footR, 0.15, 0.24, 0.22, w.mantle);
    }
    if (w.cable > 0.001) {
      const swing = Math.sin(time * 3.1) * 0.03;
      toward(hips, 0, 0.93, 0.05, w.cable);
      toward(footL, -0.1, 0.2 + swing, 0.0, w.cable);
      toward(footR, 0.12, 0.14 - swing, 0.13, w.cable);
    }
    if (w.dive > 0.001) {
      toward(hips, 0, 0.95, 0.12, w.dive);
      toward(neck, 0, 1.42, -0.12, w.dive);
      toward(head, 0, 1.6, -0.12, w.dive);
      toward(footL, -0.27, 0.3, 0.36, w.dive);
      toward(footR, 0.27, 0.3, 0.36, w.dive);
    }
    if (w.revive > 0.001 && !m.crouched) {
      toward(hips, 0, 0.86, 0.1, w.revive);
      toward(neck, 0, 1.38, -0.13, w.revive);
      toward(head, 0, 1.57, -0.11, w.revive);
    }
    if (w.down > 0.001) {
      const crawl = downed ? Math.sin(time * 7) * clamp(speed, 0, 1) * 0.07 : 0;
      toward(hips, 0, 0.31, 0.15, w.down);
      toward(neck, 0, 0.55, -0.265, w.down);
      toward(head, 0, 0.58, -0.45, w.down);
      toward(footL, -0.18, LIMB.ankle, 0.4 + crawl, w.down);
      toward(footR, 0.2, LIMB.ankle + 0.02, 0.36 - crawl, w.down);
    }

    // ---- torso
    const twist = -0.3 * w.gun * (1 - w.sprint) * (1 - w.down) * (1 - w.idle);
    waist.copy(hips);
    waist.y += 0.04;
    spineQuat(torsoQuat, waist, neck, twist);
    spineQuat(hipsQuat, hips, tmp.copy(hips).lerp(neck, 0.35).setY(hips.y + 0.3), twist * 0.35);
    const bones = v.bones;
    bones[Bone.Hips]!.position.copy(hips);
    bones[Bone.Hips]!.quaternion.copy(hipsQuat);
    bones[Bone.Torso]!.position.copy(waist);
    bones[Bone.Torso]!.quaternion.copy(torsoQuat);

    // ---- head
    const look = a.prevPitch + (a.pitch - a.prevPitch) * ctx.alpha;
    let headYaw = 0;
    if (id === 'spool') headYaw = Math.sin(time * 0.55 + v.seed * 11) * 0.55 * w.idle;
    else if (id === 'gauge') headYaw = Math.sin(time * 0.37 + v.seed * 5) * 0.35 * w.idle;
    bones[Bone.Head]!.position.copy(head);
    // A leaning diver keeps their chin up to see where they are going.
    const chin = clamp(look, -0.55, 0.6) * (1 - w.down * 0.8) - w.down * 0.15 + v.lean * 0.6;
    bones[Bone.Head]!.quaternion.setFromEuler(_e.set(chin, headYaw, w.slide * 0.06, 'YXZ'));

    // ---- weapon placement
    const pivotX = neck.x;
    const pivotY = neck.y - 0.075;
    const pivotZ = neck.z;
    const pitch = clamp(look, -1.25, 1.25);
    // Ready (low), aimed, sprinting and idle carries, as offsets from the chest pivot.
    let ox = 0.135;
    let oy = -0.205;
    let oz = -0.2;
    let gp = pitch * 0.55 - 0.14;
    let gy = 0.2;
    let gr = 0;
    ox = lerpN(ox, 0.07, w.aim);
    oy = lerpN(oy, 0.035, w.aim);
    oz = lerpN(oz, -0.22, w.aim);
    gp = lerpN(gp, pitch, w.aim);
    gy = lerpN(gy, 0, w.aim);
    if (w.sprint > 0.001) {
      const pump = Math.sin(v.phase * 2) * 0.025;
      ox = lerpN(ox, 0.11, w.sprint);
      oy = lerpN(oy, -0.24 + pump, w.sprint);
      oz = lerpN(oz, -0.14, w.sprint);
      gp = lerpN(gp, 0.55, w.sprint);
      gy = lerpN(gy, 0.8, w.sprint);
    }
    if (w.idle > 0.001) {
      const carry = IDLE_CARRY[id];
      ox = lerpN(ox, carry[0], w.idle);
      oy = lerpN(oy, carry[1], w.idle);
      oz = lerpN(oz, carry[2], w.idle);
      gp = lerpN(gp, carry[3], w.idle);
      gy = lerpN(gy, carry[4], w.idle);
    }
    // Recoil kick and reload handling.
    const sinceShot = sim.time - a.lastShotAt;
    if (sinceShot >= 0 && sinceShot < 0.12) {
      const k = 1 - sinceShot / 0.12;
      oz += 0.05 * k;
      gp += 0.1 * k;
    }
    let reloadCycle = 0;
    if (a.reload) {
      const p = clamp((sim.time - a.reload.start) / Math.max(0.1, a.reload.end - a.reload.start), 0, 1);
      reloadCycle = Math.sin(p * Math.PI);
    }
    gr = 0.55 * w.reload;
    gp -= 0.25 * w.reload * (1 - w.aim * 0.5);
    let swing = 0;
    if (a.melee) {
      const t = (sim.time - a.melee.startedAt) / 0.45;
      if (t >= 0 && t < 1) swing = t < MELEE.windup / 0.45 ? -(t / (MELEE.windup / 0.45)) * 0.5 : Math.sin(((t - MELEE.windup / 0.45) / (1 - MELEE.windup / 0.45)) * Math.PI);
    }
    oz -= swing * 0.26;
    ox -= swing * 0.12;
    gy += swing * 0.9;

    const cp = Math.cos(pitch * w.aim);
    const sp = Math.sin(pitch * w.aim);
    gunPos.set(pivotX + ox, pivotY + oy * cp - oz * sp, pivotZ + oy * sp + oz * cp);
    gunQuat.setFromEuler(_e.set(gp, gy, gr, 'YXZ'));

    shoulderL.set(-SHOULDER[id], 0.4, 0).applyQuaternion(torsoQuat).add(waist);
    shoulderR.set(SHOULDER[id], 0.4, 0).applyQuaternion(torsoQuat).add(waist);

    let held: HeldWeapon | null = null;
    if (weapon) held = this.weapons.get(weapon.id);

    // ---- hand targets
    const swingArm = Math.cos(v.phase) * 0.22 * w.move;
    handL.set(shoulderL.x - 0.07, shoulderL.y - 0.54, shoulderL.z - 0.03 + swingArm);
    handR.set(shoulderR.x + 0.07, shoulderR.y - 0.54, shoulderR.z - 0.03 - swingArm);
    if (held && w.gun > 0.001) {
      handR.lerp(_v.copy(gunPos), w.gun);
      const s = held.support;
      inFrame(_v, gunPos, gunQuat, s.x - 0.02, s.y - 0.025, s.z);
      // One-handed idle carries leave the left hand free.
      const twoHands = w.gun * (1 - (id === 'spool' ? 0 : w.idle));
      handL.lerp(_v, twoHands);
    }
    if (w.idle > 0.01) {
      if (id === 'skiff') toward(handL, hips.x - 0.2, hips.y + 0.1, hips.z + 0.01, w.idle);
      else if (id === 'gauge') {
        // Raise the free hand to the monocle every few seconds.
        const cycle = (time * 0.16 + v.seed) % 1;
        const raise = cycle < 0.4 ? Math.sin((cycle / 0.4) * Math.PI) ** 0.4 : 0;
        toward(handL, hips.x - 0.2, hips.y + 0.02, hips.z - 0.05, w.idle);
        toward(handL, head.x - 0.09, head.y - 0.05, head.z - 0.2, w.idle * raise);
      }
    }
    if (a.reload && w.reload > 0.01) {
      inFrame(_v, gunPos, gunQuat, -0.03, -0.08 - reloadCycle * 0.16, -0.1 + reloadCycle * 0.1);
      handL.lerp(_v, w.reload * (0.35 + reloadCycle * 0.65));
    }
    if (a.throwState) {
      const t = clamp((sim.time - a.throwState.start) / 0.35, 0, 1.4);
      const back = t < 0.75 ? Math.min(1, t / 0.55) : 1 - clamp((t - 0.75) / 0.25, 0, 1);
      const fore = clamp((t - 0.75) / 0.35, 0, 1);
      toward(handR, shoulderR.x + 0.1, shoulderR.y + 0.3, shoulderR.z + 0.24, back);
      toward(handR, shoulderR.x, shoulderR.y + 0.08, shoulderR.z - 0.52, fore);
      toward(handL, shoulderL.x + 0.04, shoulderL.y - 0.1, shoulderL.z - 0.45, 1 - fore);
    }
    if (w.heal > 0.001) {
      const pulse = Math.sin(time * 9) * 0.012;
      toward(handL, -0.02, neck.y - 0.22 + pulse, neck.z - 0.19, w.heal);
      toward(handR, 0.12, neck.y - 0.36 - pulse, neck.z - 0.22, w.heal);
    }
    if (w.revive > 0.001) {
      const pump = Math.sin(time * 8) * 0.03;
      const low = m.crouched ? 0.42 : 0.9;
      toward(handL, -0.12, low + pump, -0.46, w.revive);
      toward(handR, 0.12, low - pump, -0.48, w.revive);
    }
    if (w.mantle > 0.001) {
      toward(handL, -0.24, 1.66, -0.4, w.mantle);
      toward(handR, 0.24, 1.66, -0.4, w.mantle);
    }
    if (w.cable > 0.001) {
      toward(handL, -0.06, MOVE.cableHang - 0.04, 0.02, w.cable);
      toward(handR, 0.07, MOVE.cableHang - 0.02, -0.04, w.cable);
    }
    if (w.dive > 0.001) {
      const flutter = Math.sin(time * 17) * 0.02;
      toward(handL, -0.74, 1.4 + flutter, -0.14, w.dive);
      toward(handR, 0.74, 1.4 - flutter, -0.14, w.dive);
    }
    if (w.down > 0.001) {
      toward(handR, 0.27, 0.06, -0.36, w.down);
      toward(handL, -0.27, 0.07, -0.2, w.down);
      toward(handL, -0.14, 0.62, -0.55, w.down * w.guard);
    }

    // ---- arms
    for (let side = 0; side < 2; side++) {
      const shoulder = side ? shoulderR : shoulderL;
      const hand = side ? handR : handL;
      const s = side ? 1 : -1;
      solve(shoulder, hand, LIMB.upper, LIMB.fore, s * 0.75, -0.8 + w.cable * 0.8, 0.35);
      orientLimb(bones[side ? Bone.UpperR : Bone.UpperL]!, shoulder, joint, 0, 0, -1);
      orientLimb(bones[side ? Bone.ForeR : Bone.ForeL]!, joint, end, 0, 0, -1);
      // The weapon follows the trigger hand even when the arm cannot fully reach.
      if (side === 1 && w.gun > 0.99) gunPos.copy(end);
    }

    // ---- legs
    hipL.set(-0.105, -0.025, 0).applyQuaternion(hipsQuat).add(hips);
    hipR.set(0.105, -0.025, 0).applyQuaternion(hipsQuat).add(hips);
    for (let side = 0; side < 2; side++) {
      const hip = side ? hipR : hipL;
      const foot = side ? footR : footL;
      const s = side ? 1 : -1;
      // Knees lead forward; kneel toward the floor when downed.
      solve(hip, foot, LIMB.thigh, LIMB.shin, s * (0.12 + w.slide * 0.3), -w.down * 0.6 + w.slide * 0.45, -1);
      orientLimb(bones[side ? Bone.ThighR : Bone.ThighL]!, hip, joint, 0, 0, -1);
      orientLimb(bones[side ? Bone.ShinR : Bone.ShinL]!, joint, end, 0, 0, -1);
      const boot = bones[side ? Bone.FootR : Bone.FootL]!;
      boot.position.copy(end);
      const raised = clamp((end.y - LIMB.ankle) * 2.2, 0, 0.8);
      boot.quaternion.setFromEuler(_e.set(-raised * (1 - w.slide) - w.down * 1.25 + w.slide * (side ? 0 : 0.35), -s * 0.08, 0, 'YXZ'));
    }

    this.gear(v, a, ctx, speed);

    // ---- held or holstered weapon
    if (held) {
      v.root.updateMatrix();
      if (w.gun > 0.5) _m.compose(gunPos, gunQuat, _one);
      else {
        inFrame(_v, waist, torsoQuat, -0.06, 0.25, 0.215);
        _q.setFromEuler(_e.set(1.25, 0.25, 0.35, 'YXZ')).premultiply(torsoQuat);
        if (w.down > 0.5 || w.heal > 0.5) _v.y -= 0.02;
        _m.compose(_v, _q, _one);
      }
      _m.premultiply(v.root.matrix);
      this.weapons.add(held, _m);
    }

    this.guard(v, a, ctx);
  }

  /** Specialist equipment bones: sail, cable drum, antenna and coat tails. */
  private gear(v: ActorView, a: Actor, ctx: FrameContext, speed: number): void {
    const { time, dt } = ctx;
    const gearA = v.bones[Bone.GearA]!;
    const gearB = v.bones[Bone.GearB]!;
    const w = v.w;
    if (v.specialist === 'skiff') {
      inFrame(gearA.position, waist, torsoQuat, 0, 0.2, 0.2);
      const flutter = Math.sin(time * (3 + speed * 1.6) + v.seed * 9) * (0.05 + Math.min(0.2, speed * 0.022));
      _q2.setFromEuler(_e.set(-Math.min(0.5, speed * 0.05) - w.down * 0.5 - w.crouch * 0.25, flutter, 0, 'YXZ'));
      gearA.quaternion.copy(torsoQuat).multiply(_q2);
    } else if (v.specialist === 'spool') {
      inFrame(gearA.position, waist, torsoQuat, 0, 0.24, 0.265);
      v.spin = (v.spin + dt * (speed * 2.4 + w.revive * 9 + w.cable * 14 + (a.move.forced ? 18 : 0))) % (Math.PI * 2);
      _q2.setFromEuler(_e.set(v.spin, 0, 0));
      gearA.quaternion.copy(torsoQuat).multiply(_q2);
    } else {
      inFrame(gearA.position, waist, torsoQuat, -0.085, 0.4, 0.235);
      const stowed = Math.max(w.sprint, w.slide, w.down, w.dive);
      const fold = lerpN(0.28 + Math.sin(time * 0.6 + v.seed * 4) * 0.04 * w.idle - 0.2 * w.idle, 2.2, stowed);
      _q2.setFromEuler(_e.set(fold, 0, 0.1 + Math.sin(time * 5 + v.seed) * 0.012 * w.move));
      gearA.quaternion.copy(torsoQuat).multiply(_q2);
      inFrame(gearB.position, hips, hipsQuat, 0, 0.01, 0.115);
      const flare = Math.min(0.95, 0.08 + speed * 0.075 + w.crouch * 1.1 + w.slide * 1.2 + w.down * 1.15 + w.air * 0.35);
      _q2.setFromEuler(_e.set(-flare - Math.sin(time * 11 + v.seed * 3) * 0.04 * w.move, 0, 0));
      gearB.quaternion.copy(hipsQuat).multiply(_q2);
    }
  }

  private guard(v: ActorView, a: Actor, ctx: FrameContext): void {
    const up = a.life === 'downed' && !!a.down?.guardUp;
    if (!up) {
      if (v.shield) v.shield.visible = false;
      return;
    }
    if (!v.shield) {
      v.shieldMaterial = shieldMaterial(squadStyle(a.squad, ctx.viewerSquad).color);
      v.shield = new Mesh(this.shieldGeometry, v.shieldMaterial);
      v.shield.position.set(0, 0.52, 0);
      v.shield.renderOrder = 7;
      v.root.add(v.shield);
    }
    v.shield.visible = true;
    const u = v.shieldMaterial!.uniforms;
    u.uTime!.value = ctx.time;
    u.uFlash!.value *= Math.exp(-ctx.dt * 10);
  }

  dispose(): void {
    this.reset();
    for (const g of this.geometries.values()) g.dispose();
    this.geometries.clear();
    this.weapons.dispose();
    this.weaponMaterial.dispose();
    this.blobGeometry.dispose();
    this.blobMaterial.dispose();
    this.blobs.dispose();
    this.shieldGeometry.dispose();
  }
}

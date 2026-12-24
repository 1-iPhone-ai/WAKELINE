/**
 * First-person camera: interpolated eye eased over stair steps, simulation recoil, field of view
 * (zoom, speed and the dive), slide tilt, landing dip and blast shake, plus the title orbit.
 * Comfort effects respect reduced motion.
 */
import { PerspectiveCamera, Vector3 } from 'three';
import type { ViewState } from '../app/contracts';
import { DT } from '../config/game';
import type { Settings } from '../config/settings';
import { MOVE } from '../config/tuning';
import { clamp, wrapAngle } from '../core/math';
import { zoomFor } from '../sim/items/inventory';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import type { MapInfo } from './map-mesh';

const DEG = Math.PI / 180;
const NEAR = 0.06;
/** On wide maps the near plane moves out to keep far surfaces from flickering: standing, and high up. */
const WIDE_NEAR = 0.14;
const AIR_NEAR = 0.35;
const AIR_HEIGHT = 30;
/** Time constant of the ease over a stair step: nine tenths of it is taken up within 80 ms. */
const STEP_EASE = 0.035;

/** Vertical field of view from a horizontal one measured on a 16:9 screen. */
export const verticalFov = (horizontal: number): number => (2 * Math.atan(Math.tan((horizontal * DEG) / 2) * (9 / 16))) / DEG;

const approach = (from: number, to: number, rate: number, dt: number): number => from + (to - from) * (1 - Math.exp(-rate * dt));

export class CameraRig {
  readonly camera = new PerspectiveCamera(70, 16 / 9, NEAR, 2600);
  private wide = false;
  private groundY = 0;
  private actorId = -2;
  private tick = -1;
  private eye = 1.62;
  private eyePrev = 1.62;
  private recoilPitch = 0;
  private recoilPitchPrev = 0;
  private recoilYaw = 0;
  private recoilYawPrev = 0;
  private grounded = true;
  private fallSpeed = 0;
  private dip = 0;
  private dipVelocity = 0;
  private kick = 0;
  private roll = 0;
  private shake = 0;
  /** How far the drawn eye still trails a stair step (drawn height minus the true one). */
  private stepLag = 0;
  /** The feet as drawn last frame, and whether they were walking on the ground then. */
  private readonly feet = new Vector3();
  private walking = false;
  private readonly target = new Vector3();
  private readonly point = new Vector3();
  private width = 1;
  private height = 1;

  setSize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  reset(): void {
    this.actorId = -2;
    this.tick = -1;
    this.dip = this.dipVelocity = this.kick = this.roll = this.shake = 0;
    this.forgetSteps();
  }

  private forgetSteps(): void {
    this.stepLag = 0;
    this.walking = false;
  }

  /**
   * A stair step moves the feet a whole riser in one tick. The eye takes it up over a few frames
   * instead. Only the picture does: the simulation's eye, and so every shot, stays where it is.
   */
  private easeSteps(a: Actor, x: number, y: number, z: number, dt: number): number {
    const m = a.move;
    const walking = m.grounded && !m.mantle && !m.cable && !m.forced && !a.dive;
    this.stepLag *= Math.exp(-dt / STEP_EASE);
    if (walking && this.walking) {
      const dx = x - this.feet.x;
      const dz = z - this.feet.z;
      // Height gained by walking along a slope is not a step.
      const n = m.groundNormal;
      const jolt = y - this.feet.y + (n.x * dx + n.z * dz) / n.y;
      if (dx * dx + dz * dz < 4 && Math.abs(jolt) <= MOVE.stepHeight * 2) {
        this.stepLag = clamp(this.stepLag - jolt, -MOVE.stepHeight, MOVE.stepHeight);
      }
    }
    this.walking = walking;
    this.feet.set(x, y, z);
    return this.stepLag;
  }

  setWorld(info: MapInfo, wide: boolean): void {
    this.wide = wide;
    this.groundY = info.groundY;
  }

  /** Request a brief shake, 0..1. */
  addShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  cinematic(info: MapInfo, t: number): void {
    const angle = t * 0.05 + 0.75;
    const radius = info.extent * 0.36 + 9 + Math.sin(t * 0.11) * info.extent * 0.03;
    const height = info.extent * 0.13 + 7 + Math.sin(t * 0.07 + 2) * info.extent * 0.02;
    const c = info.center;
    this.camera.position.set(c.x + Math.cos(angle) * radius, info.groundY + height, c.z + Math.sin(angle) * radius);
    this.target.set(c.x, info.groundY + 2.5, c.z);
    this.camera.lookAt(this.target);
    this.forgetSteps();
    this.setLens(50, this.wide ? AIR_NEAR : NEAR);
    this.camera.updateMatrixWorld();
  }

  private setLens(fov: number, near: number): void {
    if (Math.abs(fov - this.camera.fov) < 0.005 && near === this.camera.near) return;
    this.camera.fov = fov;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  follow(sim: Sim, a: Actor, view: ViewState, settings: Settings, dt: number, time: number): void {
    if (a.id !== this.actorId) {
      this.actorId = a.id;
      this.tick = -1;
      this.dip = this.dipVelocity = this.kick = this.roll = 0;
      this.grounded = a.move.grounded;
      this.forgetSteps();
    }
    if (sim.tick !== this.tick) {
      const fresh = this.tick < 0 || sim.tick < this.tick;
      if (fresh) this.forgetSteps();
      this.eyePrev = fresh ? a.move.eyeHeight : this.eye;
      this.eye = a.move.eyeHeight;
      this.recoilPitchPrev = fresh ? a.recoilPitch : this.recoilPitch;
      this.recoilPitch = a.recoilPitch;
      this.recoilYawPrev = fresh ? a.recoilYaw : this.recoilYaw;
      this.recoilYaw = a.recoilYaw;
      this.tick = sim.tick;
    }
    const alpha = view.alpha;
    const jx = a.pos.x - a.prevPos.x;
    const jy = a.pos.y - a.prevPos.y;
    const jz = a.pos.z - a.prevPos.z;
    const smooth = jx * jx + jy * jy + jz * jz < 9;
    const x = smooth ? a.prevPos.x + jx * alpha : a.pos.x;
    const y = smooth ? a.prevPos.y + jy * alpha : a.pos.y;
    const z = smooth ? a.prevPos.z + jz * alpha : a.pos.z;
    const eye = this.eyePrev + (this.eye - this.eyePrev) * alpha;

    const calm = settings.access.reducedMotion;
    // Landing dip: a damped spring kicked by the speed of the fall.
    if (!a.move.grounded) this.fallSpeed = Math.max(0, -a.vel.y);
    else if (!this.grounded && !a.move.mantle) {
      this.dipVelocity -= Math.min(1.7, Math.max(0, this.fallSpeed - 3.5) * 0.16);
      this.fallSpeed = 0;
    }
    this.grounded = a.move.grounded;
    if (dt > 0) {
      const steps = Math.min(4, Math.ceil(dt / DT));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        this.dipVelocity += (-this.dip * 190 - this.dipVelocity * 21) * h;
        this.dip += this.dipVelocity * h;
      }
    }

    // Speed widens the view a little, a fast fall rather more; sliding tilts it.
    const speed = Math.hypot(a.vel.x, a.vel.z);
    const alive = a.life === 'alive';
    let kickTarget = alive ? Math.max(0, Math.min(1, (speed - 7.3) / 5)) * 6 : 0;
    if (a.dive?.phase === 'rail') kickTarget = 4;
    else if (a.dive) kickTarget = 3 + Math.max(0, Math.min(1, (Math.hypot(speed, a.vel.y) - 10) / 24)) * 11;
    this.kick = approach(this.kick, kickTarget, a.dive ? 3 : 6, dt);
    const lateral = a.vel.x * Math.cos(view.yaw) - a.vel.z * Math.sin(view.yaw);
    let roll = 0;
    if (a.move.sliding && alive) roll = 0.03 - Math.max(-0.018, Math.min(0.018, lateral * 0.003));
    else if (a.life === 'downed') roll = 0.085;
    this.roll = approach(this.roll, roll, 9, dt);

    this.shake *= Math.exp(-dt * 6);
    const shake = calm ? 0 : this.shake * this.shake;
    const rp = this.recoilPitchPrev + (this.recoilPitch - this.recoilPitchPrev) * alpha;
    const ry = this.recoilYawPrev + wrapAngle(this.recoilYaw - this.recoilYawPrev) * alpha;
    const pitch = Math.max(-1.55, Math.min(1.55, view.pitch + rp + Math.sin(time * 61) * shake * 0.035 + (calm ? 0 : this.dip * 0.09)));
    const yaw = view.yaw + ry + Math.sin(time * 47 + 1.7) * shake * 0.03;

    const step = this.easeSteps(a, x, y, z, dt);
    this.camera.position.set(x, y + step + eye + (calm ? 0 : Math.max(-0.2, this.dip)), z);
    this.camera.rotation.set(pitch, yaw, calm ? 0 : this.roll + Math.sin(time * 53) * shake * 0.03, 'YXZ');

    const weapon = a.weapons[a.active];
    const zoom = weapon && !a.holstered ? 1 + (zoomFor(weapon) - 1) * a.ads : 1;
    const near = !this.wide ? NEAR : y - this.groundY > AIR_HEIGHT ? AIR_NEAR : WIDE_NEAR;
    this.setLens((verticalFov(settings.video.fov) + (calm ? 0 : this.kick * (1 - a.ads))) * zoom, near);
    this.camera.updateMatrixWorld();
  }

  /** World position to CSS pixels. Points behind keep their side so markers can be edge-clamped. */
  project(x: number, y: number, z: number): { x: number; y: number; visible: boolean; behind: boolean } {
    const v = this.point.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = v.z > -this.camera.near;
    const w = Math.max(0.001, Math.abs(v.z));
    const e = this.camera.projectionMatrix.elements;
    const nx = (e[0]! * v.x + e[8]! * v.z) / w;
    const ny = (e[5]! * v.y + e[9]! * v.z) / w;
    return {
      x: ((nx + 1) / 2) * this.width,
      y: ((1 - ny) / 2) * this.height,
      visible: !behind && Math.abs(nx) <= 1 && Math.abs(ny) <= 1,
      behind,
    };
  }
}

/**
 * First-person camera: interpolated eye, simulation recoil, field of view (zoom and speed), slide
 * tilt, landing dip and blast shake, plus the title orbit. Comfort effects respect reduced motion.
 */
import { PerspectiveCamera, Vector3 } from 'three';
import type { ViewState } from '../app/contracts';
import { DT } from '../config/game';
import type { Settings } from '../config/settings';
import { WEAPONS } from '../config/weapons';
import { wrapAngle } from '../core/math';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import type { MapInfo } from './map-mesh';

const DEG = Math.PI / 180;

/** Vertical field of view from a horizontal one measured on a 16:9 screen. */
export const verticalFov = (horizontal: number): number => (2 * Math.atan(Math.tan((horizontal * DEG) / 2) * (9 / 16))) / DEG;

const approach = (from: number, to: number, rate: number, dt: number): number => from + (to - from) * (1 - Math.exp(-rate * dt));

export class CameraRig {
  readonly camera = new PerspectiveCamera(70, 16 / 9, 0.06, 2600);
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
    this.setFov(50);
    this.camera.updateMatrixWorld();
  }

  private setFov(fov: number): void {
    if (Math.abs(fov - this.camera.fov) < 0.005) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  follow(sim: Sim, a: Actor, view: ViewState, settings: Settings, dt: number, time: number): void {
    if (a.id !== this.actorId) {
      this.actorId = a.id;
      this.tick = -1;
      this.dip = this.dipVelocity = this.kick = this.roll = 0;
      this.grounded = a.move.grounded;
    }
    if (sim.tick !== this.tick) {
      const fresh = this.tick < 0 || sim.tick < this.tick;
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

    // Speed widens the view a little; sliding tilts it.
    const speed = Math.hypot(a.vel.x, a.vel.z);
    const alive = a.life === 'alive';
    const kickTarget = alive ? Math.max(0, Math.min(1, (speed - 7.3) / 5)) * 6 : 0;
    this.kick = approach(this.kick, kickTarget, 6, dt);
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

    this.camera.position.set(x, y + eye + (calm ? 0 : Math.max(-0.2, this.dip)), z);
    this.camera.rotation.set(pitch, yaw, calm ? 0 : this.roll + Math.sin(time * 53) * shake * 0.03, 'YXZ');

    const weapon = a.weapons[a.active];
    const zoom = weapon && !a.holstered ? 1 + (WEAPONS[weapon.id].adsZoom - 1) * a.ads : 1;
    this.setFov((verticalFov(settings.video.fov) + (calm ? 0 : this.kick * (1 - a.ads))) * zoom);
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

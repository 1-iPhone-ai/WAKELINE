/**
 * First-person arms and weapon. Lives in its own scene and camera (the renderer clears depth
 * before `render`, so nothing ever clips into walls) and only reads simulation state.
 *
 * Layering, bottom to top: hip / sprint / aim poses, then slide, reload, inspect and gesture
 * offsets, then bob, sway and recoil. The last group rotates about the sight's aiming point
 * while aiming, so that point never leaves the centre of the screen.
 */
import {
  Color, DirectionalLight, Euler, Group, HemisphereLight, Matrix4, PerspectiveCamera, Quaternion, Scene, Vector3,
} from 'three';
import type { WebGLRenderer } from 'three';
import type { ViewModel } from '../app/contracts';
import { DT } from '../config/game';
import type { Settings } from '../config/settings';
import { SPECIALISTS } from '../config/specialists';
import { MELEE, SQUAD, CLOUD, FRAG } from '../config/tuning';
import { WEAPONS, WEAPON_IDS } from '../config/weapons';
import type { WeaponId } from '../config/weapons';
import { magazineSize } from '../sim/actor';
import { Btn } from '../sim/commands';
import type { GameEvent } from '../sim/events';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import { addPose, clamp01, clampN, copyPose, damp, lerpN, mixPose, pose, pulse, ramp, smooth, Spring, track, zeroPose } from './viewmodel/anim';
import type { Key, Pose } from './viewmodel/anim';
import { ArmRig } from './viewmodel/arms';
import { buildItems, CastGlow, Casings, GuardShield, MuzzleFlash, ScopeView } from './viewmodel/effects';
import type { CasingKind, Items } from './viewmodel/effects';
import { disposeGeometries } from './viewmodel/geo';
import { AMMO_SEGMENTS, buildGun } from './viewmodel/guns';
import type { Gun, HandAnchor, HandPoseId, V3 } from './viewmodel/guns';
import { COL, environmentTexture, firstPersonMaterials } from './viewmodel/materials';
import { lockBack, newReloadFrame, sampleReload } from './viewmodel/reload';

/** The view model plus read-only probes used by tests and debug overlays. */
export interface ViewModelProbe extends ViewModel {
  /** Screen position (normalised device coordinates) of the current sight's aiming point. */
  aimPointNdc(): { x: number; y: number };
  /** What the arms are doing right now. */
  probe(): { weapon: WeaponId | null; reload: number; weaponShown: boolean; scoped: number; draws: number; finite: boolean };
}

export function createViewModel(): ViewModelProbe {
  return new FirstPersonView();
}

const HIP_FOV = 55;

interface Handling {
  hip: Pose;
  sprint: Pose;
  adsFov: number;
  kick: { z: number; pitch: number; yaw: number; roll: number };
  flash: number;
  casing: CasingKind;
}

const HANDLING: Record<WeaponId, Handling> = {
  latch: {
    hip: pose(0.122, -0.158, -0.385, 0.012, 0.055, -0.012), sprint: pose(0.07, -0.19, -0.31, -0.3, 0.78, 0.22), adsFov: 42,
    kick: { z: 0.019, pitch: 0.032, yaw: 0.007, roll: 0.022 }, flash: 0.1, casing: 'light',
  },
  bristle: {
    hip: pose(0.113, -0.156, -0.352, 0.012, 0.06, -0.012), sprint: pose(0.085, -0.175, -0.3, -0.22, 0.7, 0.2), adsFov: 45,
    kick: { z: 0.012, pitch: 0.022, yaw: 0.011, roll: 0.028 }, flash: 0.085, casing: 'light',
  },
  bellows: {
    hip: pose(0.126, -0.163, -0.375, 0.016, 0.055, -0.012), sprint: pose(0.08, -0.2, -0.3, -0.3, 0.8, 0.25), adsFov: 46,
    kick: { z: 0.085, pitch: 0.15, yaw: 0.022, roll: 0.055 }, flash: 0.19, casing: 'shell',
  },
  sounder: {
    hip: pose(0.134, -0.173, -0.385, 0.016, 0.055, -0.012), sprint: pose(0.07, -0.2, -0.3, -0.3, 0.76, 0.25), adsFov: 38,
    kick: { z: 0.055, pitch: 0.09, yaw: 0.012, roll: 0.03 }, flash: 0.13, casing: 'heavy',
  },
  kiln: {
    hip: pose(0.146, -0.204, -0.41, 0.022, 0.06, -0.012), sprint: pose(0.095, -0.24, -0.33, -0.26, 0.64, 0.2), adsFov: 44,
    kick: { z: 0.015, pitch: 0.017, yaw: 0.009, roll: 0.02 }, flash: 0.125, casing: 'heavy',
  },
  dart: {
    hip: pose(0.096, -0.126, -0.39, 0.035, 0.17, -0.06), sprint: pose(0.15, -0.2, -0.34, -0.55, 0.16, -0.12), adsFov: 40,
    kick: { z: 0.03, pitch: 0.16, yaw: 0.014, roll: 0.032 }, flash: 0.08, casing: 'light',
  },
};

const SLIDE = pose(-0.03, 0.014, 0.03, -0.04, 0.1, 0.34);
const ON_CABLE = pose(0.012, -0.03, 0.02, 0.03, -0.02, 0.12);
const THROWING = pose(0.05, -0.075, 0.035, -0.28, -0.18, -0.2);
const CASTING = pose(0.035, -0.055, 0.02, -0.16, -0.12, -0.16);
const STOWED = pose(0.2, -0.56, -0.28, -0.85, 0.35, 0.35);
const HOLSTERED = pose(0.24, -0.53, -0.22, -1.1, 0.2, 0.4);

type PoseKey = readonly [number, Pose];
const NONE = pose();
const INSPECT_TIME = 3.0;
const INSPECT: PoseKey[] = [
  [0, NONE], [0.5, pose(-0.06, 0.045, 0.03, 0.14, 0.85, -0.42)], [1.25, pose(-0.065, 0.05, 0.035, 0.18, 0.95, -0.3)],
  [1.85, pose(-0.055, 0.026, 0.0, 0.2, 0.34, 0.98)], [2.45, pose(-0.058, 0.024, -0.005, 0.24, 0.4, 1.08)], [INSPECT_TIME, NONE],
];
const MELEE_GUN: PoseKey[] = [
  [0, NONE], [0.09, pose(0.075, -0.02, 0.07, 0.1, -0.5, -0.38)], [0.19, pose(0.115, -0.06, 0.09, 0.05, -0.72, -0.5)],
  [0.34, pose(0.11, -0.065, 0.085, 0.04, -0.68, -0.45)], [0.6, NONE],
];

function poseTrack(out: Pose, t: number, keys: readonly PoseKey[]): Pose {
  if (t <= keys[0]![0]) return copyPose(out, keys[0]![1]);
  for (let i = 1; i < keys.length; i++) {
    const [tb, b] = keys[i]!;
    if (t > tb) continue;
    const [ta, a] = keys[i - 1]!;
    return mixPose(copyPose(out, a), b, smooth((t - ta) / (tb - ta)));
  }
  return copyPose(out, keys[keys.length - 1]![1]);
}

const WHITE = new Color('#ffffff');

const MELEE_HAND: Key[] = [
  [0, -0.1, -0.2, -0.36], [0.09, -0.19, -0.14, -0.24], [0.155, -0.015, -0.075, -0.52], [0.26, 0.0, -0.08, -0.5],
  [0.42, -0.05, -0.14, -0.42], [0.6, -0.1, -0.2, -0.36],
];
const THROW_HAND: Key[] = [
  [0, -0.125, -0.125, -0.37], [0.36, -0.21, 0.0, -0.25], [0.56, -0.08, 0.055, -0.52], [0.76, 0.01, -0.07, -0.5],
  [1, -0.14, -0.33, -0.34],
];
/** x is the distance from the centre line, toward each hand's own side. */
const MANTLE_HAND: Key[] = [
  [0, 0.13, -0.17, -0.38], [0.22, 0.15, -0.04, -0.47], [0.46, 0.16, -0.11, -0.42], [0.76, 0.19, -0.25, -0.33],
  [1, 0.22, -0.4, -0.26],
];
const VAULT_HAND: Key[] = [
  [0, 0.12, -0.16, -0.36], [0.25, 0.07, -0.15, -0.44], [0.6, 0.11, -0.2, -0.34], [1, 0.22, -0.4, -0.24],
];

const RIGHT_SHOULDER = new Vector3(0.27, -0.27, 0.02);
const LEFT_SHOULDER = new Vector3(-0.22, -0.29, -0.09);
/** World sun direction, shared with nothing: only used to shade the arms consistently. */
const SUN = new Vector3(0.45, 0.82, 0.36).normalize();
const AXIS_X = new Vector3(1, 0, 0);
const UP = new Vector3(0, 1, 0);

interface Hand {
  pos: Vector3;
  quat: Quaternion;
  pose: HandPoseId;
  shoulder: Vector3;
}

const newHand = (): Hand => ({ pos: new Vector3(), quat: new Quaternion(), pose: 'grip', shoulder: new Vector3() });

function blend(h: Hand, pos: Vector3, quat: Quaternion, shape: HandPoseId, w: number): void {
  if (w <= 0) return;
  h.pos.lerp(pos, w);
  h.quat.slerp(quat, w);
  if (w > 0.5) h.pose = shape;
}

const tPos = new Vector3();
const tPos2 = new Vector3();
const tQuat = new Quaternion();
const tQuat2 = new Quaternion();
const tEuler = new Euler();
const tPose = pose();

/** Hanging grip: palm toward the eye, fingers over the top of a horizontal handle. */
const HANG = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 0, -1), new Vector3(1, 0, 0), new Vector3(0, -1, 0)));

const viewQuat = (out: Quaternion, rx: number, ry: number, rz: number): Quaternion => out.setFromEuler(tEuler.set(rx, ry, rz, 'YXZ'));

interface Weights {
  ads: number;
  sprint: number;
  slide: number;
  cable: number;
  heal: number;
  channel: number;
  mantle: number;
  down: number;
  guard: number;
  thrown: number;
  aimed: number;
  reload: number;
  inspect: number;
  holster: number;
  /** Sights come off the eye while reloading, even with aim held. */
  unaim: number;
}

const zeroWeights = (): Weights => ({
  ads: 0, sprint: 0, slide: 0, cable: 0, heal: 0, channel: 0, mantle: 0, down: 0, guard: 0, thrown: 0, aimed: 0,
  reload: 0, inspect: 0, holster: 0, unaim: 0,
});

const approach = (v: number, target: number, step: number): number => (v < target ? Math.min(v + step, target) : Math.max(v - step, target));

class FirstPersonView implements ViewModelProbe {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(HIP_FOV, 16 / 9, 0.01, 12);
  private readonly rig = new Group();
  private readonly mount = new Group();
  private readonly guns = new Map<WeaponId, Gun>();
  private readonly right: ArmRig;
  private readonly left: ArmRig;
  private readonly items: Items;
  private readonly casings: Casings;
  private readonly flash = new MuzzleFlash();
  private readonly shield = new GuardShield();
  private readonly glow = new CastGlow();
  private readonly scope: ScopeView;
  private readonly hemi = new HemisphereLight('#dcecff', '#a9957a', 1.05);
  private readonly sun = new DirectionalLight('#fff1da', 2.1);
  private readonly fill = new DirectionalLight('#bfe4ff', 0.9);

  private sim: Sim | null = null;
  private actorId = -1;
  private lastTick = -1;
  private frac = 0;
  private clock = 0;
  private shown = true;
  private alive = false;
  private warm = false;

  private readonly w = zeroWeights();
  private gun: Gun | null = null;
  private drawFrom: WeaponId | null = null;
  private drawStart = -10;
  private drawEnd = -10;
  private heldId: WeaponId | null = null;
  private wasHolstered = false;
  private wasInspecting = false;
  private inspectTime = INSPECT_TIME;
  /** A cancelled inspect keeps its time, so the pose eases out from where it was. */
  private inspectOn = false;
  /** The weapon the reload animation belongs to, also while it eases out after a swap. */
  private reloadId: WeaponId | null = null;
  private reloadKey = -1;
  private reloadP = 0;
  private reloadEmpty = false;
  private shells = 0;
  private jolts = 0;
  private readonly frame = newReloadFrame();
  private shotAge = 10;
  private pendingShell = false;
  private heat = 0;
  private castAge = 10;
  private castDuration = 0.6;
  private castColor: string = COL.teal;
  private healKind: 'cell' | 'pack' | 'dressing' = 'cell';
  private healP = 0;
  private channelKind: 'revive' | 'station' = 'revive';
  private channelP = 0;
  private channelClock = 0;
  private mantleKind: 'mantle' | 'vault' = 'mantle';
  private mantleU = 0;
  private throwKind: 'frag' | 'cloud' = 'frag';
  private throwU = -1;
  private guardFlash = 0;
  private guardPool = 1;

  private readonly zKick = new Spring(30);
  private readonly pitchKick = new Spring(22);
  private readonly yawKick = new Spring(24);
  private readonly rollKick = new Spring(20, 0.75);
  private readonly land = new Spring(17, 0.72);
  private readonly jolt = new Spring(26, 0.6);
  private readonly flinch = new Spring(22, 0.55);
  private bobPhase = 0;
  private bobAmount = 0;
  private swayYaw = 0;
  private swayPitch = 0;
  private lean = 0;
  private lift = 0;
  private prevYaw = 0;
  private prevPitch = 0;
  private prevVelY = 0;
  private pumpTravel = 0;
  private leftRaise = 0;
  /** How far the weapon is dropped by a draw, and where the current draw started from. */
  private lower = 0;
  private drawLow = 1;
  private reducedMotion = false;

  private readonly mountPos = new Vector3();
  private readonly mountQuat = new Quaternion();
  private readonly baseQuat = new Quaternion();
  private readonly worldToView = new Quaternion();
  private readonly down = new Vector3(0, -1, 0);
  private readonly target: Pose = pose();
  private readonly extra: Pose = pose();
  private readonly rightHand = newHand();
  private readonly leftHand = newHand();
  private readonly both = [{ hand: this.rightHand, side: 1 }, { hand: this.leftHand, side: -1 }] as const;

  constructor() {
    const mats = firstPersonMaterials();
    this.scene.environment = environmentTexture();
    this.scene.environmentIntensity = 0.7;
    // From the camera side, so the faces the player mostly sees keep their shape.
    this.fill.position.set(-0.7, 0.45, 1);
    this.scene.add(this.hemi, this.sun, this.fill, this.rig);
    for (const id of WEAPON_IDS) {
      const gun = buildGun(id);
      gun.root.visible = false;
      this.guns.set(id, gun);
      this.mount.add(gun.root);
    }
    this.mount.add(this.flash.group);
    this.right = new ArmRig(1, mats);
    this.left = new ArmRig(-1, mats);
    this.items = buildItems(mats);
    this.casings = new Casings(mats);
    this.scope = new ScopeView(HANDLING.sounder.adsFov);
    this.left.fore.add(this.items.port, this.items.wrap);
    this.rig.add(
      this.mount, this.right.root, this.left.root, this.casings.group, this.flash.light, this.shield.group,
      this.glow.group, this.scope.group, this.items.cell, this.items.pack, this.items.roll, this.items.frag,
      this.items.cloud, this.items.paddleL, this.items.paddleR, this.items.trolley, this.items.shell,
    );
  }

  setVisible(visible: boolean): void {
    this.shown = visible;
  }

  render(renderer: WebGLRenderer, aspect: number): void {
    if (!this.warm) {
      // Compile every shape and effect once so a first swap or shot does not hitch.
      renderer.compile(this.scene, this.camera);
      this.warm = true;
    }
    if (!this.shown || !this.alive) return;
    if (Math.abs(this.camera.aspect - aspect) > 1e-4) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
    renderer.autoClear = auto;
  }

  dispose(): void {
    for (const gun of this.guns.values()) {
      disposeGeometries(gun.root);
      gun.parts.ammo?.dispose();
      gun.parts.ammoMaterial?.dispose();
      gun.parts.heat?.dispose();
    }
    disposeGeometries(this.right.root);
    disposeGeometries(this.left.root);
    disposeGeometries(this.casings.group);
    for (const item of Object.values(this.items)) if (item instanceof Group) disposeGeometries(item);
    this.items.portGlow.dispose();
    this.items.paddleGlow.dispose();
    this.flash.dispose();
    this.shield.dispose();
    this.glow.dispose();
    this.scope.dispose();
    this.scene.environment?.dispose();
    this.scene.environment = null;
  }

  aimPointNdc(): { x: number; y: number } {
    if (!this.gun) return { x: 0, y: 0 };
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const a = this.gun.anchors.aim;
    const p = new Vector3(a[0], a[1], a[2]).applyMatrix4(this.gun.root.matrixWorld).project(this.camera);
    return { x: p.x, y: p.y };
  }

  probe(): { weapon: WeaponId | null; reload: number; weaponShown: boolean; scoped: number; draws: number; finite: boolean } {
    let draws = 0;
    let finite = true;
    this.scene.updateMatrixWorld(true);
    this.scene.traverseVisible((o) => {
      if ('isMesh' in o) draws++;
      if (!o.matrixWorld.elements.every(Number.isFinite)) finite = false;
    });
    return {
      weapon: this.gun?.id ?? null, reload: this.w.reload > 0 ? this.reloadP : -1,
      weaponShown: !!this.gun && this.gun.root.visible, scoped: this.scope.group.visible ? 1 : 0, draws, finite,
    };
  }

  // ---------------------------------------------------------------- update

  update(sim: Sim, actor: Actor, events: readonly GameEvent[], dt: number, settings: Settings): void {
    // The caller skips update() while the arms are hidden (spectating, cinematics): after such a gap, start over.
    const gap = sim.tick - this.lastTick;
    if (sim !== this.sim || actor.id !== this.actorId || gap < 0 || gap > 30) this.restart(sim, actor);
    if (sim.tick !== this.lastTick) {
      this.lastTick = sim.tick;
      this.frac = 0;
    } else this.frac = Math.min(DT, this.frac + dt);
    const now = sim.time + this.frac;

    this.alive = actor.life !== 'out' && !actor.dive;
    this.rig.visible = this.alive;
    if (!this.alive) {
      this.remember(actor);
      return;
    }
    this.clock += dt;

    const reduced = settings.access.reducedMotion;
    this.reducedMotion = reduced;
    this.onEvents(events, actor, settings, now);
    this.track(actor, dt, now);
    this.motion(actor, dt, reduced);
    this.placeWeapon(actor, now);
    this.placeHands(actor, now, settings.access.reducedFlash);
    this.effects(actor, dt, settings);
    this.light(actor);
    this.remember(actor);
  }

  private remember(actor: Actor): void {
    this.prevYaw = actor.yaw;
    this.prevPitch = actor.pitch;
    this.prevVelY = actor.vel.y;
  }

  /** New match, round or spectated actor: adopt their state without transitions. */
  private restart(sim: Sim, actor: Actor): void {
    this.sim = sim;
    this.actorId = actor.id;
    this.lastTick = -1;
    this.frac = 0;
    Object.assign(this.w, zeroWeights());
    this.w.ads = actor.ads;
    this.w.holster = actor.holstered ? 1 : 0;
    this.w.down = actor.life === 'downed' ? 1 : 0;
    this.heldId = actor.weapons[actor.active]?.id ?? null;
    if (actor.readyAt > sim.time + 0.04) {
      // Still drawing: bring the weapon up from out of frame.
      this.heldId = null;
      if (this.gun) this.gun.root.visible = false;
      this.gun = null;
    }
    this.wasHolstered = actor.holstered;
    this.wasInspecting = false;
    this.inspectOn = false;
    this.inspectTime = INSPECT_TIME;
    this.reloadId = null;
    this.drawFrom = null;
    this.drawStart = this.drawEnd = -10;
    this.lower = 0;
    this.reloadKey = -1;
    this.shotAge = this.castAge = 10;
    this.pendingShell = false;
    this.heat = 0;
    this.throwU = -1;
    this.guardFlash = 0;
    for (const s of [this.zKick, this.pitchKick, this.yawKick, this.rollKick, this.land, this.jolt, this.flinch]) s.reset();
    this.bobAmount = this.swayYaw = this.swayPitch = this.lean = this.lift = 0;
    this.prevYaw = actor.yaw;
    this.prevPitch = actor.pitch;
    this.prevVelY = actor.vel.y;
    this.casings.reset();
    this.flash.reset();
    this.hemi.color.set(sim.map.sky.top).lerp(WHITE, 0.55);
  }

  private onEvents(events: readonly GameEvent[], actor: Actor, settings: Settings, now: number): void {
    for (const e of events) {
      switch (e.t) {
        case 'shot':
          if (e.actor === actor.id) this.onShot(e.weapon, settings);
          break;
        case 'swap':
          if (e.actor === actor.id) this.startDraw(actor, now);
          break;
        case 'sound':
          if (e.actor !== actor.id) break;
          if (e.kind === 'draw') this.startDraw(actor, now);
          else if (e.kind === 'land') this.land.kick(-0.05 * clampN((-this.prevVelY - 1) / 10, 0.18, 1) * (settings.access.reducedMotion ? 0.15 : 1));
          else if (e.kind === 'jump') this.land.kick(0.012 * (settings.access.reducedMotion ? 0.15 : 1));
          break;
        case 'hit':
          if (e.victim === actor.id) this.flinch.kick((Math.random() < 0.5 ? -1 : 1) * 0.05 * clampN(e.amount / 30, 0.25, 1));
          break;
        case 'guardHit':
          if (e.victim === actor.id) this.guardFlash = 1;
          break;
        case 'ability':
          if (e.actor !== actor.id) break;
          this.castAge = 0;
          this.castDuration = e.name === SPECIALISTS[actor.specialist].ultimate.name ? 0.9 : 0.62;
          this.castColor = SPECIALISTS[actor.specialist].accent;
          break;
        case 'abilityFail':
          if (e.actor === actor.id) this.flinch.kick(0.025);
          break;
        case 'dryFire':
          if (e.actor === actor.id) this.pitchKick.kick(-0.012);
          break;
        default:
          break;
      }
    }
  }

  private onShot(id: WeaponId, settings: Settings): void {
    const h = HANDLING[id];
    const ads = this.aim();
    const sign = Math.random() < 0.5 ? -1 : 1;
    this.zKick.kick(h.kick.z * (1 - 0.35 * ads));
    this.pitchKick.kick(h.kick.pitch * (1 - 0.65 * ads));
    this.yawKick.kick(h.kick.yaw * sign * (0.4 + Math.random() * 0.6) * (1 - 0.5 * ads));
    this.rollKick.kick(h.kick.roll * -sign * (0.5 + Math.random() * 0.5) * (1 - 0.6 * ads));
    this.shotAge = 0;
    this.inspectOn = false;
    this.flash.trigger(h.flash * (1 - 0.35 * ads), settings.access.reducedFlash);
    this.heat = Math.min(1, this.heat + 0.055);
    if (!settings.access.extraEffects) return;
    if (h.casing === 'shell') this.pendingShell = true;
    else this.eject(id, h.casing);
  }

  private eject(id: WeaponId, kind: CasingKind): void {
    const gun = this.guns.get(id)!;
    const e = gun.anchors.eject;
    tPos.set(e[0], e[1], e[2]).applyQuaternion(this.mountQuat).add(this.mountPos);
    tPos2.set(0.9 + Math.random() * 0.5, 0.55 + Math.random() * 0.45, 0.1 + Math.random() * 0.25).applyQuaternion(this.mountQuat);
    this.casings.spawn(kind, tPos, tPos2);
  }

  private startDraw(actor: Actor, now: number): void {
    const id = actor.weapons[actor.active]?.id ?? null;
    if (!id) return;
    // Carry on from whatever is on screen now, so quick swaps and holster taps never jump.
    const visible = this.gun?.id ?? null;
    this.drawFrom = visible && visible !== id ? visible : null;
    this.drawLow = visible ? Math.max(this.w.holster, this.lower) : 1;
    this.drawStart = now;
    this.drawEnd = actor.readyAt > now + 0.04 ? actor.readyAt : now + WEAPONS[id].drawTime;
    this.heldId = id;
    this.inspectOn = false;
  }

  /** How far the sights are up to the eye, as shown (1 puts the aiming point on screen centre). */
  private aim(): number {
    return smooth(this.w.ads) * (1 - this.w.unaim);
  }

  /** Follow the actor's state with per-action weights and timers. */
  private track(actor: Actor, dt: number, now: number): void {
    const w = this.w;
    const m = actor.move;
    const speed = Math.hypot(actor.vel.x, actor.vel.z);
    const alive = actor.life === 'alive';
    const weapon = actor.weapons[actor.active] ?? null;
    if (!weapon) {
      this.heldId = null;
      this.drawEnd = -10;
    } else if (weapon.id !== this.heldId) this.startDraw(actor, now);
    if (this.wasHolstered && !actor.holstered && now - this.drawStart > 0.1) this.startDraw(actor, now);
    this.wasHolstered = actor.holstered;

    w.ads = approach(w.ads, actor.ads, dt * 14);
    w.unaim = damp(w.unaim, actor.reload ? 1 : 0, 13, dt);
    w.sprint = damp(w.sprint, alive && m.sprinting && speed > 3 ? 1 : 0, m.sprinting ? 9 : 15, dt);
    w.slide = damp(w.slide, m.sliding ? 1 : 0, 11, dt);
    w.cable = damp(w.cable, m.cable ? 1 : 0, 12, dt);
    w.holster = damp(w.holster, actor.holstered ? 1 : 0, actor.holstered ? 11 : 17, dt);
    w.down = damp(w.down, actor.life === 'downed' ? 1 : 0, 9, dt);
    w.guard = damp(w.guard, actor.down?.guardUp ? 1 : 0, 16, dt);

    const heal = actor.heal;
    if (heal) {
      this.healKind = heal.kind;
      this.healP = clamp01((now - heal.start) / Math.max(0.01, heal.end - heal.start));
    }
    w.heal = damp(w.heal, heal ? 1 : 0, heal ? 13 : 11, dt);

    const it = actor.interaction;
    const channel = it && (it.kind === 'revive' || it.kind === 'station') ? it : null;
    if (channel) {
      this.channelKind = channel.kind === 'station' ? 'station' : 'revive';
      this.channelP = clamp01((channel.progress + this.frac) / Math.max(0.01, channel.duration));
      this.channelClock += dt;
    } else if (w.channel < 0.05) this.channelClock = 0;
    w.channel = damp(w.channel, channel ? 1 : 0, 12, dt);

    if (m.mantle) {
      this.mantleKind = m.mantle.kind;
      this.mantleU = clamp01((m.mantle.t + this.frac) / m.mantle.duration);
    }
    w.mantle = damp(w.mantle, m.mantle ? 1 : 0, m.mantle ? 22 : 12, dt);

    const throwing = actor.throwState;
    if (throwing) {
      this.throwKind = throwing.kind;
      this.throwU = clamp01((now - throwing.start) / (throwing.kind === 'frag' ? FRAG.throwTime : CLOUD.throwTime));
    } else if (actor.ability.preview === 'throwable') {
      this.throwKind = actor.throwable;
      this.throwU = -1;
    } else if (w.thrown < 0.05) this.throwU = -1;
    w.thrown = damp(w.thrown, alive && (throwing || actor.ability.preview === 'throwable') ? 1 : 0, 15, dt);
    w.aimed = damp(w.aimed, actor.ability.preview === 'tactical' || actor.ability.preview === 'ultimate' ? 1 : 0, 13, dt);

    this.trackReload(actor, dt, now);

    const inspecting = (actor.heldButtons & Btn.Inspect) !== 0;
    const blocked = !alive || actor.holstered || !!actor.reload || actor.ads > 0.05 || m.sprinting || !!heal || !!channel || !!actor.melee || w.thrown > 0.1 || !!m.mantle;
    if (inspecting && !this.wasInspecting && !blocked && !this.inspectOn) {
      this.inspectTime = 0;
      this.inspectOn = true;
    }
    this.wasInspecting = inspecting;
    if (blocked) this.inspectOn = false;
    else if (this.inspectOn) {
      this.inspectTime += dt;
      this.inspectOn = this.inspectTime < INSPECT_TIME;
    }
    w.inspect = damp(w.inspect, this.inspectOn ? 1 : 0, 14, dt);

    this.shotAge += dt;
    this.castAge += dt;
    this.guardFlash = Math.max(0, this.guardFlash - dt * 4);
    if (actor.down) this.guardPool = actor.down.guard / SQUAD.guardPool;
    this.heat = Math.max(0, this.heat - dt * (actor.reload ? 0.8 : 0.22));
  }

  private trackReload(actor: Actor, dt: number, now: number): void {
    const r = actor.reload;
    const weapon = actor.weapons[actor.active] ?? null;
    if (r && weapon && r.slot === actor.active) {
      if (r.start !== this.reloadKey) {
        this.reloadKey = r.start;
        this.reloadId = weapon.id;
        this.shells = Math.max(1, Math.min(magazineSize(weapon) - weapon.ammo, actor.ammo[WEAPONS[weapon.id].ammo]));
        this.jolts = 0;
      }
      this.reloadEmpty = r.empty;
      this.reloadP = clamp01((now - r.start) / Math.max(0.01, r.end - r.start));
      this.w.reload = approach(this.w.reload, 1, dt * 30);
    } else this.w.reload = approach(this.w.reload, 0, dt * 6);
  }

  /** Bob, sway, lean and breathing: all applied to the arms, never to the camera. */
  private motion(actor: Actor, dt: number, reduced: boolean): void {
    const m = actor.move;
    const speed = Math.hypot(actor.vel.x, actor.vel.z);
    const moving = m.grounded && !m.sliding && !m.cable && speed > 0.6;
    this.bobAmount = damp(this.bobAmount, moving ? clampN(speed / 6, 0, 1.4) : 0, 9, dt);
    const stride = actor.life === 'downed' ? 0.7 : m.sprinting ? 2.5 : 1.9;
    if (moving) this.bobPhase = (this.bobPhase + ((dt * speed) / stride) * Math.PI) % (Math.PI * 4);
    if (dt > 0) {
      let dy = actor.yaw - this.prevYaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const k = reduced ? 0.12 : 1;
      this.swayYaw = damp(this.swayYaw, clampN((-dy / dt) * 0.016, -0.085, 0.085) * k, 13, dt);
      this.swayPitch = damp(this.swayPitch, clampN((-(actor.pitch - this.prevPitch) / dt) * 0.014, -0.065, 0.065) * k, 13, dt);
    }
    const lateral = actor.vel.x * Math.cos(actor.yaw) - actor.vel.z * Math.sin(actor.yaw);
    this.lean = damp(this.lean, clampN(lateral / 7.5, -1, 1) * -0.04 * (reduced ? 0.1 : 1), 8, dt);
    this.lift = damp(this.lift, !m.grounded && !m.cable && !m.mantle ? clampN(-actor.vel.y * 0.0022, -0.018, 0.022) * (reduced ? 0.1 : 1) : 0, 9, dt);
    this.zKick.step(dt);
    this.pitchKick.step(dt);
    this.yawKick.step(dt);
    this.rollKick.step(dt);
    this.land.step(dt);
    this.jolt.step(dt);
    this.flinch.step(dt);
  }

  private placeWeapon(actor: Actor, now: number): void {
    const w = this.w;
    // Which model is visible, and how far it has been lowered by a swap or draw.
    let shownId = this.heldId ?? actor.weapons[actor.active]?.id ?? null;
    let lower = 0;
    if (now < this.drawEnd) {
      const q = clamp01((now - this.drawStart) / Math.max(0.01, this.drawEnd - this.drawStart));
      // Share of the draw spent putting the old weapon away (never fewer than a few frames).
      const away = this.drawFrom ? clampN(0.09 / (this.drawEnd - this.drawStart), 0.2, 0.4) : 0;
      if (q < away) {
        shownId = this.drawFrom;
        lower = this.drawLow + (1 - this.drawLow) * smooth(q / away);
      } else {
        const u = clamp01((q - away) / (1 - away)) - 1;
        // Comes up with a small overshoot and settles.
        lower = 1 - (1 + 2.1 * u * u * u + 1.1 * u * u);
        if (!this.drawFrom) lower *= this.drawLow;
      }
    }
    this.lower = lower;
    const gun = shownId ? this.guns.get(shownId)! : null;
    if (gun !== this.gun) {
      if (this.gun) this.gun.root.visible = false;
      this.gun = gun;
    }
    if (!gun) {
      // Bare hands: keep the camera at its resting field of view.
      if (this.camera.fov !== HIP_FOV) {
        this.camera.fov = HIP_FOV;
        this.camera.updateProjectionMatrix();
      }
      return;
    }
    gun.root.visible = true;
    const id = gun.id;
    const h = HANDLING[id];
    const a = gun.anchors;
    const ads = this.aim();
    const reloadW = w.reload;

    this.animateParts(gun, actor);

    const t = copyPose(this.target, h.hip);
    mixPose(t, h.sprint, w.sprint * (1 - reloadW * 0.75) * (1 - ads));
    if (ads > 0) {
      tPose.x = -a.aim[0];
      tPose.y = -a.aim[1];
      tPose.z = -a.aimDistance - a.aim[2];
      tPose.rx = tPose.ry = tPose.rz = 0;
      mixPose(t, tPose, ads);
    }
    const free = 1 - ads;
    addPose(t, SLIDE, w.slide * free);
    addPose(t, this.frame.gun, reloadW);
    if (w.inspect > 0) addPose(t, poseTrack(tPose, this.inspectTime, INSPECT), w.inspect * free);
    addPose(t, ON_CABLE, w.cable * free);
    addPose(t, THROWING, w.thrown * free);
    if (this.castAge < this.castDuration) addPose(t, CASTING, pulse(this.castAge, 0, 0.12, this.castDuration - 0.2, this.castDuration) * free);
    addPose(t, CASTING, w.aimed * free);
    if (actor.melee) addPose(t, poseTrack(tPose, now - actor.melee.startedAt, MELEE_GUN), 1);
    const stow = Math.max(w.heal, w.channel, w.down, this.mantleKind === 'mantle' ? w.mantle : w.mantle * 0.55);
    mixPose(t, STOWED, stow * free);
    mixPose(t, HOLSTERED, w.holster > 0.001 ? Math.max(w.holster, lower) : lower);
    if (stow > 0.985 || w.holster > 0.985) gun.root.visible = false;

    // Bob, sway, recoil and landing.
    const e = zeroPose(this.extra);
    const bob = this.bobAmount;
    const sprint = 1 + w.sprint * 0.9;
    const bobK = bob * sprint;
    const s = Math.sin(this.bobPhase);
    const c = Math.cos(this.bobPhase);
    const motion = this.reducedMotion ? 0.08 : 1;
    const aimDamp = 1 - 0.85 * ads;
    const breathe = this.reducedMotion ? 0.1 : 1;
    e.x = (s * 0.0075 * bobK * motion + this.swayYaw * -0.16) * free;
    e.y = ((0.5 - Math.abs(c)) * 0.0095 * bobK * motion + this.swayPitch * 0.14 + this.land.x + this.lift + Math.sin(this.clock * 1.75) * 0.0016 * breathe - this.jolt.x * 0.35) * free;
    e.z = this.zKick.x + this.jolt.x * 0.4 + Math.abs(s) * 0.004 * bobK * motion * free;
    e.rx = this.pitchKick.x + (this.swayPitch + Math.sin(this.bobPhase * 2) * 0.008 * bobK * motion + Math.sin(this.clock * 1.3) * 0.0035 * breathe + this.land.x * 1.4) * aimDamp + this.jolt.x * 1.6 * free;
    e.ry = this.yawKick.x + (this.swayYaw + s * 0.008 * bobK * motion) * aimDamp;
    // While aiming, the slide lean becomes a roll about the sight axis.
    e.rz = this.rollKick.x + this.flinch.x + (this.lean + s * 0.016 * bobK * motion) * aimDamp + SLIDE.rz * 0.3 * w.slide * ads;

    // Rotate the additive layer about the grip at the hip and about the aim point when aiming.
    this.baseQuat.setFromEuler(tEuler.set(t.rx, t.ry, t.rz, 'YXZ'));
    tQuat.setFromEuler(tEuler.set(e.rx, e.ry, e.rz, 'YXZ'));
    this.mountQuat.copy(this.baseQuat).multiply(tQuat);
    tPos.set(a.aim[0] * ads, a.aim[1] * ads, a.aim[2] * ads);
    this.mountPos.set(t.x, t.y, t.z).add(tPos2.copy(tPos).applyQuaternion(this.baseQuat));
    this.mountPos.sub(tPos2.copy(tPos).applyQuaternion(this.mountQuat));
    this.mountPos.x += e.x;
    this.mountPos.y += e.y;
    this.mountPos.z += e.z;
    this.mount.position.copy(this.mountPos);
    this.mount.quaternion.copy(this.mountQuat);

    const fov = lerpN(HIP_FOV, h.adsFov, ads);
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Magazine, bolt, pump, slide, rounds strip and heat glow. */
  private animateParts(gun: Gun, actor: Actor): void {
    const id = gun.id;
    const p = gun.parts;
    const weapon = actor.weapons[0]?.id === id ? actor.weapons[0] : actor.weapons[1]?.id === id ? actor.weapons[1] : null;
    const f = this.frame;
    const reloading = this.w.reload > 0 && id === this.reloadId;
    if (reloading) sampleReload(f, id, this.reloadP, this.reloadEmpty, this.shells);
    else sampleReload(f, id, 0, false, 0);
    const k = reloading ? this.w.reload : 0;
    const dry = !!weapon && weapon.ammo === 0 && !reloading;
    if (dry) lockBack(f, id);
    if (reloading && f.jolts > this.jolts) this.jolt.kick(id === 'kiln' || id === 'bellows' ? 0.016 : 0.012);
    if (reloading) this.jolts = f.jolts;

    if (p.mag) {
      p.mag.position.copy(f.mag).multiplyScalar(k);
      p.mag.visible = f.magVisible || k < 0.5;
    }
    if (p.magSpare) {
      p.magSpare.position.copy(f.spare);
      p.magSpare.visible = f.spareVisible && k > 0.5;
    }
    // Action travel from firing.
    const age = id === this.heldId ? this.shotAge : 10;
    let bolt = f.bolt * (reloading ? k : 1);
    let slide = f.slide * (reloading ? k : 1);
    let pump = f.pump * k;
    let boltTravel = 0.032;
    if (id === 'latch' || id === 'kiln') bolt = Math.max(bolt, pulse(age, 0, 0.018, 0.026, 0.07));
    else if (id === 'sounder') {
      bolt = Math.max(bolt, pulse(age, 0.015, 0.05, 0.075, 0.15));
      boltTravel = 0.06;
    } else if (id === 'dart') slide = Math.max(slide, pulse(age, 0, 0.02, 0.035, 0.095));
    else if (id === 'bellows') pump = Math.max(pump, pulse(age, 0.17, 0.29, 0.31, 0.45));
    else bolt = Math.max(bolt, pulse(age, 0, 0.012, 0.018, 0.045));
    if (id === 'bristle') boltTravel = 0.04;
    if (id === 'kiln') boltTravel = 0.05;
    if (p.bolt) {
      p.bolt.position.z = bolt * boltTravel;
      p.bolt.position.y = f.boltLift * k;
    }
    if (p.slide) p.slide.position.z = slide * 0.038;
    if (p.pump) p.pump.position.z = pump * 0.07;
    this.pumpTravel = pump * 0.07;

    if (p.ammo && p.ammoMaterial && weapon) {
      const frac = weapon.ammo / magazineSize(weapon);
      p.ammo.count = Math.ceil(frac * AMMO_SEGMENTS - 1e-6);
      p.ammoMaterial.color.set(frac <= 0.25 ? COL.amber : COL.teal);
    }
    if (p.heat) {
      const h = id === this.heldId ? this.heat : 0;
      p.heat.color.setRGB(0.028 + h * h * 1.6, 0.012 + h * h * 0.36, 0.01 + h * h * 0.05);
    }
  }

  /** Point and frame of an anchor on the weapon, in view space. */
  private onWeapon(a: HandAnchor, outPos: Vector3, outQuat: Quaternion, dz = 0): void {
    outPos.set(a.p[0], a.p[1], a.p[2] + dz).applyQuaternion(this.mountQuat).add(this.mountPos);
    outQuat.setFromEuler(tEuler.set(a.r[0], a.r[1], a.r[2], 'XYZ')).premultiply(this.mountQuat);
  }

  private weaponPoint(out: Vector3, p: Vector3): Vector3 {
    return out.copy(p).applyQuaternion(this.mountQuat).add(this.mountPos);
  }

  private weaponQuat(out: Quaternion, r: V3): Quaternion {
    return out.setFromEuler(tEuler.set(r[0], r[1], r[2], 'XYZ')).premultiply(this.mountQuat);
  }

  private placeHands(actor: Actor, now: number, reducedFlash: boolean): void {
    const reduced = this.reducedMotion;
    const gun = this.gun;
    const right = this.rightHand;
    const left = this.leftHand;
    const items = this.items;
    items.cell.visible = items.pack.visible = items.roll.visible = items.frag.visible = items.cloud.visible = false;
    items.paddleL.visible = items.paddleR.visible = items.trolley.visible = items.shell.visible = false;
    items.port.visible = items.wrap.visible = false;
    this.right.setVisible(true);
    this.left.setVisible(true);
    this.right.setSpecialist(actor.specialist);
    this.left.setSpecialist(actor.specialist);
    const w = this.w;
    const id = gun?.id ?? null;
    right.shoulder.copy(RIGHT_SHOULDER);
    left.shoulder.copy(LEFT_SHOULDER);

    // Normal hold.
    if (gun) {
      const a = gun.anchors;
      this.onWeapon(a.grip, right.pos, right.quat);
      right.pose = a.grip.pose;
      this.onWeapon(a.support, left.pos, left.quat, id === 'bellows' ? this.pumpTravel : 0);
      left.pose = a.support.pose;
    }

    // Reload hands.
    const f = this.frame;
    if (gun && w.reload > 0 && id === this.reloadId) {
      if (f.left.w > 0) blend(left, this.weaponPoint(tPos, f.left.p), this.weaponQuat(tQuat, f.left.r), f.left.pose, f.left.w * w.reload);
      if (f.right.w > 0) blend(right, this.weaponPoint(tPos, f.right.p), this.weaponQuat(tQuat, f.right.r), f.right.pose, f.right.w * w.reload);
      if (f.shell && w.reload > 0.5) {
        // Held ahead of the fingertips so the shell reads as it goes in.
        items.shell.visible = true;
        items.shell.position.copy(left.pos).add(tPos.set(0.012, 0.018, -0.026).applyQuaternion(this.mountQuat));
        items.shell.quaternion.copy(this.mountQuat);
        items.shell.scale.setScalar(1.2);
      }
    }
    // Inspect: the support hand lets go to check the magazine.
    if (gun && w.inspect > 0) {
      const tap = pulse(this.inspectTime, 0.75, 1.05, 1.3, 1.6) * w.inspect;
      this.onWeapon(gun.anchors.magHold, tPos, tQuat);
      blend(left, tPos, tQuat, gun.anchors.magHold.pose, tap);
    }
    // Holstered or empty-handed: hands drop, and pump while sprinting.
    const holster = gun ? w.holster : 1;
    if (holster > 0) {
      const run = w.sprint * (reduced ? 0.25 : 1);
      for (const { hand, side } of this.both) {
        const swing = Math.sin(this.bobPhase) * side;
        tPos.set(side * (0.2 - 0.02 * swing * run), -0.36 + 0.175 * w.sprint + 0.055 * swing * run, -0.36 - 0.11 * swing * run);
        viewQuat(tQuat, 0.55 + 0.4 * swing * run, side * 0.3, -side * 1.2);
        blend(hand, tPos, tQuat, 'fist', holster);
      }
    }
    this.leftRaise = Math.max(w.heal, w.guard * w.down);
    this.melee(actor, now);
    this.cast(reducedFlash);
    this.throwHands();
    this.cableHands(actor);
    this.healHands(actor, reducedFlash);
    this.channelHands(reduced, reducedFlash);
    this.mantleHands(actor);
    this.downedHands(actor);

    // Scoped in: the sight picture replaces the arms.
    const scoped = id === 'sounder' ? ramp(this.aim(), 0.82, 0.985) : 0;
    this.scope.setOpacity(scoped);
    this.scope.group.scale.setScalar(1 + this.zKick.x * 1.6);
    if (gun && scoped > 0.6) {
      gun.root.visible = false;
      this.right.setVisible(false);
      this.left.setVisible(false);
      this.flash.group.visible = false;
    }

    this.right.solve(right.shoulder, right.pos, right.quat, right.pose);
    this.left.solve(left.shoulder, left.pos, left.quat, left.pose, this.leftRaise);
    this.attachItems();
  }

  private melee(actor: Actor, now: number): void {
    if (!actor.melee) return;
    const t = now - actor.melee.startedAt;
    const k = pulse(t, 0, 0.06, MELEE.cooldown * 0.55, MELEE.cooldown * 0.8);
    track(tPos, t, MELEE_HAND);
    viewQuat(tQuat, 0.18, -0.2, 0.55 - 0.75 * ramp(t, 0.07, MELEE.windup + 0.03));
    blend(this.leftHand, tPos, tQuat, 'fist', k);
    this.leftHand.shoulder.lerp(tPos2.set(-0.22, -0.24, -0.12), k * ramp(t, 0.07, MELEE.windup));
  }

  private cast(reducedFlash: boolean): void {
    const c = this.castAge;
    const dur = this.castDuration;
    let charge = 0;
    let burst = 0;
    const left = this.leftHand;
    if (this.w.aimed > 0) {
      tPos.set(-0.12, -0.11, -0.42);
      viewQuat(tQuat, 0.75, -0.2, 0.35);
      blend(left, tPos, tQuat, 'open', this.w.aimed);
      charge = 0.45 * this.w.aimed;
    }
    if (c < dur) {
      const big = dur > 0.75;
      const k = pulse(c, 0, 0.11, dur - 0.2, dur);
      const flick = ramp(c, 0.18, 0.28);
      tPos.set(lerpN(-0.14, big ? -0.098 : -0.115, flick), lerpN(-0.12, big ? -0.062 : -0.078, flick), lerpN(-0.36, -0.47, flick));
      viewQuat(tQuat, lerpN(0.6, 1.35, flick), -0.12, 0.28);
      blend(left, tPos, tQuat, 'open', k);
      charge = Math.max(charge, pulse(c, 0.02, 0.2, 0.3, dur - 0.1) * (big ? 1 : 0.75));
      burst = clamp01((c - 0.24) / 0.3);
    }
    if (reducedFlash) {
      charge *= 0.45;
      burst = 0;
    }
    this.glow.group.position.copy(left.pos);
    this.glow.group.position.z -= 0.035;
    this.glow.group.position.y += 0.015;
    this.glow.update(this.castColor, charge, burst);
  }

  private throwHands(): void {
    const k = this.w.thrown;
    if (k <= 0) return;
    const u = this.throwU;
    let shape: HandPoseId = 'wrap';
    if (u < 0) {
      tPos.set(-0.125, -0.125, -0.37);
      viewQuat(tQuat, 0.15, -0.35, 0.3);
    } else {
      track(tPos, u, THROW_HAND);
      viewQuat(tQuat, -0.4 + 1.3 * ramp(u, 0.3, 0.6) - 1.0 * ramp(u, 0.6, 1), -0.3, 0.3);
      if (u > 0.56) shape = 'open';
      this.leftHand.shoulder.lerp(tPos2.set(-0.24, -0.22, -0.1), k);
    }
    blend(this.leftHand, tPos, tQuat, shape, k);
    if (u < 0.55 && k > 0.4) {
      const item = this.throwKind === 'frag' ? this.items.frag : this.items.cloud;
      item.visible = true;
      item.position.copy(this.leftHand.pos);
      item.quaternion.copy(this.leftHand.quat);
    }
  }

  private cableHands(actor: Actor): void {
    const k = this.w.cable;
    if (k <= 0) return;
    // The cable is above the head in the world, so it drifts down the view when looking up.
    const tilt = clampN(-actor.pitch * 0.55, -0.45, 0.45);
    tPos.set(-0.075, 0.105, -0.4).applyAxisAngle(AXIS_X, tilt);
    tQuat.setFromAxisAngle(AXIS_X, tilt).multiply(HANG);
    this.leftHand.shoulder.lerp(tPos2.set(-0.27, -0.16, -0.06), k);
    blend(this.leftHand, tPos, tQuat, 'wrap', k);
    if (k > 0.3) {
      this.items.trolley.visible = true;
      this.items.trolley.position.copy(this.leftHand.pos);
      this.items.trolley.quaternion.setFromAxisAngle(AXIS_X, tilt);
    }
  }

  private healHands(actor: Actor, reducedFlash: boolean): void {
    const k = this.w.heal;
    if (k <= 0.001) return;
    const p = this.healP;
    const left = this.leftHand;
    const right = this.rightHand;
    // Present the left bracer across the view.
    tPos.set(0.052, -0.14, -0.4);
    viewQuat(tQuat, 0.1, -1.24, -0.22);
    left.shoulder.lerp(tPos2.set(-0.36, -0.28, -0.2), k);
    blend(left, tPos, tQuat, 'fist', k);
    // Solve once so the socket position is known for the other hand.
    this.left.solve(left.shoulder, left.pos, left.quat, left.pose, this.leftRaise);
    const fore = this.left.fore;
    const dressing = this.healKind === 'dressing';
    if (dressing) {
      const turns = p * (actor.heal ? actor.heal.end - actor.heal.start : 4) * 1.15;
      const ang = turns * Math.PI * 2;
      tPos.set(Math.sin(ang) * 0.072, Math.cos(ang) * 0.07, -0.22 + p * 0.13).applyQuaternion(fore.quaternion).add(fore.position);
      viewQuat(tQuat, 0.2 + Math.cos(ang) * 0.3, 0.55, -0.35 - Math.sin(ang) * 0.3);
      blend(right, tPos.add(tPos2.set(0.0, 0.0, 0.01)), tQuat, 'wrap', k);
      this.items.wrap.visible = true;
      const len = Math.max(0.006, 0.15 * p);
      this.items.wrap.position.z = -0.235 + len;
      this.items.wrap.scale.set(1, 1, len);
    } else {
      // Bring the cell or pack down onto the socket, seat it, hold while it charges.
      const pack = this.healKind === 'pack';
      const seat = pack ? ramp(p, 0.04, 0.14) : ramp(p, 0.1, 0.34);
      const push = pack ? pulse(p, 0.14, 0.17, 0.19, 0.24) : pulse(p, 0.36, 0.41, 0.44, 0.5);
      const leave = ramp(p, 0.9, 1);
      tPos.set(0, 0.066, -0.15).applyQuaternion(fore.quaternion).add(fore.position);
      const lift = 0.038 * (1 - seat) + 0.02 * leave - 0.012 * push + (pack ? 0.04 : 0.038);
      tPos.y += lift;
      tPos.x += 0.085 * (1 - seat) + 0.05 * leave;
      viewQuat(tQuat, -0.15, 0.6, -0.45 + (pack ? 0 : 0.9 * ramp(p, 0.42, 0.52)));
      blend(right, tPos, tQuat, pack ? 'wrap' : 'pinch', k);
      this.items.port.visible = true;
    }
    right.shoulder.lerp(tPos2.set(0.3, -0.32, -0.04), k);
    const pulseRate = 0.55 + 0.45 * Math.sin(this.clock * (5 + p * 12));
    const glow = (0.25 + p * 0.75) * pulseRate * (reducedFlash ? 0.5 : 1);
    this.items.portGlow.color.setRGB(0.05 + glow * 0.25, 0.18 + glow * 0.8, 0.16 + glow * 0.7);
  }

  private channelHands(reduced: boolean, reducedFlash: boolean): void {
    const k = this.w.channel;
    if (k <= 0.001) return;
    const t = this.channelClock;
    const done = ramp(this.channelP, 0.93, 1);
    if (this.channelKind === 'revive') {
      // Rescue paddles: charge, press, release.
      const beat = (t * 1.15) % 1;
      const press = pulse(beat, 0.55, 0.66, 0.74, 0.92) * (reduced ? 0.35 : 1);
      for (const { hand, side } of this.both) {
        tPos.set(side * (0.1 + 0.025 * done), -0.13 - 0.04 * press + 0.04 * done, -0.42 - 0.035 * press);
        viewQuat(tQuat, -1.22 - 0.1 * press, side * 0.12, 0);
        hand.shoulder.lerp(tPos2.set(side * 0.27, -0.27, -0.04), k);
        blend(hand, tPos, tQuat, 'wrap', k);
      }
      const charge = ramp(beat, 0.05, 0.55) * (1 - ramp(beat, 0.74, 0.9));
      const zap = pulse(beat, 0.65, 0.67, 0.7, 0.8) * (reducedFlash ? 0.15 : 1);
      this.items.paddleGlow.color.setRGB(0.04 + charge * 0.2 + zap * 0.9, 0.2 + charge * 0.6 + zap, 0.18 + charge * 0.55 + zap);
    } else {
      // Working a console: alternate taps.
      for (const { hand, side } of this.both) {
        const tap = Math.max(0, Math.sin(t * 9 + (side > 0 ? 0 : Math.PI))) * (reduced ? 0.3 : 1);
        tPos.set(side * 0.11, -0.13 - 0.02 * tap, -0.42 - 0.012 * tap);
        viewQuat(tQuat, -0.2 - 0.15 * tap, side * 0.18, 0);
        hand.shoulder.lerp(tPos2.set(side * 0.27, -0.27, -0.04), k);
        blend(hand, tPos, tQuat, 'open', k);
      }
    }
  }

  private mantleHands(actor: Actor): void {
    const k = this.w.mantle;
    if (k <= 0.001) return;
    const u = this.mantleU;
    const tilt = clampN(-actor.pitch * 0.5, -0.35, 0.45);
    const vault = this.mantleKind === 'vault';
    for (const { hand, side } of this.both) {
      if (vault && side > 0) continue;
      const lag = side > 0 ? 0.05 : 0;
      track(tPos, u - lag, vault ? VAULT_HAND : MANTLE_HAND);
      tPos.x *= side;
      tPos.applyAxisAngle(AXIS_X, tilt);
      viewQuat(tQuat, 0.55 - 0.8 * ramp(u, 0.2, 0.6) + tilt, side * 0.22, -side * 0.15);
      hand.shoulder.lerp(tPos2.set(side * 0.26, -0.32, 0), k);
      blend(hand, tPos, tQuat, 'open', k);
    }
  }

  private downedHands(actor: Actor): void {
    const k = this.w.down;
    if (k <= 0.001) return;
    const tilt = clampN(-actor.pitch * 0.65, -0.5, 0.5);
    const moving = clampN(Math.hypot(actor.vel.x, actor.vel.z) / 1.1, 0, 1);
    const guard = this.w.guard;
    for (const { hand, side } of this.both) {
      // Palms on the salt, reaching alternately while crawling.
      const ph = this.bobPhase + (side > 0 ? Math.PI : 0);
      const reach = Math.sin(ph) * moving;
      tPos.set(side * 0.165, -0.185 + Math.max(0, Math.cos(ph)) * 0.04 * moving, -0.4 - reach * 0.055).applyAxisAngle(AXIS_X, tilt);
      viewQuat(tQuat, -0.08 + tilt, side * 0.24, -side * 0.12);
      hand.shoulder.lerp(tPos2.set(side * 0.29, -0.28, -0.03), k);
      blend(hand, tPos, tQuat, 'open', k);
    }
    if (guard > 0) {
      // Raised guard: the left bracer comes across the body.
      tPos.set(0.075, -0.09, -0.41);
      viewQuat(tQuat, 0.12, -1.32, -0.12);
      this.leftHand.shoulder.lerp(tPos2.set(-0.36, -0.24, -0.18), guard * k);
      blend(this.leftHand, tPos, tQuat, 'fist', guard * k);
    }
  }

  /** Items that sit in a hand follow the solved hand. */
  private attachItems(): void {
    const items = this.items;
    const right = this.rightHand;
    const w = this.w;
    if (w.heal > 0.35) {
      if (this.healKind === 'dressing') {
        items.roll.visible = true;
        items.roll.position.copy(right.pos);
        items.roll.quaternion.copy(right.quat);
      } else {
        const item = this.healKind === 'pack' ? items.pack : items.cell;
        item.visible = true;
        item.position.copy(right.pos);
        item.quaternion.copy(right.quat);
      }
    }
    if (w.channel > 0.4 && this.channelKind === 'revive') {
      for (const { hand, side } of this.both) {
        const item = side > 0 ? items.paddleR : items.paddleL;
        item.visible = true;
        item.position.copy(hand.pos);
        item.quaternion.copy(hand.quat).multiply(tQuat2.setFromAxisAngle(AXIS_X, Math.PI / 2));
      }
    }
  }

  private effects(actor: Actor, dt: number, settings: Settings): void {
    const gun = this.gun;
    if (gun) {
      const m = gun.anchors.muzzle;
      this.flash.group.position.set(m[0], m[1], m[2] - 0.012);
      this.flash.light.position.set(m[0], m[1] + 0.02, m[2] + 0.02).applyQuaternion(this.mountQuat).add(this.mountPos);
    }
    this.flash.update(dt);
    if (this.pendingShell && this.shotAge >= 0.27) {
      this.pendingShell = false;
      if (this.heldId === 'bellows') this.eject('bellows', 'shell');
    }
    this.down.set(0, -1, 0).applyQuaternion(this.worldToView);
    this.casings.update(dt, this.down);
    this.casings.group.visible = settings.access.extraEffects;
    this.shield.update(this.w.guard * this.w.down, actor.down ? this.guardPool : 0, this.guardFlash * (settings.access.reducedFlash ? 0.35 : 1));
    this.shield.group.rotation.x = clampN(-actor.pitch * 0.6, -0.5, 0.5);
  }

  /** Keep the sun and sky fixed in the world while the camera turns. */
  private light(actor: Actor): void {
    this.worldToView.setFromEuler(tEuler.set(actor.pitch, actor.yaw, 0, 'YXZ')).invert();
    this.sun.position.copy(SUN).applyQuaternion(this.worldToView);
    // Never let the arms fall into full shadow when facing away from the sun.
    this.sun.position.y = Math.max(this.sun.position.y, 0.25);
    this.sun.position.z = Math.max(this.sun.position.z, -0.35);
    this.hemi.position.copy(UP).applyQuaternion(this.worldToView);
    this.scene.environmentRotation.setFromQuaternion(this.worldToView);
  }
}

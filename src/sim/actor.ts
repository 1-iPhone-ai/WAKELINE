/** Actor construction and small derived properties. */
import { MOVE, VITALS } from '../config/tuning';
import type { SpecialistId } from '../config/specialists';
import { SPECIALISTS } from '../config/specialists';
import type { WeaponId } from '../config/weapons';
import { WEAPONS } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { clone, vec } from '../core/math';
import type { Actor, MoveState, Stats, WeaponState } from './types';

export function newWeapon(id: WeaponId): WeaponState {
  return { id, ammo: WEAPONS[id].magazine, nextShotAt: 0, bloom: 0, att: {} };
}

export function magazineSize(w: WeaponState): number {
  const base = WEAPONS[w.id].magazine;
  return w.att.mag === 'extended' ? Math.ceil(base * 1.35) : base;
}

export const emptyStats = (): Stats => ({
  damage: 0, damageTaken: 0, downs: 0, elims: 0, assists: 0, revives: 0, returns: 0,
  shots: 0, hits: 0, headshots: 0, wakeFollows: 0,
});

export function newMoveState(pos: Vec3): MoveState {
  return {
    grounded: true, groundNormal: vec(0, 1, 0), crouched: false, sliding: false, slideTime: 0, slideDist: 0,
    slideReady: true, regainTime: 0, trail: [], sprinting: false, sprintBlockedUntil: 0, airTime: 0, coyote: 0,
    jumpBuffer: 0, launchY: pos.y, reboundUsed: false, climbUsed: false, climbTime: 0, mantle: null,
    mantleBlockedUntil: 0, cable: null, cableBlockedUntil: 0, forced: null, recoverUntil: 0, boost: null,
    regroundTimer: 0, needsReground: false, boostJumpFrom: null, lastSafePos: clone(pos), safeTimer: 0,
    strideDist: 0, eyeHeight: MOVE.eyeStand,
  };
}

export interface ActorSpec {
  id: number;
  squad: number;
  name: string;
  human: boolean;
  specialist: SpecialistId;
  pos: Vec3;
  yaw: number;
}

export function newActor(s: ActorSpec): Actor {
  return {
    id: s.id, squad: s.squad, name: s.name, human: s.human, specialist: s.specialist, life: 'alive',
    pos: clone(s.pos), prevPos: clone(s.pos), vel: vec(), yaw: s.yaw, pitch: 0, prevYaw: s.yaw, prevPitch: 0,
    recoilYaw: 0, recoilPitch: 0, recoilHold: 0, health: VITALS.health, shield: VITALS.shield, maxShield: VITALS.shield,
    move: newMoveState(s.pos), weapons: [null, null], active: 0, holstered: false, readyAt: 0, ads: 0,
    adsLatch: false, fireLatch: false, triggerBuffer: 0, reload: null, melee: null, meleeReadyAt: 0, heal: null,
    items: { cell: 0, pack: 0, dressing: 0 }, ammo: { light: 0, heavy: 0, shells: 0 }, frags: 0, clouds: 0,
    throwable: 'frag', throwState: null,
    ability: { tacticalReadyAt: 0, ultimateReadyAt: SPECIALISTS[s.specialist].ultimate.cooldown * (1 - SPECIALISTS[s.specialist].ultimateStartCharge), preview: null, anchor: null },
    down: null, interaction: null, interactLatch: 0, heldButtons: 0, pingTimes: [], interactCycle: 0, revivedBy: null, damageLog: [], lastHurtAt: -100,
    lastHurtFrom: null, lastShotAt: -100, wakeReadyAt: 0, outAt: null, returned: false, dive: null, backpack: 6,
    stats: emptyStats(),
  };
}

export interface Loadout {
  primary: WeaponId;
  secondary: WeaponId;
  cells: number;
  packs: number;
  dressings: number;
  frags: number;
  clouds: number;
}

/** Give a fixed loadout with full magazines and matching reserve ammunition. */
export function applyLoadout(a: Actor, l: Loadout): void {
  a.weapons = [newWeapon(l.primary), newWeapon(l.secondary)];
  a.active = 0;
  a.holstered = false;
  a.reload = null;
  a.ammo = { light: 0, heavy: 0, shells: 0 };
  a.ammo[WEAPONS[l.primary].ammo] += WEAPONS[l.primary].reserve;
  a.ammo[WEAPONS[l.secondary].ammo] += WEAPONS[l.secondary].reserve;
  a.items = { cell: l.cells, pack: l.packs, dressing: l.dressings };
  a.frags = l.frags;
  a.clouds = l.clouds;
}

export function bodyHeight(a: Actor): number {
  if (a.life === 'downed') return MOVE.downedHeight;
  return a.move.crouched ? MOVE.crouchHeight : MOVE.standHeight;
}

export function eyePos(a: Actor): Vec3 {
  return vec(a.pos.x, a.pos.y + a.move.eyeHeight, a.pos.z);
}

export const standing = (a: Actor): boolean => a.life === 'alive';

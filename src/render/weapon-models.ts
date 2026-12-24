/**
 * Original weapon models built in code (see viewmodel/guns.ts).
 * Weapon space: barrel along -Z, +Y up, grip at the origin, meters.
 */
import type { Group } from 'three';
import type { WeaponId } from '../config/weapons';
import { buildGun, buildThirdPersonGun, GUN_ANCHORS } from './viewmodel/guns';
import type { V3 } from './viewmodel/guns';

export { GUN_ANCHORS } from './viewmodel/guns';
export type { GunAnchors, HandAnchor } from './viewmodel/guns';

/** 'first' has sights and separate moving parts; 'third' is a few merged meshes sharing geometry. */
export function createWeaponModel(id: WeaponId, detail: 'first' | 'third'): Group {
  const group = detail === 'third' ? buildThirdPersonGun(id) : buildGun(id).root;
  const a = GUN_ANCHORS[id];
  group.userData.weapon = id;
  group.userData.muzzle = xyz(a.muzzle);
  group.userData.supportHand = xyz(a.support.p);
  group.userData.aim = xyz(a.aim);
  return group;
}

/** Muzzle tip in weapon space, for flashes and tracers on other characters. */
export function weaponMuzzle(id: WeaponId): { x: number; y: number; z: number } {
  return xyz(GUN_ANCHORS[id].muzzle);
}

function xyz(v: V3): { x: number; y: number; z: number } {
  return { x: v[0], y: v[1], z: v[2] };
}

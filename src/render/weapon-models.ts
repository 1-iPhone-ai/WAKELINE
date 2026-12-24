/** Placeholder; the viewmodel work replaces it. */
import { Group } from 'three';
import type { WeaponId } from '../config/weapons';

/** Barrel along -Z, grip at the origin, meters. */
export function createWeaponModel(_id: WeaponId, _detail: 'first' | 'third'): Group {
  return new Group();
}

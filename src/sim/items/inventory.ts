/**
 * What an actor carries in Trios: two weapon slots, a backpack of fixed stack slots, one shield
 * and weapon attachments. Pure functions over Actor, shared by the rules, bots and UI.
 */
import { CONSUMABLES } from '../../config/tuning';
import type { AmmoType } from '../../config/weapons';
import { WEAPONS } from '../../config/weapons';
import type { Actor, Item, WeaponState } from '../types';

export type StackKind = 'cell' | 'pack' | 'dressing' | 'frag' | 'cloud' | AmmoType;

export const STACK_ORDER: readonly StackKind[] = ['cell', 'pack', 'dressing', 'frag', 'cloud', 'light', 'heavy', 'shells'];
export const STACK_SIZE: Readonly<Record<StackKind, number>> = {
  cell: 4, pack: 2, dressing: 4, frag: 2, cloud: 2, light: 90, heavy: 60, shells: 20,
};
export const BACKPACK = { base: 8, large: 11 } as const;
const AMMO_NAMES: Record<AmmoType, string> = { light: 'Light rounds', heavy: 'Heavy rounds', shells: 'Shells' };

export interface Stack {
  kind: StackKind;
  count: number;
}

const isAmmo = (k: StackKind): k is AmmoType => k === 'light' || k === 'heavy' || k === 'shells';

export function unitsOf(a: Actor, kind: StackKind): number {
  if (kind === 'frag') return a.frags;
  if (kind === 'cloud') return a.clouds;
  return isAmmo(kind) ? a.ammo[kind] : a.items[kind];
}

export function setUnits(a: Actor, kind: StackKind, n: number): void {
  const v = Math.max(0, Math.floor(n));
  if (kind === 'frag') a.frags = v;
  else if (kind === 'cloud') a.clouds = v;
  else if (isAmmo(kind)) a.ammo[kind] = v;
  else a.items[kind] = v;
}

/** The backpack as the player sees it, in a fixed order. */
export function backpackStacks(a: Actor): Stack[] {
  const out: Stack[] = [];
  for (const kind of STACK_ORDER) {
    for (let left = unitsOf(a, kind); left > 0; left -= STACK_SIZE[kind]) {
      out.push({ kind, count: Math.min(left, STACK_SIZE[kind]) });
    }
  }
  return out;
}

export const slotsUsed = (a: Actor): number =>
  STACK_ORDER.reduce((n, k) => n + Math.ceil(unitsOf(a, k) / STACK_SIZE[k]), 0);

/** How many more units of a kind still fit. */
export function roomFor(a: Actor, kind: StackKind): number {
  const size = STACK_SIZE[kind];
  const have = unitsOf(a, kind);
  const partial = have % size ? size - (have % size) : 0;
  return partial + Math.max(0, a.backpack - slotsUsed(a)) * size;
}

/** Add up to `count` units and return how many were taken. */
export function addUnits(a: Actor, kind: StackKind, count: number): number {
  const n = Math.max(0, Math.min(count, roomFor(a, kind)));
  if (n) setUnits(a, kind, unitsOf(a, kind) + n);
  return n;
}

/** Remove the stack at a backpack position (as listed by backpackStacks). */
export function takeStack(a: Actor, index: number): Stack | null {
  const s = backpackStacks(a)[index];
  if (!s) return null;
  setUnits(a, s.kind, unitsOf(a, s.kind) - s.count);
  return s;
}

export function stackItem(kind: StackKind, count: number): Item {
  if (kind === 'frag' || kind === 'cloud') return { type: 'throwable', kind, count };
  if (isAmmo(kind)) return { type: 'ammo', ammo: kind, count };
  return { type: 'consumable', kind, count };
}

export function itemName(item: Item): string {
  switch (item.type) {
    case 'weapon': {
      const att = Object.values(item.weapon.att);
      return att.length ? `${WEAPONS[item.weapon.id].name} (${att.join(', ')})` : WEAPONS[item.weapon.id].name;
    }
    case 'ammo':
      return `${AMMO_NAMES[item.ammo]} ×${item.count}`;
    case 'consumable':
      return `${CONSUMABLES[item.kind].label} ×${item.count}`;
    case 'throwable':
      return `${item.kind === 'frag' ? 'Frag charge' : 'Cloud canister'} ×${item.count}`;
    case 'shield':
      return `Shield ${item.max} (${Math.round(item.charge)} charge)`;
    case 'attachment':
      return { reflex: 'Reflex sight', scope: 'Scope', extended: 'Extended magazine', grip: 'Handling grip' }[item.value];
    case 'backpack':
      return `Backpack (${item.size} slots)`;
  }
}

/** Field of view multiplier when fully aimed: a scope zooms further than the built-in sight. */
export function zoomFor(w: WeaponState | null | undefined): number {
  if (!w) return 1;
  const base = WEAPONS[w.id].adsZoom;
  return w.att.sight === 'scope' ? Math.min(base, Math.max(0.4, base * 0.6)) : base;
}

/** Seconds to raise the sight: a reflex sight is quicker, a scope slower. */
export function adsTimeFor(w: WeaponState): number {
  const k = w.att.sight === 'reflex' ? 0.85 : w.att.sight === 'scope' ? 1.15 : 1;
  return WEAPONS[w.id].adsTime * k;
}

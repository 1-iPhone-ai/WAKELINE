/**
 * What a Trios bot wants: one value for every gun, shield, supply and attachment, judged against
 * what it already carries. A swap must raise that value by a margin, so nothing is ever traded
 * back and forth, and only stacks worth nothing to it are dropped to make room.
 */
import { VITALS } from '../../config/tuning';
import type { AmmoType, WeaponId } from '../../config/weapons';
import { WEAPONS } from '../../config/weapons';
import { magazineSize } from '../../sim/actor';
import { backpackStacks, roomFor, unitsOf } from '../../sim/items/inventory';
import type { StackKind } from '../../sim/items/inventory';
import { whyNot } from '../../sim/items/loot';
import type { Actor, Item, WeaponState } from '../../sim/types';

export interface Want {
  /** Roughly: 10 is a first real gun, 1 a throwable. */
  value: number;
  /** Gun slot to hold first, so that one is traded away. */
  slot: number | null;
  /** Backpack stack to drop first to make room. */
  drop: number | null;
}

const GUN: Readonly<Record<WeaponId, number>> = { latch: 10, kiln: 8.5, bristle: 8.5, sounder: 7.5, bellows: 7.5, dart: 2.5 };
const CLOSE: ReadonlySet<WeaponId> = new Set(['bristle', 'bellows']);
/** Value a swap must add to be worth making. */
const MARGIN = 1.2;

const isAmmo = (k: StackKind): k is AmmoType => k === 'light' || k === 'heavy' || k === 'shells';

/** A gun other than the backup pistol, with something to put in it. */
export function armed(a: Actor): boolean {
  return a.weapons.some((w) => w && w.id !== 'dart' && w.ammo + a.ammo[WEAPONS[w.id].ammo] > 0);
}

function gunValue(w: WeaponState, reserve: number): number {
  let v = GUN[w.id] + Object.keys(w.att).length * 0.5;
  const rounds = w.ammo + reserve;
  if (w.id !== 'dart' && rounds < magazineSize(w)) v *= rounds === 0 ? 0.35 : 0.7;
  return v;
}

/** The worth of holding these two guns with this actor's ammunition. */
function loadout(a: Actor, guns: readonly (WeaponState | null)[]): number {
  const [p, q] = guns;
  const values = guns.map((w) => (w ? gunValue(w, a.ammo[WEAPONS[w.id].ammo]) : 0)).sort((x, y) => y - x);
  let score = values[0]! + values[1]! * 0.6;
  if (p && q && p.id !== 'dart' && q.id !== 'dart') {
    if (p.id === q.id) score -= 3;
    else if (CLOSE.has(p.id) !== CLOSE.has(q.id)) score += 2.5;
  }
  return score;
}

/** Units of a kind this actor would like to carry. */
export function target(a: Actor, kind: StackKind): number {
  if (!isAmmo(kind)) return { cell: 4, pack: 2, dressing: 4, frag: 1, cloud: 1 }[kind];
  const guns = a.weapons.filter((w) => w && w.id !== 'dart' && WEAPONS[w.id].ammo === kind).length;
  if (!guns) return kind === 'light' && !a.weapons.some((w) => w && w.id !== 'dart') ? 28 : 0;
  if (kind === 'light') return guns > 1 ? 180 : 135;
  return kind === 'heavy' ? (guns > 1 ? 80 : 50) : 20;
}

function stackValue(a: Actor, kind: StackKind): number {
  const want = target(a, kind);
  const have = unitsOf(a, kind);
  if (have >= want) return 0;
  const lack = Math.min(1, (want - have) / want);
  const hurt = a.maxShield - a.shield > 25;
  switch (kind) {
    case 'cell': return 4 * lack + (hurt && !have && !a.items.pack ? 2 : 0);
    case 'pack': return 2.5 * lack;
    case 'dressing': return 3 * lack + (a.health < 75 && !have ? 2 : 0);
    case 'frag': return 1.2;
    case 'cloud': return 0.8;
    default: {
      const loaded = a.weapons.find((w) => w && w.id !== 'dart' && WEAPONS[w.id].ammo === kind);
      return 5 * lack + (loaded && have < magazineSize(loaded) ? 4 : 0);
    }
  }
}

const shieldWorth = (max: number, charge: number): number => max * 0.7 + charge * 0.3;

function gunWant(a: Actor, w: WeaponState): Want | null {
  // A second backup pistol only fills the hand a real gun should have.
  if (w.id === 'dart' && a.weapons.some((held) => held?.id === 'dart')) return null;
  const now = loadout(a, a.weapons);
  const empty = a.weapons.indexOf(null);
  let best = -Infinity;
  let slot: number | null = null;
  // With a free hand the gun goes there; otherwise it replaces whichever leaves the better pair.
  for (const i of empty >= 0 ? [empty] : [0, 1]) {
    const next = [...a.weapons];
    next[i] = w;
    const score = loadout(a, next);
    if (score > best) {
      best = score;
      slot = empty >= 0 ? null : i;
    }
  }
  return best - now >= MARGIN ? { value: (best - now) * 1.1, slot, drop: null } : null;
}

/** A stack nobody would miss: ammunition for no gun here, or far more than wanted. */
export function spare(a: Actor): number | null {
  const stacks = backpackStacks(a);
  for (let i = stacks.length - 1; i >= 0; i--) {
    const s = stacks[i]!;
    const want = target(a, s.kind);
    if ((isAmmo(s.kind) && want === 0) || unitsOf(a, s.kind) - s.count >= want * 1.5) return i;
  }
  return null;
}

const add = (value: number, drop: number | null = null): Want => ({ value, slot: null, drop });

/** How much this actor wants an item, and what to do to take it; null if not at all. */
export function want(a: Actor, item: Item): Want | null {
  switch (item.type) {
    case 'weapon':
      return gunWant(a, item.weapon);
    case 'shield': {
      const gain = shieldWorth(item.max, item.charge) - shieldWorth(a.maxShield, a.shield);
      return gain >= 8 && !whyNot(a, item) ? add(Math.min(10, gain / 4)) : null;
    }
    case 'backpack':
      return item.size > a.backpack ? add(3) : null;
    case 'attachment': {
      const fits = a.weapons.some((w) => w && w.id !== 'dart' && !w.att[item.slot]);
      return fits ? add(item.slot === 'handling' ? 1.5 : 2.2) : null;
    }
    default: {
      const kind: StackKind = item.type === 'ammo' ? item.ammo : item.kind;
      const value = stackValue(a, kind);
      if (value <= 0) return null;
      if (roomFor(a, kind) > 0) return add(value);
      const junk = spare(a);
      return junk !== null && value > 1 ? add(value, junk) : null;
    }
  }
}

/** The weaker of two working guns, for a squadmate who has none; null if there is nothing to spare. */
export function spareGun(from: Actor, to: Actor): number | null {
  const [p, q] = from.weapons;
  if (armed(to) || !p || !q || p.id === 'dart' || q.id === 'dart') return null;
  return GUN[p.id] < GUN[q.id] ? 0 : 1;
}

/**
 * A backpack stack worth handing to a squadmate who is short of it: ammunition the giver has no
 * use for or more than it wants, or healing while the giver is whole and the other is not.
 */
export function gift(from: Actor, to: Actor): number | null {
  const stacks = backpackStacks(from);
  for (let i = 0; i < stacks.length; i++) {
    const s = stacks[i]!;
    const need = target(to, s.kind) - unitsOf(to, s.kind);
    if (need <= 0 || roomFor(to, s.kind) <= 0) continue;
    const keep = target(from, s.kind);
    if (keep === 0 || unitsOf(from, s.kind) - s.count >= keep) return i;
    const none = unitsOf(to, s.kind) === 0;
    if (!none) continue;
    const whole = from.shield >= from.maxShield - 5 && from.health >= VITALS.health - 5;
    if ((s.kind === 'cell' || s.kind === 'pack') && whole && to.maxShield - to.shield > 25 && !to.items.cell && !to.items.pack) return i;
    if (s.kind === 'dressing' && whole && to.health < 70) return i;
    // Running dry: half of a shared calibre.
    if (isAmmo(s.kind) && unitsOf(from, s.kind) - s.count >= keep * 0.5) return i;
  }
  return null;
}

/**
 * Ground items and crates in Trios: picking up, swapping, dropping, handing over and the loot
 * tables. Every move goes through here, so an item is always in exactly one place.
 */
import type { WeaponId } from '../../config/weapons';
import { WEAPONS } from '../../config/weapons';
import { clone, flatForward, hdistance, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import type { Rng } from '../../core/rng';
import { eyePos, magazineSize, newWeapon } from '../actor';
import { cancelReload } from '../combat/weapons';
import type { Sim } from '../sim';
import type { Actor, Attachments, GroundItem, Item } from '../types';
import { BACKPACK, addUnits, backpackStacks, roomFor, setUnits, stackItem, takeStack, unitsOf } from './inventory';

export const LOOT = { reach: 2.2, below: 1.6, above: 1.7, transferReach: 3 } as const;

export function inLootReach(sim: Sim, a: Actor, pos: Vec3): boolean {
  if (hdistance(a.pos, pos) > LOOT.reach) return false;
  const dy = pos.y - a.pos.y;
  if (dy < -LOOT.below || dy > LOOT.above) return false;
  return sim.world.lineClear(eyePos(a), vec(pos.x, pos.y + 0.25, pos.z));
}

/** Why this actor cannot take an item right now, or null if they can. */
export function whyNot(a: Actor, item: Item): string | null {
  switch (item.type) {
    case 'ammo':
      return roomFor(a, item.ammo) > 0 ? null : 'Backpack full';
    case 'consumable':
    case 'throwable':
      return roomFor(a, item.kind) > 0 ? null : 'Backpack full';
    case 'shield':
      return item.max > a.maxShield || item.charge > a.shield + 0.5 ? null : 'Yours is as good';
    case 'attachment':
      return a.weapons.some((w) => w && w.att[item.slot] !== item.value) ? null : 'Nothing to fit it to';
    case 'backpack':
      return item.size > a.backpack ? null : 'Already carrying a bigger pack';
    case 'weapon':
      return null;
  }
}

/** Put an item on the floor near `pos` (on the surface below it). */
export function spawnItem(sim: Sim, pos: Vec3, item: Item): GroundItem {
  const ground = sim.world.groundAt(pos.x, pos.y + 0.6, pos.z, 60);
  const g: GroundItem = { id: sim.id(), pos: vec(pos.x, ground ? ground.y : pos.y, pos.z), item };
  sim.items.push(g);
  return g;
}

/** Lay several items in a ring around a point without pushing any through a wall. */
export function scatter(sim: Sim, center: Vec3, items: readonly Item[], radius = 0.9, phase = 0): void {
  const from = vec(center.x, center.y + 0.5, center.z);
  items.forEach((item, i) => {
    const angle = phase + (i / Math.max(1, items.length)) * Math.PI * 2;
    const to = vec(center.x + Math.cos(angle) * radius, from.y, center.z + Math.sin(angle) * radius);
    const clear = sim.world.lineClear(from, to);
    spawnItem(sim, clear ? vec(to.x, center.y, to.z) : center, item);
  });
}

function equip(sim: Sim, a: Actor, slot: number): void {
  const w = a.weapons[slot]!;
  cancelReload(sim, a);
  a.active = slot;
  a.holstered = false;
  a.ads = 0;
  a.triggerBuffer = 0;
  a.readyAt = sim.time + WEAPONS[w.id].drawTime * (w.att.handling === 'grip' ? 0.85 : 1);
  sim.emit({ t: 'swap', actor: a.id, slot });
}

/** Take a ground item. Returns false (and changes nothing) if it is gone or cannot be taken. */
export function pickUp(sim: Sim, a: Actor, itemId: number): boolean {
  const index = sim.items.findIndex((g) => g.id === itemId);
  const g = sim.items[index];
  if (!g || a.life !== 'alive' || !inLootReach(sim, a, g.pos) || whyNot(a, g.item)) return false;
  const item = g.item;
  const remove = () => sim.items.splice(sim.items.indexOf(g), 1);
  const taken: Item = { ...item };
  switch (item.type) {
    case 'weapon': {
      const w = { ...item.weapon, att: { ...item.weapon.att }, nextShotAt: 0, bloom: 0 };
      let slot = a.weapons.indexOf(null);
      const current = a.weapons[a.active];
      remove();
      if (slot < 0) {
        slot = a.active;
        spawnItem(sim, g.pos, { type: 'weapon', weapon: current! });
        a.weapons[slot] = w;
        equip(sim, a, slot);
      } else {
        a.weapons[slot] = w;
        // A second gun stays on your back unless your hands are empty or hold the backup pistol.
        if (!current || current.id === 'dart') equip(sim, a, slot);
      }
      break;
    }
    case 'ammo':
    case 'consumable':
    case 'throwable': {
      const n = addUnits(a, item.type === 'ammo' ? item.ammo : item.kind, item.count);
      item.count -= n;
      (taken as typeof item).count = n;
      if (item.count <= 0) remove();
      break;
    }
    case 'shield': {
      const old: Item = { type: 'shield', max: a.maxShield, charge: a.shield };
      a.maxShield = item.max;
      a.shield = Math.min(item.charge, item.max);
      remove();
      if (old.max > 0) spawnItem(sim, g.pos, old);
      break;
    }
    case 'attachment': {
      const order = [a.active, 1 - a.active];
      const slot =
        order.find((i) => a.weapons[i] && !a.weapons[i]!.att[item.slot]) ??
        order.find((i) => a.weapons[i] && a.weapons[i]!.att[item.slot] !== item.value)!;
      const w = a.weapons[slot]!;
      const prev = w.att[item.slot];
      w.att = { ...w.att, [item.slot]: item.value } as Attachments;
      remove();
      if (prev) spawnItem(sim, g.pos, { type: 'attachment', slot: item.slot, value: prev });
      const spare = w.ammo - magazineSize(w);
      if (spare > 0) {
        w.ammo -= spare;
        a.ammo[WEAPONS[w.id].ammo] += spare;
      }
      break;
    }
    case 'backpack': {
      const old = a.backpack;
      a.backpack = item.size;
      remove();
      if (old > BACKPACK.base) spawnItem(sim, g.pos, { type: 'backpack', size: old });
      break;
    }
  }
  sim.metrics.firstPickupAt ??= sim.time;
  sim.emit({ t: 'pickup', actor: a.id, item: taken, pos: clone(g.pos) });
  return true;
}

const ahead = (a: Actor): Vec3 => {
  const f = flatForward(a.yaw);
  return vec(a.pos.x + f.x * 0.8, a.pos.y, a.pos.z + f.z * 0.8);
};

export function dropStack(sim: Sim, a: Actor, index: number): boolean {
  const s = takeStack(a, index);
  if (!s) return false;
  scatter(sim, a.pos, [stackItem(s.kind, s.count)], 0.8, Math.atan2(flatForward(a.yaw).z, flatForward(a.yaw).x));
  return true;
}

export function dropWeapon(sim: Sim, a: Actor, slot: number): boolean {
  const w = a.weapons[slot];
  if (!w) return false;
  cancelReload(sim, a);
  a.weapons[slot] = null;
  spawnItem(sim, sim.world.lineClear(eyePos(a), ahead(a)) ? ahead(a) : a.pos, { type: 'weapon', weapon: w });
  if (slot === a.active && a.weapons[1 - slot]) equip(sim, a, 1 - slot);
  return true;
}

/** Hand a backpack stack to a squadmate standing close by; what does not fit stays with you. */
export function transferStack(sim: Sim, a: Actor, index: number, to: number): boolean {
  const t = sim.actor(to);
  const s = backpackStacks(a)[index];
  if (!t || !s || t.id === a.id || t.squad !== a.squad || t.life !== 'alive') return false;
  if (hdistance(a.pos, t.pos) > LOOT.transferReach || !sim.world.lineClear(eyePos(a), eyePos(t))) return false;
  const n = addUnits(t, s.kind, s.count);
  if (!n) return false;
  setUnits(a, s.kind, unitsOf(a, s.kind) - n);
  sim.emit({ t: 'pickup', actor: t.id, item: stackItem(s.kind, n), pos: clone(t.pos) });
  return true;
}

/** Everything an eliminated actor carried, laid where they fell. They keep nothing. */
export function dropGear(sim: Sim, a: Actor): void {
  const items: Item[] = [];
  for (const w of a.weapons) if (w) items.push({ type: 'weapon', weapon: { ...w, att: { ...w.att }, nextShotAt: 0, bloom: 0 } });
  for (const s of backpackStacks(a)) items.push(stackItem(s.kind, s.count));
  if (a.maxShield > 0) items.push({ type: 'shield', max: a.maxShield, charge: a.shield });
  if (a.backpack > BACKPACK.base) items.push({ type: 'backpack', size: a.backpack });
  scatter(sim, a.pos, items, 1);
  emptyInventory(a);
}

export function emptyInventory(a: Actor): void {
  a.weapons = [null, null];
  a.active = 0;
  a.items = { cell: 0, pack: 0, dressing: 0 };
  a.ammo = { light: 0, heavy: 0, shells: 0 };
  a.frags = 0;
  a.clouds = 0;
  a.maxShield = 0;
  a.shield = 0;
  a.backpack = BACKPACK.base;
  a.reload = null;
  a.heal = null;
}

export function openCrate(sim: Sim, a: Actor, crateId: number): boolean {
  const c = sim.crates.find((x) => x.id === crateId);
  if (!c || c.opened || a.life !== 'alive' || !inLootReach(sim, a, c.pos)) return false;
  c.opened = true;
  // Spill toward whoever opened it, so nothing lands behind the crate.
  scatter(sim, c.pos, c.contents, 1.1, Math.atan2(a.pos.z - c.pos.z, a.pos.x - c.pos.x));
  c.contents = [];
  sim.emit({ t: 'crate', id: c.id, pos: clone(c.pos) });
  return true;
}

// ---------------------------------------------------------------- loot tables

const WEAPON_WEIGHTS: readonly [WeaponId, number][] = [['latch', 3], ['bristle', 3], ['bellows', 2], ['sounder', 1.6], ['kiln', 1.4]];
const AMMO_PICKUP = { light: 45, heavy: 24, shells: 8 } as const;

function weighted<T>(rng: Rng, table: readonly (readonly [T, number])[]): T {
  let left = rng.next() * table.reduce((n, [, w]) => n + w, 0);
  for (const [value, w] of table) if ((left -= w) < 0) return value;
  return table[table.length - 1]![0];
}

export function rollAttachment(rng: Rng): Item {
  return weighted<Item>(rng, [
    [{ type: 'attachment', slot: 'sight', value: 'reflex' }, 3],
    [{ type: 'attachment', slot: 'sight', value: 'scope' }, 2],
    [{ type: 'attachment', slot: 'mag', value: 'extended' }, 3],
    [{ type: 'attachment', slot: 'handling', value: 'grip' }, 3],
  ]);
}

/** A gun, sometimes with something fitted, and ammunition for it. */
export function weaponLoot(rng: Rng, id: WeaponId = weighted(rng, WEAPON_WEIGHTS)): Item[] {
  const weapon = newWeapon(id);
  if (rng.chance(0.2)) {
    const att = rollAttachment(rng) as Extract<Item, { type: 'attachment' }>;
    weapon.att = { [att.slot]: att.value } as Attachments;
    weapon.ammo = magazineSize(weapon);
  }
  const ammo = WEAPONS[id].ammo;
  return [{ type: 'weapon', weapon }, { type: 'ammo', ammo, count: AMMO_PICKUP[ammo] * 2 }];
}

export function rollShield(rng: Rng): Item {
  const max = weighted(rng, [[50, 5], [75, 3.5], [100, 1.5]]);
  return { type: 'shield', max, charge: rng.chance(0.6) ? max : Math.round(rng.range(0.3, 0.8) * max) };
}

export function rollSupply(rng: Rng): Item {
  return weighted<Item>(rng, [
    [{ type: 'consumable', kind: 'cell', count: 2 }, 35],
    [{ type: 'consumable', kind: 'pack', count: 1 }, 12],
    [{ type: 'consumable', kind: 'dressing', count: 2 }, 20],
    [{ type: 'throwable', kind: 'frag', count: 1 }, 10],
    [{ type: 'throwable', kind: 'cloud', count: 1 }, 6],
    [{ type: 'ammo', ammo: 'light', count: AMMO_PICKUP.light }, 9],
    [{ type: 'ammo', ammo: 'heavy', count: AMMO_PICKUP.heavy }, 5],
    [{ type: 'ammo', ammo: 'shells', count: AMMO_PICKUP.shells }, 3],
  ]);
}

export function rollCrate(rng: Rng): Item[] {
  const out = weaponLoot(rng);
  if (rng.chance(0.6)) out.push(rollShield(rng));
  out.push(rollSupply(rng), rollSupply(rng));
  if (rng.chance(0.35)) out.push(rollAttachment(rng));
  if (rng.chance(0.1)) out.push({ type: 'backpack', size: BACKPACK.large });
  return out;
}

/**
 * What lies on a district's loot spots, one cluster per spot. The first spots always hold three
 * guns with ammunition, a shield and healing, so no landing is empty.
 */
export function stockDistrict(rng: Rng, spots: number): Item[][] {
  const guns = rng.shuffle(WEAPON_WEIGHTS.map(([id]) => id));
  const out: Item[][] = [];
  for (let i = 0; i < spots; i++) {
    if (i < 3) out.push(weaponLoot(rng, guns[i]!));
    else if (i === 3) out.push([rollShield(rng), { type: 'consumable', kind: 'cell', count: 2 }]);
    else if (i === 4) out.push([{ type: 'consumable', kind: 'dressing', count: 2 }, rollSupply(rng)]);
    else if (rng.chance(0.3)) out.push(weaponLoot(rng));
    else if (rng.chance(0.3)) out.push([rollShield(rng)]);
    else out.push([rollSupply(rng), rollSupply(rng)]);
  }
  return out;
}

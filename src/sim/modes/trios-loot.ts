/**
 * Trios supplies: stocking the ground and crates, what the interact button offers around an
 * actor, and the inventory screen's actions.
 */
import { TRIOS } from '../../config/tuning';
import { WEAPONS } from '../../config/weapons';
import { clamp, DEG, dot, flatForward, forwardFromAngles, hdir, hdistance, normalize, sub, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import { eyePos } from '../actor';
import { switchWeapon } from '../combat/weapons';
import type { InventoryOp } from '../commands';
import { itemName } from '../items/inventory';
import { dropStack, dropWeapon, inLootReach, openCrate, pickUp, rollCrate, scatter, stockDistrict, transferStack, weaponLoot, whyNot } from '../items/loot';
import { roomToStand } from '../dive';
import type { Sim } from '../sim';
import type { Actor, InteractCandidate, Item } from '../types';

const LOOK_ANGLE = 28 * DEG;
/** This close and in front counts as looked at, without aiming down at it. */
const CLOSE = 1.3;
/** Things at your feet can be taken without facing them. */
const FEET = 0.9;

/** How squarely an actor is looking at something in reach: 1 dead centre, 0 not at all. */
export function lookScore(a: Actor, p: Vec3): number {
  const to = normalize(sub(p, eyePos(a)));
  const angle = Math.acos(clamp(dot(to, forwardFromAngles(a.yaw, a.pitch)), -1, 1));
  if (angle <= LOOK_ANGLE) return 1 - (angle / LOOK_ANGLE) * 0.6;
  if (hdistance(a.pos, p) > CLOSE) return 0;
  const d = hdir(a.pos, p);
  const f = flatForward(a.yaw);
  return d.x * f.x + d.z * f.z > 0.7 ? 0.35 : 0;
}

/** Priority of a pick-up or crate: above doors and cables when looked at, else only at your feet. */
function supplyPriority(a: Actor, p: Vec3, feet: number): number | null {
  const score = lookScore(a, vec(p.x, p.y + 0.2, p.z));
  const d = hdistance(a.pos, p);
  if (score > 0) return TRIOS.priority.loot + score * 10 - d * 2;
  return d < feet ? TRIOS.priority.near - d * 4 : null;
}

/** "Take X", or what would be traded for what. */
export function lootLabel(a: Actor, item: Item): string {
  switch (item.type) {
    case 'weapon': {
      const held = a.weapons[a.active];
      return held && !a.weapons.includes(null) ? `${WEAPONS[held.id].name} -> ${itemName(item)}` : `Take ${itemName(item)}`;
    }
    case 'shield':
      return a.maxShield > 0
        ? `Shield ${a.maxShield} (${Math.round(a.shield)}) -> Shield ${item.max} (${Math.round(item.charge)})`
        : `Take ${itemName(item)}`;
    case 'attachment': {
      const fits = [a.active, 1 - a.active].map((i) => a.weapons[i]).filter((w) => w);
      if (fits.some((w) => !w!.att[item.slot])) return `Take ${itemName(item)}`;
      const old = fits.find((w) => w!.att[item.slot] !== item.value)?.att[item.slot];
      return old ? `${itemName({ type: 'attachment', slot: item.slot, value: old } as Item)} -> ${itemName(item)}` : `Take ${itemName(item)}`;
    }
    case 'backpack':
      return `Backpack ${a.backpack} -> ${item.size} slots`;
    default:
      return `Take ${itemName(item)}`;
  }
}

export function supplyCandidates(sim: Sim, a: Actor): InteractCandidate[] {
  const list: InteractCandidate[] = [];
  for (const g of sim.items) {
    if (hdistance(a.pos, g.pos) > 3 || !inLootReach(sim, a, g.pos) || whyNot(a, g.item)) continue;
    const priority = supplyPriority(a, g.pos, FEET);
    if (priority !== null) list.push({ kind: 'loot', targetId: g.id, priority, duration: 0, label: lootLabel(a, g.item) });
  }
  for (const c of sim.crates) {
    if (c.opened || hdistance(a.pos, c.pos) > 3 || !inLootReach(sim, a, c.pos)) continue;
    const priority = supplyPriority(a, c.pos, CLOSE);
    if (priority !== null) list.push({ kind: 'crate', targetId: c.id, priority, duration: 0, label: 'Open crate' });
  }
  return list;
}

export function takeSupply(sim: Sim, a: Actor, it: InteractCandidate): void {
  if (it.kind === 'loot') pickUp(sim, a, it.targetId);
  else if (it.kind === 'crate') openCrate(sim, a, it.targetId);
}

export function inventoryAction(sim: Sim, a: Actor, inv: InventoryOp): void {
  if (a.life !== 'alive' || a.dive || a.interaction) return;
  switch (inv.op) {
    case 'pickup':
      pickUp(sim, a, inv.itemId);
      break;
    case 'drop':
      dropStack(sim, a, inv.slot);
      break;
    case 'dropWeapon':
      dropWeapon(sim, a, inv.slot);
      break;
    case 'transfer':
      transferStack(sim, a, inv.slot, inv.to);
      break;
    case 'equip':
      switchWeapon(sim, a, inv.index);
      break;
  }
}

// ---------------------------------------------------------------- stocking

/** A map without loot spots still gets supplies: a ring of spots in every area. */
function fallbackSpots(sim: Sim): Vec3[][] {
  const { min, max } = sim.map.bounds;
  const areas = sim.map.areas.length ? sim.map.areas : [{ center: vec((min.x + max.x) / 2, 0, (min.z + max.z) / 2), radius: 30 }];
  return areas.map((area) => {
    const out: Vec3[] = [];
    for (let i = 0; i < 12 && out.length < 6; i++) {
      const angle = i * 2.4;
      const r = Math.min(area.radius * 0.6, 3 + i * 1.3);
      const x = area.center.x + Math.cos(angle) * r;
      const z = area.center.z + Math.sin(angle) * r;
      const g = sim.world.groundAt(x, area.center.y + 2, z, 12);
      if (g && roomToStand(sim, vec(x, g.y + 0.02, z))) out.push(vec(x, g.y, z));
    }
    return out.length ? out : [area.center];
  });
}

/** Guns put out in each district for every squad that could be sharing it. */
const GUNS_PER_SQUAD = 3;

/**
 * Loot on every district's spots and in every crate, from the loot stream. Every district is sure of
 * a squad's worth of guns; where there are more squads than districts, of more.
 */
export function stockWorld(sim: Sim): void {
  const rng = sim.rng.loot;
  const districts = new Map<string, Vec3[]>();
  for (const s of sim.map.lootSpots) {
    const spots = districts.get(s.district);
    if (spots) spots.push(s.pos);
    else districts.set(s.district, [s.pos]);
  }
  const lists = districts.size ? [...districts.values()] : fallbackSpots(sim);
  // stockDistrict already puts a gun on each of its first three spots.
  const squads = new Set(sim.actors.map((a) => a.squad)).size;
  const extra = Math.max(0, Math.ceil((GUNS_PER_SQUAD * squads) / lists.length) - 3);
  for (const spots of lists) {
    const order = rng.shuffle([...spots]);
    stockDistrict(rng, Math.max(5, order.length)).forEach((cluster, i) => {
      scatter(sim, order[i % order.length]!, cluster, 0.45, i * 2.4);
    });
    // The extra ones go on spots spread over the district, after the ordinary supplies.
    for (let i = 0; i < extra; i++) {
      scatter(sim, order[(5 + i * 2) % order.length]!, weaponLoot(rng), 0.45, i * 2.4 + 1.2);
    }
  }
  for (const spot of sim.map.crateSpots) {
    const g = sim.world.groundAt(spot.pos.x, spot.pos.y + 1.5, spot.pos.z, 3);
    const pos = vec(spot.pos.x, g ? g.y : spot.pos.y, spot.pos.z);
    sim.crates.push({ id: sim.id(), pos, opened: false, contents: rollCrate(rng) });
  }
}

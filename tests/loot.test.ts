import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vec } from '../src/core/math';
import { backpackStacks, roomFor, slotsUsed, zoomFor } from '../src/sim/items/inventory';
import { dropGear, openCrate, pickUp, spawnItem, transferStack, whyNot } from '../src/sim/items/loot';
import type { Actor, Item } from '../src/sim/types';
import type { Sim } from '../src/sim/sim';
import { makeSim } from './helpers';

const two = () => makeSim([
  { squad: 0, pos: vec(0, 0.01, 0) },
  { squad: 0, pos: vec(1.2, 0.01, 0) },
]);

/** Everything in the world and on actors, so duplication or loss shows up. */
function census(sim: Sim): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (k: string, n: number) => n && (out[k] = (out[k] ?? 0) + n);
  const item = (i: Item) => {
    if (i.type === 'weapon') {
      add(`gun:${i.weapon.id}`, 1);
      add('loaded', i.weapon.ammo);
      for (const v of Object.values(i.weapon.att)) add(`att:${v}`, 1);
    } else if (i.type === 'ammo') add(i.ammo, i.count);
    else if (i.type === 'consumable' || i.type === 'throwable') add(i.kind, i.count);
    else if (i.type === 'shield') add(`shield:${i.max}@${i.charge}`, 1);
    else if (i.type === 'attachment') add(`att:${i.value}`, 1);
  };
  for (const g of sim.items) item(g.item);
  for (const c of sim.crates) c.contents.forEach(item);
  for (const a of sim.actors) {
    for (const w of a.weapons) if (w) item({ type: 'weapon', weapon: w });
    for (const s of backpackStacks(a)) add(s.kind, s.count);
    if (a.maxShield > 0) add(`shield:${a.maxShield}@${a.shield}`, 1);
  }
  return out;
}

const strip = (a: Actor) => {
  a.items = { cell: 0, pack: 0, dressing: 0 };
  a.ammo = { light: 0, heavy: 0, shells: 0 };
  a.frags = a.clouds = 0;
};

test('ammo that does not fit stays on the floor', () => {
  const sim = two();
  const a = sim.actors[0]!;
  strip(a);
  a.backpack = 2;
  a.items.cell = 4;
  assert.equal(slotsUsed(a), 1);
  const g = spawnItem(sim, vec(0, 0, -1), { type: 'ammo', ammo: 'light', count: 130 });
  assert.equal(pickUp(sim, a, g.id), true);
  assert.equal(a.ammo.light, 90);
  assert.deepEqual(sim.items.map((i) => i.item), [{ type: 'ammo', ammo: 'light', count: 40 }]);
  assert.equal(roomFor(a, 'light'), 0);
  assert.equal(whyNot(a, g.item), 'Backpack full');
  assert.equal(pickUp(sim, a, g.id), false);
});

test('two actors grabbing the same item resolve once', () => {
  const sim = two();
  const [a, b] = sim.actors as [Actor, Actor];
  strip(a);
  strip(b);
  const g = spawnItem(sim, vec(0.6, 0, -0.6), { type: 'consumable', kind: 'pack', count: 1 });
  assert.equal(pickUp(sim, a, g.id), true);
  assert.equal(pickUp(sim, b, g.id), false);
  assert.equal(a.items.pack + b.items.pack, 1);
  assert.equal(sim.items.length, 0);
});

test('a shield swap keeps the looted charge and leaves the old one with its true charge', () => {
  const sim = two();
  const a = sim.actors[0]!;
  a.maxShield = 75;
  a.shield = 31;
  const g = spawnItem(sim, vec(0, 0, -1), { type: 'shield', max: 100, charge: 62 });
  assert.equal(pickUp(sim, a, g.id), true);
  assert.equal(a.maxShield, 100);
  assert.equal(a.shield, 62);
  assert.deepEqual(sim.items.map((i) => i.item), [{ type: 'shield', max: 75, charge: 31 }]);
  // Swapping back gives the same numbers again: nothing is recharged or lost.
  a.shield = 10;
  assert.equal(pickUp(sim, a, sim.items[0]!.id), true);
  assert.equal(a.maxShield, 75);
  assert.equal(a.shield, 31);
  assert.deepEqual(sim.items.map((i) => i.item), [{ type: 'shield', max: 100, charge: 10 }]);
});

test('weapon and attachment swaps move things without creating or destroying any', () => {
  const sim = two();
  const a = sim.actors[0]!;
  a.weapons[0]!.ammo = 7;
  a.weapons[0]!.att = { mag: 'extended' };
  a.weapons[0]!.ammo = 30;
  spawnItem(sim, vec(0.5, 0, -1), { type: 'weapon', weapon: { id: 'sounder', ammo: 9, nextShotAt: 0, bloom: 0, att: { sight: 'scope' } } });
  spawnItem(sim, vec(-0.5, 0, -1), { type: 'attachment', slot: 'mag', value: 'extended' });
  const before = census(sim);
  assert.equal(pickUp(sim, a, sim.items[0]!.id), true);
  assert.equal(a.weapons[0]!.id, 'sounder');
  assert.ok(zoomFor(a.weapons[0]) < 0.42);
  assert.deepEqual(census(sim), before);
  const mag = sim.items.find((i) => i.item.type === 'attachment')!;
  assert.equal(pickUp(sim, a, mag.id), true);
  assert.deepEqual(a.weapons[0]!.att, { sight: 'scope', mag: 'extended' });
  assert.deepEqual(census(sim), before);
});

test('dropped gear is everything carried and the actor keeps nothing', () => {
  const sim = two();
  const a = sim.actors[0]!;
  a.backpack = 11;
  const before = census(sim);
  dropGear(sim, a);
  assert.deepEqual(census(sim), before);
  assert.deepEqual(a.weapons, [null, null]);
  assert.equal(slotsUsed(a), 0);
  assert.equal(a.maxShield, 0);
  assert.ok(sim.items.some((i) => i.item.type === 'backpack'));
});

test('a crate opens once and spills its contents', () => {
  const sim = two();
  const [a, b] = sim.actors as [Actor, Actor];
  sim.crates.push({ id: sim.id(), pos: vec(0.6, 0, -1.2), opened: false, contents: [{ type: 'consumable', kind: 'cell', count: 2 }] });
  const id = sim.crates[0]!.id;
  assert.equal(openCrate(sim, a, id), true);
  assert.equal(openCrate(sim, b, id), false);
  assert.equal(sim.items.length, 1);
});

test('handing a stack to a squadmate moves only what they have room for', () => {
  const sim = two();
  const [a, b] = sim.actors as [Actor, Actor];
  strip(a);
  strip(b);
  a.ammo.light = 90;
  b.backpack = 1;
  b.ammo.light = 60;
  assert.equal(transferStack(sim, a, 0, b.id), true);
  assert.equal(a.ammo.light, 60);
  assert.equal(b.ammo.light, 90);
  assert.equal(transferStack(sim, a, 0, b.id), false);
});

/** The DOM-free parts of the Trios interface. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOVE, TRIOS } from '../src/config/tuning';
import { vec } from '../src/core/math';
import { newWeapon } from '../src/sim/actor';
import { fallStep, glideReach } from '../src/sim/dive';
import type { Item } from '../src/sim/types';
import { newZone } from '../src/sim/zone';
import { compareItem } from '../src/ui/compare';
import { fitMap } from '../src/ui/mapdraw';
import { MapBuilder } from '../src/world/map';
import {
  dropStatus, followTarget, objectives, placement, returnStatus, SPECTATE_LINGER, spectateTarget, zoneStatus,
} from '../src/ui/match-info';
import { makeSim } from './helpers';

/** Three squads of three; actor 0 is the local player. */
const field = () => makeSim(
  Array.from({ length: 9 }, (_, i) => ({ squad: Math.floor(i / 3), human: i === 0, pos: vec(i * 2 - 8, 0.01, 0) })),
);

test('spectating stays with the squad while any of it is in, and only then moves to everyone else', () => {
  const sim = field();
  assert.equal(spectateTarget(sim, 0, null, 1), 1);
  assert.equal(spectateTarget(sim, 0, 1, 1), 2);
  assert.equal(spectateTarget(sim, 0, 2, 1), 1, 'wraps within the squad');
  assert.equal(spectateTarget(sim, 0, 1, -1), 2);
  sim.actors[1]!.life = 'downed';
  assert.equal(spectateTarget(sim, 0, 2, 1), 1, 'a downed squadmate is still in');
  sim.actors[1]!.life = 'out';
  assert.equal(spectateTarget(sim, 0, null, 1), 2, 'one squadmate left: never an opponent first');
  assert.equal(spectateTarget(sim, 0, 2, 1), 2);
  assert.equal(spectateTarget(sim, 0, 1, 1), 2, 'the watched one fell: back to the top of the list');
  sim.actors[2]!.life = 'out';
  assert.equal(spectateTarget(sim, 0, 2, 1), 3, 'the squad is gone: opponents');
  assert.equal(spectateTarget(sim, 0, 3, -1), 8, 'wraps to the last opponent');
  for (const a of sim.actors) a.life = 'out';
  assert.equal(spectateTarget(sim, 0, 2, 1), 2, 'nobody left to switch to');
});

test('a watched player who falls stays on screen for a moment, then the view moves on by itself', () => {
  const sim = field();
  const fall = (id: number) => {
    sim.actors[id]!.life = 'out';
    sim.actors[id]!.outAt = sim.time;
  };
  fall(0);
  assert.equal(followTarget(sim, 0, null), 1);
  sim.time = 10;
  assert.equal(followTarget(sim, 0, 1), 1);
  fall(1);
  assert.equal(followTarget(sim, 0, 1), 1, 'a moment to see them go down');
  sim.time += SPECTATE_LINGER;
  assert.equal(followTarget(sim, 0, 1), 2, 'then the living squadmate');
  fall(2);
  sim.time += SPECTATE_LINGER;
  assert.equal(followTarget(sim, 0, 2), 3, 'then an opponent');
  assert.equal(followTarget(sim, 0, 3), 3, 'who is kept while they are still in');
});

test('placement counts from the first squad to fall', () => {
  const sim = field();
  sim.outSquads.add(2);
  sim.outSquads.add(0);
  assert.deepEqual(placement(sim, 2), { place: 3, of: 3 });
  assert.deepEqual(placement(sim, 0), { place: 2, of: 3 });
  assert.deepEqual(placement(sim, 1), { place: 1, of: 3 });
});

test('loot is described against what you carry', () => {
  const sim = field();
  const a = sim.actors[0]!; // Latch and Bellows, 75 shield.
  const gun: Item = { type: 'weapon', weapon: newWeapon('bristle') };
  assert.match(compareItem(a, gun).detail, /960 rpm.*your Latch: .*660 rpm/);
  a.weapons[1] = null;
  assert.match(compareItem(a, gun).detail, /goes in slot 2/);

  const shield = compareItem(a, { type: 'shield', max: 50, charge: 20 });
  assert.equal(shield.tone, 'worse');
  assert.equal(shield.blocked, 'Yours is as good');
  assert.match(shield.detail, /−25 capacity, −55 charge/);

  assert.match(compareItem(a, { type: 'ammo', ammo: 'heavy', count: 12 }).detail, /no weapon of yours uses it/);
  assert.match(compareItem(a, { type: 'attachment', slot: 'sight', value: 'scope' }).detail, /Fits your Latch/);
  const pack = compareItem(a, { type: 'backpack', size: 11 });
  assert.equal(pack.tone, 'better');
  assert.equal(pack.blocked, null);
});

test('the salt front is only mentioned once a circle is announced', () => {
  const z = newZone({ x: 0, z: 0, r: 100 });
  assert.equal(zoneStatus(z, 0), null);
  z.shrinkStart = 10;
  z.shrinkEnd = 20;
  assert.deepEqual([zoneStatus(z, 5)!.label, zoneStatus(z, 5)!.seconds], ['Salt front closes in', 5]);
  assert.deepEqual([zoneStatus(z, 15)!.closing, zoneStatus(z, 15)!.seconds], [true, 5]);
  assert.equal(zoneStatus(z, 25)!.label, 'Salt front holding');
  z.final = true;
  assert.equal(zoneStatus(z, 25)!.label, 'Final circle');
});

test('an eliminated player is told where their return stands', () => {
  const sim = field();
  const [me, mate] = [sim.actors[0]!, sim.actors[1]!];
  me.life = 'out';
  assert.equal(returnStatus(sim, me), null, 'no returns in this mode');
  (sim.rules as { allowReturns: boolean }).allowReturns = true;
  sim.logs.push({ id: 90, actor: me.id, squad: 0, pos: vec(3, 0, 0), expiresAt: sim.time + 40, holder: null });
  assert.match(returnStatus(sim, me)!.text, /on the ground · 0:40/);
  sim.logs[0]!.holder = mate.id;
  assert.match(returnStatus(sim, me)!.text, /T1 has your flight log/);
  mate.interaction = { kind: 'station', targetId: 1, duration: 5, progress: 2, label: 'Bring back T0', button: 0, priority: 80 };
  const calling = returnStatus(sim, me)!;
  assert.equal(calling.tone, 'calling');
  assert.ok(Math.abs(calling.progress! - 0.4) < 1e-9);
  sim.logs = [];
  me.returned = true;
  assert.match(returnStatus(sim, me)!.text, /no second return/);
  sim.outSquads.add(0);
  assert.equal(returnStatus(sim, me), null);
});

test('markers point at dropped logs, the station while carrying, and the landing mark', () => {
  const sim = field();
  const me = sim.actors[0]!;
  sim.map.stations.push({ id: 7, pos: vec(20, 0, 20) });
  assert.deepEqual(objectives(sim, me), []);
  sim.logs.push({ id: 90, actor: 1, squad: 0, pos: vec(3, 0, 0), expiresAt: sim.time + 30, holder: null });
  sim.logs.push({ id: 91, actor: 3, squad: 1, pos: vec(3, 0, 0), expiresAt: sim.time + 30, holder: null });
  assert.deepEqual(objectives(sim, me).map((o) => o.kind), ['log'], 'only your own squad\'s');
  sim.actors[1]!.life = 'out';
  sim.logs[0]!.holder = me.id;
  assert.deepEqual(objectives(sim, me).map((o) => o.kind), ['station']);
  me.dive = { phase: 'fall', follow: true, target: vec(1, 0, 1) };
  assert.deepEqual(objectives(sim, me).map((o) => o.kind), ['landing', 'station']);
  me.pos.y = 30;
  const drop = dropStatus(sim, me)!;
  assert.ok(Math.abs(drop.altitude - 30) < 0.1 && drop.toMark! > 0 && drop.railLeft === null);
});

test('a landing mark is called out of reach when no glide can get there any more', () => {
  const b = new MapBuilder('flat', 'Flat', { min: vec(-400, -5, -400), max: vec(400, 200, 400) });
  b.box(-400, -1, -400, 400, 0, 400, 'salt');
  const sim = makeSim([{ pos: vec(-300, 0.01, 0) }], {}, undefined, b.build());
  const me = sim.actors[0]!;
  // A level glide, flown: the estimate is what it carries.
  const height = TRIOS.rail.height - MOVE.cableHang;
  me.pos = vec(-300, height, 0);
  me.vel = vec(TRIOS.dive.speed, 0, 0);
  me.dive = { phase: 'fall', follow: false, target: null };
  for (let i = 0; i < 2000 && me.dive; i++) fallStep(sim, me, { x: TRIOS.dive.speed, z: 0, steep: 0 });
  assert.equal(me.dive, null, 'landed');
  const carried = me.pos.x + 300;
  assert.ok(Math.abs(glideReach(height) - carried) < 3, `estimated ${glideReach(height).toFixed(1)} m, carried ${carried.toFixed(1)} m`);

  const marked = (phase: 'rail' | 'fall', x: number, z: number): boolean => {
    me.pos = vec(-300, height, 0);
    me.dive = { phase, follow: false, target: vec(x, 0, z) };
    return dropStatus(sim, me)!.outOfReach;
  };
  assert.equal(marked('fall', -300 + carried - 10, 0), false);
  assert.equal(marked('fall', -300 + carried + 10, 0), true);
  // Still on the rail, anywhere near what is left of it can be had by jumping later.
  sim.rail = { a: vec(-350, TRIOS.rail.height, 0), b: vec(350, TRIOS.rail.height, 0), speed: TRIOS.rail.speed, startTime: 0 };
  assert.equal(marked('rail', 300, 200), false);
  assert.equal(marked('rail', 0, carried + 20), true);
});

test('map clicks turn back into the world position under the pointer', () => {
  const fit = fitMap({ minX: -100, minZ: -50, width: 200, depth: 100 }, 800, 600);
  assert.deepEqual([fit.k, fit.ox, fit.oy], [4, 0, 100]);
  assert.deepEqual([fit.px(-100), fit.pz(-50)], [0, 100]);
  assert.ok(Math.abs(fit.worldX(fit.px(12.5)) - 12.5) < 1e-9);
  assert.ok(Math.abs(fit.worldZ(fit.pz(-7.25)) + 7.25) < 1e-9);
});

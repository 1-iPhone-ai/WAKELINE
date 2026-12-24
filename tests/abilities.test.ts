import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLOUD } from '../src/config/tuning';
import { distance, hdistance, wrapAngle, yawFromDir } from '../src/core/math';
import { predictLanding } from '../src/sim/abilities';
import { Btn } from '../src/sim/commands';
import { chestPos } from '../src/sim/combat/hitbox';
import type { GameEvent } from '../src/sim/events';
import type { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import { aimAt, hspeed, makeSim, run, seconds } from './helpers';
import type { Ctl } from './helpers';

function collect(sim: Sim, ticks: number, fn: (a: Actor, t: number) => Ctl | null = () => null): GameEvent[] {
  const out: GameEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    run(sim, 1, (a) => fn(a, t));
    out.push(...sim.events);
  }
  return out;
}

const press = (sim: Sim, id: number, button: number): GameEvent[] => {
  const events = collect(sim, 1, (a) => (a.id === id ? { pressed: button } : null));
  return [...events, ...collect(sim, 1)];
};

const knockDown = (sim: Sim, id: number) => {
  const v = sim.actor(id)!;
  sim.damage({ victim: id, attacker: null, amount: 500, source: 'bounds', part: 'body', pos: chestPos(v), from: null });
  collect(sim, 1);
};

test('bank turn swings momentum by at most 65 degrees without adding speed', () => {
  const sim = makeSim([{ squad: 0, specialist: 'skiff', pos: { x: 20, y: 0.01, z: 40 } }]);
  const me = sim.actor(0)!;
  collect(sim, seconds(1.2), () => ({ move: [0, 1], held: Btn.Sprint }));
  collect(sim, 6, () => ({ move: [0, 1], held: Btn.Sprint | Btn.Jump }));
  const before = { yaw: yawFromDir(me.vel), speed: hspeed(me) };
  me.yaw = Math.PI / 2;
  press(sim, 0, Btn.Tactical);
  const turned = wrapAngle(yawFromDir(me.vel) - before.yaw);
  assert.ok(Math.abs(turned - (65 * Math.PI) / 180) < 0.02, `turned ${turned}`);
  assert.ok(hspeed(me) <= before.speed + 1e-6);
  assert.ok(me.ability.tacticalReadyAt > sim.time);
});

test('bank turn without momentum fails and keeps the charge', () => {
  const sim = makeSim([{ squad: 0, specialist: 'skiff' }]);
  const events = press(sim, 0, Btn.Tactical);
  assert.ok(events.some((e) => e.t === 'abilityFail'));
  assert.equal(sim.actor(0)!.ability.tacticalReadyAt, 0);
});

test('tow reels a downed ally up to 7 m toward the rigger', () => {
  const sim = makeSim([
    { squad: 0, specialist: 'spool', pos: { x: 20, y: 0.01, z: 20 } },
    { squad: 0, specialist: 'skiff', pos: { x: 20, y: 0.01, z: 12 } },
  ]);
  const me = sim.actor(0)!;
  const ally = sim.actor(1)!;
  knockDown(sim, 1);
  assert.equal(ally.life, 'downed');
  aimAt(me, chestPos(ally));
  press(sim, 0, Btn.Tactical);
  assert.equal(me.ability.preview, 'tactical');
  press(sim, 0, Btn.Fire);
  collect(sim, seconds(1.1));
  assert.ok(hdistance(me.pos, ally.pos) < 1.4, `distance ${hdistance(me.pos, ally.pos)}`);
  assert.ok(me.ability.tacticalReadyAt > sim.time + 15);
});

test('tow needs line of sight, and stops if the rigger goes down', () => {
  const sim = makeSim([
    { squad: 0, specialist: 'spool', pos: { x: 30, y: 0.01, z: 1 } },
    { squad: 0, specialist: 'skiff', pos: { x: 30, y: 0.01, z: -9 } },
    { squad: 0, specialist: 'gauge', pos: { x: 40, y: 0.01, z: 30 } },
  ]);
  const me = sim.actor(0)!;
  const ally = sim.actor(1)!;
  knockDown(sim, 1);
  aimAt(me, chestPos(ally));
  press(sim, 0, Btn.Tactical);
  const events = press(sim, 0, Btn.Fire);
  assert.ok(events.some((e) => e.t === 'abilityFail'));
  assert.equal(me.ability.tacticalReadyAt, 0);
  press(sim, 0, Btn.Tactical); // Put the preview away.

  me.pos = { x: 20, y: 0.01, z: 20 };
  me.prevPos = { ...me.pos };
  ally.pos = { x: 20, y: 0.01, z: 10 };
  aimAt(me, chestPos(ally));
  press(sim, 0, Btn.Tactical);
  press(sim, 0, Btn.Fire);
  collect(sim, seconds(0.2));
  knockDown(sim, 0);
  const at = { ...ally.pos };
  collect(sim, seconds(1));
  assert.ok(distance(at, ally.pos) < 0.2, 'tow should stop when the rigger drops');
});

/** A rigger 10 m from a downed ally, looking at them. */
function towSetup(rigger: number, ally: number) {
  const sim = makeSim([
    { squad: 0, specialist: 'spool', pos: { x: 0, y: 0.01, z: rigger } },
    { squad: 0, specialist: 'skiff', pos: { x: 0, y: 0.01, z: ally } },
  ]);
  knockDown(sim, 1);
  aimAt(sim.actor(0)!, chestPos(sim.actor(1)!));
  return { sim, me: sim.actor(0)!, ally: sim.actor(1)! };
}

const cloud = (sim: Sim, z: number) =>
  sim.clouds.push({ id: sim.id(), pos: { x: 0, y: 1, z }, radius: CLOUD.radius, born: sim.time, until: sim.time + CLOUD.duration });

test('a sight cloud blocks a tow and breaks one already under way', () => {
  const { sim, me, ally } = towSetup(20, 10);
  cloud(sim, 15);
  press(sim, 0, Btn.Tactical);
  const refused = press(sim, 0, Btn.Fire);
  assert.ok(refused.some((e) => e.t === 'abilityFail' && e.reason.includes('line of sight')));
  assert.equal(me.ability.tacticalReadyAt, 0);

  sim.clouds = [];
  press(sim, 0, Btn.Fire);
  collect(sim, seconds(0.2));
  assert.ok(ally.move.forced, 'towing in clear air');
  cloud(sim, 15);
  collect(sim, seconds(1));
  assert.equal(ally.move.forced, null);
  assert.ok(ally.pos.z < 12.5, `dragged to z ${ally.pos.z}`);
});

test('glass stops a tow cable although it can be seen through', () => {
  // The pull (7 m) ends short of the pane at z 30, so only the cable line can refuse it.
  const { sim, me } = towSetup(39, 22);
  press(sim, 0, Btn.Tactical);
  const refused = press(sim, 0, Btn.Fire);
  assert.ok(refused.some((e) => e.t === 'abilityFail' && e.reason.includes('line of sight')));
  assert.equal(me.ability.tacticalReadyAt, 0);
});

test('a bank turn that cannot happen leaves the heal and the reload alone', () => {
  const sim = makeSim([{ squad: 0, specialist: 'skiff' }]);
  const me = sim.actor(0)!;
  me.shield = 0;
  press(sim, 0, Btn.Heal);
  assert.ok(press(sim, 0, Btn.Tactical).some((e) => e.t === 'abilityFail' && e.reason === 'Needs momentum'));
  assert.equal(me.heal?.kind, 'pack');
  press(sim, 0, Btn.Heal); // Put the pack away.

  me.weapons[0]!.ammo = 3;
  press(sim, 0, Btn.Reload);
  assert.ok(me.reload);
  press(sim, 0, Btn.Tactical);
  assert.ok(me.reload);
});

test('a bank turn that does happen still interrupts a heal', () => {
  const sim = makeSim([{ squad: 0, specialist: 'skiff', pos: { x: 20, y: 0.01, z: 40 } }]);
  const me = sim.actor(0)!;
  me.shield = 0;
  collect(sim, seconds(1), () => ({ move: [0, 1], held: Btn.Sprint }));
  press(sim, 0, Btn.Heal);
  assert.ok(me.heal);
  me.yaw = Math.PI / 2;
  press(sim, 0, Btn.Tactical);
  assert.ok(me.ability.tacticalReadyAt > sim.time, 'turned');
  assert.equal(me.heal, null);
});

/** Jump with what is held, then ride the arc down and report how far off the estimate was. */
function jumpError(sim: Sim, me: Actor): number {
  const estimate = predictLanding(sim, me);
  assert.ok(estimate, 'an estimate before takeoff');
  const sprint: Ctl = { move: [0, 1], held: Btn.Sprint };
  collect(sim, 1, () => ({ ...sprint, held: Btn.Sprint | Btn.Jump }));
  assert.equal(me.move.grounded, false);
  for (let i = 0; i < seconds(2) && !me.move.grounded; i++) collect(sim, 1, () => sprint);
  return hdistance(estimate, me.pos);
}

test('skiff sees where a fast jump will land while still lining it up', () => {
  const sim = makeSim([{ squad: 0, specialist: 'skiff', pos: { x: 20, y: 0.01, z: 40 } }]);
  const me = sim.actor(0)!;
  assert.equal(predictLanding(sim, me), null, 'nothing to show when slow');
  collect(sim, seconds(1.2), () => ({ move: [0, 1], held: Btn.Sprint }));
  assert.ok(me.move.grounded);
  me.move.recoverUntil = sim.time + 0.4;
  assert.equal(predictLanding(sim, me), null, 'no jump to show while shaking off a fall');
  me.move.recoverUntil = 0;
  me.heal = { kind: 'cell', start: sim.time, end: sim.time + 2 };
  assert.equal(predictLanding(sim, me), null, 'no fast jump while using a consumable');
  me.heal = null;
  const off = jumpError(sim, me);
  assert.ok(off < 0.5, `estimate was ${off.toFixed(2)} m out`);
});

test('the landing estimate includes the push from a ride', () => {
  const sim = makeSim([{ squad: 0, specialist: 'skiff', pos: { x: 20, y: 0.01, z: 40 } }]);
  const me = sim.actor(0)!;
  me.ability.ultimateReadyAt = 0;
  press(sim, 0, Btn.Ultimate);
  press(sim, 0, Btn.Fire);
  collect(sim, seconds(1), () => ({ move: [0, 1], held: Btn.Sprint }));
  assert.equal(me.move.boost?.source, 'gust');
  const off = jumpError(sim, me);
  assert.ok(off < 0.5, `estimate was ${off.toFixed(2)} m out`);
});

test('crosswind lane boosts a sprinting teammate', () => {
  const sim = makeSim([
    { squad: 0, specialist: 'skiff', pos: { x: 20, y: 0.01, z: 40 } },
    { squad: 0, specialist: 'spool', pos: { x: 21, y: 0.01, z: 41 } },
  ]);
  const me = sim.actor(0)!;
  me.ability.ultimateReadyAt = 0;
  press(sim, 0, Btn.Ultimate);
  press(sim, 0, Btn.Fire);
  assert.ok(sim.devices.some((d) => d.kind === 'gust'));
  const ally = sim.actor(1)!;
  ally.pos = { x: 20, y: 0.01, z: 39 };
  ally.prevPos = { ...ally.pos };
  collect(sim, seconds(1.2), (a) => (a.id === 1 ? { move: [0, 1], held: Btn.Sprint } : null));
  assert.equal(ally.move.boost?.source, 'gust');
  assert.ok(hspeed(ally) > 8.5, `speed ${hspeed(ally)}`);
});

test('dry dock restores shields after a quiet spell and stops when destroyed', () => {
  const sim = makeSim([
    { squad: 0, specialist: 'spool', pos: { x: 20, y: 0.01, z: 30 } },
    { squad: 0, specialist: 'skiff', pos: { x: 22, y: 0.01, z: 28 } },
  ]);
  const me = sim.actor(0)!;
  me.ability.ultimateReadyAt = 0;
  me.pitch = -0.5;
  press(sim, 0, Btn.Ultimate);
  press(sim, 0, Btn.Fire);
  const spindle = sim.devices.find((d) => d.kind === 'spindle')!;
  assert.ok(spindle);
  const ally = sim.actor(1)!;
  ally.shield = 0;
  ally.lastHurtAt = sim.time;
  collect(sim, seconds(1.5));
  assert.equal(ally.shield, 0);
  collect(sim, seconds(2));
  assert.ok(ally.shield > 8 && ally.shield < 16, `shield ${ally.shield}`);
  spindle.hp = 0;
  const at = ally.shield;
  collect(sim, seconds(1));
  assert.equal(ally.shield, at);
  assert.equal(sim.devices.length, 0);
});

/** Shield a squadmate regains in a second, standing this far down the z axis from a repair spindle. */
function repaired(spindle: [number, number], allyZ: number, sightCloudZ?: number): number {
  const [x, z] = spindle;
  const sim = makeSim([
    { squad: 0, specialist: 'spool', pos: { x: -20, y: 0.01, z: 40 } },
    { squad: 0, specialist: 'skiff', pos: { x, y: 0.01, z: allyZ } },
  ]);
  sim.devices.push({
    id: sim.id(), kind: 'spindle', owner: 0, squad: 0, pos: { x, y: 0.51, z }, end: null, dir: null, hp: 60,
    born: sim.time, until: sim.time + 30, footprints: [],
  });
  if (sightCloudZ !== undefined) {
    cloud(sim, sightCloudZ);
    sim.clouds[0]!.pos.x = x;
  }
  const ally = sim.actor(1)!;
  ally.shield = 0;
  run(sim, seconds(1));
  return ally.shield;
}

test('dry dock repairs only the squadmates its spindle can see', () => {
  assert.ok(repaired([20, 40], 36) > 7, 'clear air');
  assert.equal(repaired([20, 40], 36, 38), 0, 'a sight cloud between them');
  assert.equal(repaired([30, -3], -7), 0, 'a wall between them');
  assert.ok(repaired([0, 32], 28) > 7, 'a glass pane between them');
});

/** Gauge places a filament across the 6 m gap between two ledges. */
function strungThread(): Sim {
  const sim = makeSim([
    { squad: 0, specialist: 'gauge', pos: { x: -25, y: 0.01, z: -3 } },
    { squad: 1, specialist: 'skiff', pos: { x: -25, y: 0.01, z: -15 }, yaw: Math.PI },
  ]);
  const me = sim.actor(0)!;
  press(sim, 0, Btn.Tactical);
  aimAt(me, { x: -28, y: 0.5, z: -7 });
  press(sim, 0, Btn.Fire);
  assert.ok(me.ability.anchor, 'first anchor placed');
  aimAt(me, { x: -22, y: 0.5, z: -7 });
  press(sim, 0, Btn.Fire);
  assert.ok(sim.devices.some((d) => d.kind === 'thread'), 'thread deployed');
  return sim;
}

test('trip thread warns once when walked through', () => {
  const sim = strungThread();
  const events = collect(sim, seconds(1.6), (a) => (a.id === 1 ? { move: [0, 1], held: Btn.Sprint } : null));
  assert.equal(events.filter((e) => e.t === 'trip').length, 1);
  assert.ok(sim.pings.some((p) => p.kind === 'danger' && p.squad === 0));
});

test('trip thread can be jumped', () => {
  const sim = strungThread();
  const events = collect(sim, seconds(1.6), (a) => {
    if (a.id !== 1) return null;
    const jump = a.pos.z > -9.6 && a.pos.z < -9 ? Btn.Jump : 0;
    return { move: [0, 1], held: Btn.Sprint | jump };
  });
  assert.equal(events.filter((e) => e.t === 'trip').length, 0);
  assert.ok(sim.actor(1)!.pos.z > -6);
});

test('echo yard records loud movement but not crouch walking', () => {
  const sim = makeSim([
    { squad: 0, specialist: 'gauge', pos: { x: 20, y: 0.01, z: 34 } },
    { squad: 1, specialist: 'skiff', pos: { x: 20, y: 0.01, z: 16 }, yaw: Math.PI },
    { squad: 1, specialist: 'spool', pos: { x: 24, y: 0.01, z: 18 }, yaw: Math.PI },
  ]);
  const me = sim.actor(0)!;
  me.ability.ultimateReadyAt = 0;
  me.pitch = -0.14;
  press(sim, 0, Btn.Ultimate);
  press(sim, 0, Btn.Fire);
  assert.ok(sim.devices.filter((d) => d.kind === 'sensor').length >= 2);
  const events = collect(sim, seconds(1), (a) => {
    if (a.id === 1) return { move: [0, 1], held: Btn.Sprint };
    if (a.id === 2) return { move: [0, 1], held: Btn.Crouch };
    return null;
  });
  const prints = events.filter((e) => e.t === 'sensor');
  assert.ok(prints.length > 0);
  assert.ok(prints.every((e) => e.t === 'sensor' && Math.abs(e.pos.x - 24) > 1.5));
});

test('aiming cancels with ADS and keeps the charge; an uncharged ultimate says why', () => {
  const sim = makeSim([{ squad: 0, specialist: 'gauge' }]);
  const me = sim.actor(0)!;
  press(sim, 0, Btn.Tactical);
  assert.equal(me.ability.preview, 'tactical');
  press(sim, 0, Btn.Ads);
  assert.equal(me.ability.preview, null);
  assert.equal(me.ability.tacticalReadyAt, 0);
  const events = press(sim, 0, Btn.Ultimate);
  assert.ok(events.some((e) => e.t === 'abilityFail' && e.reason.includes('recharging')));
});

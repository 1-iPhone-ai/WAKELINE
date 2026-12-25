import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBotDirector } from '../src/ai/director';
import { buildNav, createFollower } from '../src/ai/nav';
import { Squad } from '../src/ai/squad';
import { gift, want } from '../src/ai/trios/gear';
import { DT } from '../src/config/game';
import { WEAPONS } from '../src/config/weapons';
import { clamp, hdistance, vec, wrapAngle } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { newMoveState, newWeapon } from '../src/sim/actor';
import { emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import { scatter } from '../src/sim/items/loot';
import { createTriosRules } from '../src/sim/modes/trios';
import { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { makeSim, seconds } from './helpers';

// ---------------------------------------------------------------- fixture

const DISTRICTS = [['North', 0, -35], ['East', 35, 0], ['South', 0, 35], ['West', -35, 0]] as const;
const ROOFS = [[-25, -25], [25, -25], [-25, 25], [25, 25]] as const;

/** A 120 m square with four districts, four flat-roofed blocks and two launch stations. */
function fixture(): MapDef {
  const b = new MapBuilder('ai-trios-fixture', 'Trios bot fixture', { min: vec(-60, -10, -60), max: vec(60, 40, 60) }, -8);
  b.box(-60, -1, -60, 60, 0, 60, 'salt');
  for (const [x, z] of ROOFS) b.box(x - 6, 0, z - 6, x + 6, 4, z + 6, 'ceramic');
  for (const [name, x, z] of DISTRICTS) {
    b.area(name, x, 0, z, 16);
    for (let i = 0; i < 6; i++) b.loot(x + Math.cos((i * Math.PI) / 3) * 6, 0, z + Math.sin((i * Math.PI) / 3) * 6, name);
    b.crate(x, 0, z, name);
  }
  b.station(-12, 0, 0);
  b.station(12, 0, 0);
  return b.build();
}
/** Shared, so bot navigation is baked once. */
const MAP = fixture();

interface Match {
  sim: Sim;
  bots: ReturnType<typeof createBotDirector>;
  events: GameEvent[];
  /** Run the bots for `ticks`, or until `done`. `still` actors are given no commands. */
  play(ticks: number, still?: (a: Actor) => boolean, done?: () => boolean): void;
}

function match(human: boolean, seed = 7, squads = 2): Match {
  const sim = new Sim(MAP, createTriosRules({ specialist: 'skiff', human, thirdParty: false, squads, drill: false, round: 1, score: [] }), seed);
  const bots = createBotDirector({ difficulty: 'normal', seed });
  const events: GameEvent[] = [];
  return {
    sim,
    bots,
    events,
    play(ticks, still = () => false, done = () => false) {
      for (let t = 0; t < ticks && !done(); t++) {
        const cmds = new Map<number, Command>();
        bots.think(sim, cmds);
        for (const a of sim.actors) if (still(a)) cmds.delete(a.id);
        sim.step(cmds);
        events.push(...sim.events);
      }
    },
  };
}

function place(a: Actor, x: number, z: number): void {
  a.pos = vec(x, 0.01, z);
  a.prevPos = vec(x, 0.01, z);
  a.vel = vec();
  a.move = newMoveState(a.pos);
}

/** Ride out the drop with a second squad that never acts, then park it far off in a corner. */
function landedWithHuman(): Match {
  const m = match(true);
  m.play(seconds(60), (a) => a.human || a.squad !== 0, () => m.sim.actors.every((a) => !a.dive));
  assert.ok(m.sim.actors.every((a) => !a.dive), 'everyone is down');
  m.sim.actors.filter((a) => a.squad === 1).forEach((a, i) => place(a, 56 - i * 2, 56));
  m.sim.actors.filter((a) => a.squad === 0).forEach((a, i) => place(a, -30 + i * 2, 10));
  return m;
}

// ---------------------------------------------------------------- tests

test('bots drop, land and arm themselves through ordinary commands', () => {
  const { sim, events, play } = match(false, 3);
  const armed = new Set<number>();
  play(seconds(60), undefined, () => {
    for (const a of sim.actors) {
      if (!a.dive && a.weapons.some((w) => w && w.id !== 'dart' && w.ammo + a.ammo[WEAPONS[w.id].ammo] > 0)) armed.add(a.id);
    }
    return armed.size === sim.actors.length;
  });
  assert.equal(armed.size, sim.actors.length, 'every bot found a gun with something to fire');
  assert.ok(events.some((e) => e.t === 'pickup'), 'guns were picked up, not granted');
});

test('a bot brings its human squadmate back: fetches the log, holds the station, lets go when hit', () => {
  const m = landedWithHuman();
  const { sim, events } = m;
  const human = sim.actors[0]!;
  const enemy = sim.actors.find((a) => a.squad === 1)!;
  const inert = (a: Actor) => a.human || a.squad !== 0;
  m.play(seconds(2), inert);
  place(human, -20, 6);
  for (let blow = 0; blow < 2; blow++) sim.damage({ victim: human.id, attacker: null, amount: 1000, source: 'zone', part: 'body', pos: human.pos, from: null });
  m.play(1, inert);
  assert.equal(human.life, 'out');
  assert.equal(sim.logs.length, 1, 'their flight log is on the ground');

  const caller = () => sim.actors.find((a) => a.interaction?.kind === 'station');
  m.play(seconds(40), inert, () => !!caller());
  const bot = caller();
  assert.ok(bot, 'a bot took the log to a launch station and started the call');
  assert.equal(sim.logs[0]!.holder, bot.id);

  // Shot at mid-call: it drops the call to deal with it.
  m.play(seconds(1), inert);
  const before = events.length;
  sim.damage({ victim: bot.id, attacker: enemy.id, amount: 20, source: 'latch', part: 'body', pos: bot.pos, from: vec(enemy.pos.x, 1.5, enemy.pos.z) });
  m.play(seconds(1), inert);
  assert.ok(events.slice(before).some((e) => e.t === 'station' && e.phase === 'cancel'), 'the call was abandoned');
  assert.equal(human.life, 'out');

  // Then tries again, and finishes.
  m.play(seconds(40), inert, () => human.life === 'alive');
  assert.equal(human.life, 'alive', 'the player is back');
  assert.ok(human.returned);
  assert.equal(sim.metrics.returns, 1);
  assert.equal(sim.metrics.illegalReturns, 0);
  assert.equal(sim.logs.length, 0);
  assert.ok(events.some((e) => e.t === 'ack' && /flight log|back/.test(e.text)), 'the bot said what it was doing');
});

test('bots caught outside the coming circle are inside it before the front starts to close', () => {
  const m = match(false, 11);
  const { sim } = m;
  const idle = (a: Actor) => a.squad !== 0;
  m.play(seconds(60), idle, () => sim.zone!.shrinkStart !== Infinity && sim.actors.every((a) => !a.dive));
  const z = sim.zone!;
  assert.ok(z.phase === 1 && sim.time < z.shrinkStart, 'the first circle has been announced');
  // As far outside it as the map goes; the other squad is parked well away.
  const sx = z.next.x > 0 ? -1 : 1;
  const sz = z.next.z > 0 ? -1 : 1;
  const squad = sim.actors.filter((a) => a.squad === 0);
  squad.forEach((a, i) => place(a, sx * (56 - i * 2), sz * 56));
  sim.actors.filter((a) => a.squad === 1).forEach((a, i) => place(a, -sx * (56 - i * 2), -sz * 56));
  assert.ok(squad.every((a) => hdistance(a.pos, vec(z.next.x, 0, z.next.z)) > z.next.r + 5), 'they start well outside');

  const start = z.shrinkStart;
  m.play(seconds(start - sim.time), idle);
  for (const a of squad) {
    assert.ok(hdistance(a.pos, vec(z.next.x, 0, z.next.z)) <= z.next.r, `${a.name} is inside`);
    assert.equal(a.health, 100);
  }
});

test('the squad stays with a player outside the coming circle while there is time, and says so when it goes', () => {
  const m = landedWithHuman();
  const { sim, events } = m;
  const human = sim.actors.find((a) => a.squad === 0 && a.human)!;
  const mates = sim.actors.filter((a) => a.squad === 0 && !a.human);
  const idle = (a: Actor) => a.squad !== 0 || a.human;
  sim.actors.filter((a) => a.squad === 1).forEach((a, i) => place(a, 56 - i * 2, -56));
  place(human, -42, -40);
  mates.forEach((a, i) => place(a, -42 + i * 3, -36));
  // Armed already, so that nothing to pick up draws anyone away.
  for (const a of mates) {
    a.weapons = [newWeapon('latch'), newWeapon('bristle')];
    a.ammo = { light: 180, heavy: 0, shells: 0 };
  }
  // The first circle, far from where the squad stands, with plenty of time to reach it.
  Object.assign(sim.zone!, {
    current: { x: 0, z: 0, r: 85 }, from: { x: 0, z: 0, r: 85 }, next: { x: 30, z: 30, r: 15 }, phase: 1,
    shrinkStart: sim.time + 80, shrinkEnd: sim.time + 140,
  });
  m.play(seconds(10), idle);
  for (const a of mates) assert.ok(hdistance(a.pos, human.pos) < 12, `${a.name} stays (${hdistance(a.pos, human.pos).toFixed(0)} m off)`);

  // No time left to wait: they go, the player is told why, and calling them back gets an honest answer.
  Object.assign(sim.zone!, { shrinkStart: sim.time + 15, shrinkEnd: sim.time + 75 });
  const from = events.length;
  const heard = (text: string) => events.slice(from).some((e) => e.t === 'ack' && e.squad === 0 && e.text === text);
  m.play(seconds(7), idle);
  assert.ok(heard("Salt's coming, we have to move"));
  for (const a of mates) assert.ok(hdistance(a.pos, human.pos) > 20, `${a.name} has set off`);

  const call = emptyCommand();
  call.actions.push({ type: 'ping', kind: 'regroup' });
  sim.step(new Map([[human.id, call]]));
  events.push(...sim.events);
  m.play(seconds(2), idle);
  assert.ok(heard("Can't, salt's coming"));
});

test('a bot shoved against a door jamb slides off it even while its goal keeps moving', () => {
  // Bounds as wide as a large map's, so the walking grid is as coarse as it is there.
  const b = new MapBuilder('ai-trios-doorway', 'Doorway fixture', { min: vec(-152, -10, -152), max: vec(152, 20, 152) }, -8);
  b.box(-20, -1, -20, 20, 0, 20, 'salt');
  b.box(-0.6, 0, -20, -0.2, 8, -0.9, 'steel');
  b.box(-0.6, 0, 0.9, -0.2, 8, 20, 'steel');
  const map = b.build();
  // Touching the wall a few centimetres short of the opening, with a squadmate standing so that
  // keeping clear of it cancels the sideways part of the way in.
  const sim = makeSim([{ pos: vec(-0.951, 0, -0.583) }, { pos: vec(-0.851, 0, 0.385) }], {}, undefined, map);
  const me = sim.actors[0]!;
  me.yaw = -Math.PI / 2;
  const follower = createFollower(buildNav(map), { stalls: 0, replans: 0, unexpectedFalls: 0 });
  let face: number | null = null;
  for (let t = 0; t < seconds(4) && me.pos.x < 0.5; t++) {
    // A leader on the move: the goal shifts often enough to force a fresh route every time.
    follower.setDestination(vec(10, 0, Math.floor(sim.time / 0.4) % 2 ? -9 : -11), 1.5);
    const cmd = emptyCommand();
    cmd.dYaw = clamp(wrapAngle((face ?? me.yaw) - me.yaw), -10 * DT, 10 * DT);
    const r = follower.step(sim, me, cmd, { viewYaw: wrapAngle(me.yaw + cmd.dYaw), sprint: true, crouch: false });
    face = r.faceYaw ?? r.travelYaw;
    cmd.released = me.heldButtons & ~cmd.held;
    sim.step(new Map([[me.id, cmd]]));
  }
  assert.ok(me.pos.x >= 0.5, `through the doorway (stopped at ${me.pos.x.toFixed(2)}, ${me.pos.z.toFixed(2)})`);
});

test('a swap is only ever one way, and only what is useless or surplus is given away', () => {
  const { sim } = match(false);
  const [a, b] = sim.actors as [Actor, Actor];
  const guns = ['latch', 'bristle', 'bellows', 'sounder', 'kiln'] as const;
  a.ammo = { light: 90, heavy: 40, shells: 20 };
  for (const held of guns) {
    for (const other of guns) {
      for (const offered of guns) {
        a.weapons = [newWeapon(held), newWeapon(other)];
        const w = want(a, { type: 'weapon', weapon: newWeapon(offered) });
        if (!w) continue;
        const slot = w.slot!;
        const dropped = a.weapons[slot]!;
        a.weapons[slot] = newWeapon(offered);
        assert.equal(want(a, { type: 'weapon', weapon: dropped }), null, `${held}+${other}: ${offered} for ${dropped.id} and back`);
      }
    }
  }
  a.weapons = [newWeapon('latch'), null];
  a.ammo = { light: 90, heavy: 60, shells: 0 };
  b.weapons = [newWeapon('sounder'), null];
  b.ammo = { light: 0, heavy: 0, shells: 0 };
  a.items = { ...a.items, cell: 0, pack: 0, dressing: 0 };
  a.frags = 0;
  a.clouds = 0;
  assert.ok(gift(a, b) !== null, 'heavy rounds are no use to the giver');
  assert.equal(gift(b, a), null, 'and nothing to spare the other way');
});

test('bots close on the middle of the last circle instead of waiting where they are', () => {
  const m = landedWithHuman();
  const { sim } = m;
  const squad = sim.actors.filter((a) => a.squad === 0 && !a.human);
  const human = sim.actors.find((a) => a.squad === 0 && a.human)!;
  const idle = (a: Actor) => a.squad !== 0 || a.human;
  // The final squeeze as the front announces it: well inside a circle that will close to a point.
  squad.forEach((a, i) => place(a, -18, -4 + i * 8));
  place(human, -18, 0);
  const z = sim.zone!;
  Object.assign(z, {
    current: { x: 0, z: 0, r: 45 }, from: { x: 0, z: 0, r: 45 }, next: { x: 8, z: 6, r: 0 },
    shrinkStart: sim.time + 8, shrinkEnd: sim.time + 30,
  });
  const middle = vec(8, 0, 6);
  assert.ok(squad.every((a) => hdistance(a.pos, middle) > 20), 'they start well out from the point');

  m.play(seconds(8), idle);
  for (const a of squad) assert.ok(hdistance(a.pos, middle) < 16, `${a.name} is ${hdistance(a.pos, middle).toFixed(1)} m out`);
  m.play(seconds(19), idle);
  // Nearly shut: standing on the point, or as near as the circle still allows.
  for (const a of squad) assert.ok(hdistance(a.pos, middle) <= 5, `${a.name} is ${hdistance(a.pos, middle).toFixed(1)} m out`);
});

test('a bot squad losing a fight breaks it off; the squad with the player in it fights on', () => {
  for (const human of [false, true]) {
    const m = match(human, 5);
    const { sim, bots } = m;
    m.play(seconds(60), (a) => a.human, () => sim.actors.every((a) => !a.dive));
    assert.ok(sim.actors.every((a) => !a.dive), 'everyone is down');
    const ours = sim.actors.filter((a) => a.squad === 0);
    const theirs = sim.actors.filter((a) => a.squad === 1);
    // Twenty metres apart on open ground, both squads armed.
    ours.forEach((a, i) => place(a, -14 + i * 3, 2));
    theirs.forEach((a, i) => place(a, -14 + i * 3, -18));
    for (const a of sim.actors) {
      a.weapons = [newWeapon('latch'), newWeapon('dart')];
      a.ammo = { light: 90, heavy: 0, shells: 0 };
      a.yaw = a.squad === 0 ? 0 : Math.PI;
    }
    const bot = ours.find((a) => !a.human)!;
    // Badly knocked about: shields gone, most of the health too.
    bot.health = 60;
    bot.shield = 0;
    const from = vec(bot.pos.x, 1.5, -18);
    const start = hdistance(bot.pos, theirs[0]!.pos);
    sim.damage({ victim: bot.id, attacker: theirs[0]!.id, amount: 4, source: 'latch', part: 'body', pos: bot.pos, from });
    let goal = '';
    m.play(seconds(1.5), (a) => a.human || a.squad === 1, () => {
      goal = bots.debug(bot.id)?.goal ?? '';
      return goal === 'disengage';
    });
    if (human) assert.notEqual(goal, 'disengage', 'the player decides when their squad runs');
    else {
      assert.equal(goal, 'disengage', 'a bot squad breaks contact');
      m.play(seconds(4), (a) => a.human || a.squad === 1);
      assert.ok(hdistance(bot.pos, theirs[0]!.pos) > start + 8, `it got away (${hdistance(bot.pos, theirs[0]!.pos).toFixed(1)} m)`);
    }
  }
});

test('a squad does not patrol a district the salt is leaving: it moves to one the circle keeps', () => {
  const m = landedWithHuman();
  const { sim } = m;
  Object.assign(sim.zone!, {
    current: { x: 30, z: 0, r: 30 }, from: { x: 30, z: 0, r: 30 }, next: { x: 30, z: 0, r: 30 }, phase: 1,
    shrinkStart: sim.time + 30, shrinkEnd: sim.time + 60,
  });
  const at = vec(-35, 0, 0);
  const squad = new Squad(0, at, new Rng(3));
  const goal = squad.objectiveFor(sim, at);
  assert.ok(hdistance(goal, vec(35, 0, 0)) <= 16, `into the East district, not onto the rim (${goal.x.toFixed(1)}, ${goal.z.toFixed(1)})`);
});

test('an unarmed bot goes for a gun before anything else lying about', () => {
  const m = match(false, 9);
  const { sim, events } = m;
  m.play(seconds(60), undefined, () => sim.actors.every((a) => !a.dive));
  const squad = sim.actors.filter((a) => a.squad === 0);
  const idle = (a: Actor) => a.squad !== 0 || a !== squad[1];
  sim.actors.filter((a) => a.squad === 1).forEach((a, i) => place(a, 56 - i * 2, 56));
  // A follower with nothing but the Dart, cells a few steps off one way and a gun further the other.
  squad.forEach((a, i) => place(a, i * 2 - 2, 14));
  const bot = squad[1]!;
  bot.weapons = [newWeapon('dart'), null];
  bot.maxShield = 75;
  bot.shield = 0;
  bot.backpack = 6;
  sim.items.length = 0;
  sim.crates.length = 0;
  scatter(sim, vec(-8, 0, 14), [{ type: 'consumable', kind: 'cell', count: 4 }], 0);
  scatter(sim, vec(16, 0, 14), [{ type: 'weapon', weapon: newWeapon('latch') }, { type: 'ammo', ammo: 'light', count: 90 }], 0);
  const taken: string[] = [];
  const before = events.length;
  m.play(seconds(20), idle, () => {
    for (const e of events.slice(before)) if (e.t === 'pickup' && e.actor === bot.id && !taken.includes(e.item.type)) taken.push(e.item.type);
    return taken.includes('weapon');
  });
  assert.equal(taken[0], 'weapon', `first thing taken: ${taken[0] ?? 'nothing'}`);
});

test('a gun a few steps away is taken before an unarmed bot breaks off the fight', () => {
  const m = match(false, 5);
  const { sim, bots, events } = m;
  m.play(seconds(60), undefined, () => sim.actors.every((a) => !a.dive));
  const ours = sim.actors.filter((a) => a.squad === 0);
  const theirs = sim.actors.filter((a) => a.squad === 1);
  ours.forEach((a, i) => place(a, -14 + i * 3, 2));
  theirs.forEach((a, i) => place(a, -14 + i * 3, -18));
  // The squadmates have theirs, so nobody else has a claim on the one on the ground.
  const bot = ours[1]!;
  for (const a of ours) a.weapons = a === bot ? [newWeapon('dart'), null] : [newWeapon('latch'), newWeapon('dart')];
  bot.health = 60;
  bot.shield = 0;
  bot.yaw = 0;
  sim.items.length = 0;
  sim.crates.length = 0;
  scatter(sim, vec(bot.pos.x, 0, 8), [{ type: 'weapon', weapon: newWeapon('latch') }], 0);
  sim.damage({ victim: bot.id, attacker: theirs[0]!.id, amount: 4, source: 'latch', part: 'body', pos: bot.pos, from: vec(bot.pos.x, 1.5, -18) });
  const before = events.length;
  const goals = new Set<string>();
  let got = false;
  // The fight is lost and the bot may start to run before it has made the gun out: it comes back for it.
  m.play(seconds(3), (a) => a !== bot, () => {
    goals.add(bots.debug(bot.id)?.goal ?? '');
    got ||= events.slice(before).some((e) => e.t === 'pickup' && e.actor === bot.id && e.item.type === 'weapon');
    return got;
  });
  assert.ok(got, `still unarmed after: ${[...goals].join(', ')}`);
});

test('with more squads than districts they share them out and make for different spots', () => {
  const { sim, play } = match(false, 2, 8);
  play(seconds(60), undefined, () => sim.actors.every((a) => !a.dive));
  const leaders = sim.actors.filter((a) => a.id % 3 === 0);
  assert.equal(leaders.length, 8);
  const by = new Map<string, Actor[]>();
  for (const a of leaders) {
    const d = [...sim.map.areas].sort((p, q) => hdistance(a.pos, p.center) - hdistance(a.pos, q.center))[0]!.name;
    by.set(d, [...(by.get(d) ?? []), a]);
  }
  const sizes = [...by.values()].map((v) => v.length);
  assert.equal(sizes.length, DISTRICTS.length, 'no district left empty');
  // Two each, but for the odd squad that goes where it likes.
  assert.ok(Math.max(...sizes) <= 3, `none mobbed: ${sizes.join('/')}`);
  for (const [name, list] of by) {
    for (const a of list) for (const b of list) {
      if (a.id < b.id) assert.ok(hdistance(a.pos, b.pos) > 2.5, `${name}: squads made for different spots`);
    }
  }
});

test('a district is sure of more guns when more squads could be sharing it', () => {
  const floorGuns = (squads: number): number[] => {
    const { sim, play } = match(false, 4, squads);
    play(1);
    return DISTRICTS.map(([, x, z]) => sim.items.filter((i) => i.item.type === 'weapon' && hdistance(i.pos, vec(x, 0, z)) < 10).length);
  };
  for (const n of floorGuns(10)) assert.ok(n >= 8, `ten squads: ${n} guns on the ground`);
});

test('after a squad is out, one that has had no sign of anyone for a while still moves on; one that has stays', () => {
  const m = match(false, 11, 6);
  const { sim } = m;
  // One squad gone, five still in: more than the last-circle hunt waits for.
  sim.outSquads.add(5);
  const home = DISTRICTS[3];
  const at = vec(home[1], 0, home[2]);
  /** Whether the leader is ever sent out of its own district, over twenty chances to move. */
  const movesOn = (quietFor: number): boolean => {
    const squad = new Squad(0, at, new Rng(3));
    for (let i = 0; i < 20; i++) {
      sim.time = 100 + i * 111;
      squad.signAt = sim.time - quietFor;
      if (hdistance(squad.objectiveFor(sim, at), at) > 16) return true;
    }
    return false;
  };
  assert.equal(movesOn(5), false, 'someone was about a moment ago');
  assert.equal(movesOn(90), true, 'nobody about for a minute and a half');
});

// ---------------------------------------------------------------- not dithering

/** Ride out the drop, the second squad never acting, then park it far off in a corner. */
function landedBots(seed: number): Match {
  const m = match(false, seed);
  m.play(seconds(60), (a) => a.squad !== 0, () => m.sim.actors.every((a) => !a.dive));
  assert.ok(m.sim.actors.every((a) => !a.dive), 'everyone is down');
  m.sim.actors.filter((a) => a.squad === 1).forEach((a, i) => place(a, 56 - i * 2, 56));
  return m;
}

/** How often each of `who` changes its goal over `ticks`, with `still` given no commands. */
function changesOfMind(m: Match, who: readonly Actor[], ticks: number, still: (a: Actor) => boolean): number[] {
  const last = who.map((a) => m.bots.debug(a.id)!.goal);
  const count = who.map(() => 0);
  for (let t = 0; t < ticks; t++) {
    m.play(1, still);
    who.forEach((a, i) => {
      const goal = m.bots.debug(a.id)!.goal;
      if (goal === last[i]) return;
      last[i] = goal;
      count[i]!++;
    });
  }
  return count;
}

test('going in to the coming circle, a bot does not pace to and fro at its edge over what lies there', () => {
  const m = landedBots(7);
  const { sim } = m;
  const squad = sim.actors.filter((a) => a.squad === 0);
  // The front is on the move and the circle it closes on ends at x = 0, the squad just outside it.
  Object.assign(sim.zone!, {
    current: { x: 0, z: 0, r: 80 }, from: { x: 0, z: 0, r: 80 }, next: { x: -20, z: 0, r: 20 }, phase: 2,
    shrinkStart: sim.time - 1, shrinkEnd: sim.time + 200,
  });
  sim.items.length = 0;
  squad.forEach((a, i) => {
    place(a, 3, -4 + i * 4);
    a.yaw = Math.PI / 2;
    a.items = { cell: 0, pack: 0, dressing: 0 };
    // Something for each to want, a hand's breadth inside the edge.
    scatter(sim, vec(-0.2, 0, -4 + i * 4), [{ type: 'consumable', kind: 'dressing', count: 2 }], 0);
  });
  const changes = changesOfMind(m, squad, seconds(8), (a) => a.squad !== 0);
  assert.ok(Math.max(...changes) <= 5, `changes of mind in eight seconds: ${changes.join(', ')}`);
});

test('a bot breaking off a fight carries it through instead of turning about at the edge of it', () => {
  const m = landedBots(5);
  const { sim } = m;
  const ours = sim.actors.filter((a) => a.squad === 0);
  const theirs = sim.actors.filter((a) => a.squad === 1);
  // One of ours is down, and the others stand just within reach of the two who did it.
  const down = ours[0]!;
  // The other one goes to pick them up; this one is left looking at the odds.
  const bot = ours[2]!;
  place(down, -30, 30);
  ours.slice(1).forEach((a, i) => place(a, -20 + i * 3, 30));
  theirs.forEach((a, i) => place(a, -20 + i * 3, -23));
  for (const a of sim.actors) {
    a.weapons = [newWeapon('latch'), newWeapon('dart')];
    a.ammo = { light: 90, heavy: 0, shells: 0 };
    a.yaw = a.squad === 0 ? 0 : Math.PI;
    a.health = 100;
  }
  sim.damage({ victim: down.id, attacker: theirs[0]!.id, amount: 400, source: 'latch', part: 'body', pos: down.pos, from: theirs[0]!.pos });
  m.play(seconds(2), (a) => a.squad === 1, () => m.bots.debug(bot.id)!.goal === 'disengage');
  assert.equal(m.bots.debug(bot.id)!.goal, 'disengage');
  const [changes] = changesOfMind(m, [bot], seconds(4.5), (a) => a.squad === 1);
  assert.equal(changes, 0, `changes of mind while getting away: ${changes}`);
});

test('a fight close by is not dropped because somebody too far off to bother with is in plain view', () => {
  const m = landedBots(9);
  const { sim } = m;
  const bot = sim.actors.find((a) => a.squad === 0)!;
  const [near, far] = sim.actors.filter((a) => a.squad === 1) as [Actor, Actor];
  sim.actors.filter((a) => a.squad === 0 && a !== bot).forEach((a, i) => place(a, -50 + i * 2, -50));
  sim.actors.filter((a) => a.squad === 1).forEach((a, i) => place(a, 56 - i * 2, -56));
  place(bot, -30, 8);
  place(near, -20, 8);
  place(far, 30, 8);
  bot.yaw = -Math.PI / 2;
  bot.weapons = [newWeapon('latch'), null];
  Object.assign(bot, { ammo: { light: 90, heavy: 0, shells: 0 }, lastHurtAt: -100 });
  const still = (a: Actor) => a !== bot;
  m.play(seconds(2), still, () => m.bots.debug(bot.id)!.goal === 'engage');
  assert.equal(m.bots.debug(bot.id)!.goal, 'engage');
  // The near one ducks behind the block; the far one, 60 m off, is still to be seen.
  place(near, -25, 36);
  m.play(seconds(0.7), still);
  assert.equal(m.bots.debug(bot.id)!.goal, 'engage');
});

test('hiding from someone seen a moment ago is not called off as they pass out of sight', () => {
  const m = landedBots(9);
  const { sim } = m;
  const bot = sim.actors.find((a) => a.squad === 0)!;
  const enemy = sim.actors.find((a) => a.squad === 1)!;
  sim.actors.filter((a) => a.squad === 0 && a !== bot).forEach((a, i) => place(a, -50 + i * 2, -50));
  place(bot, 16, 8);
  place(enemy, 36, 8);
  bot.yaw = -Math.PI / 2;
  Object.assign(bot, { health: 35, shield: 0, lastHurtAt: -100, items: { cell: 0, pack: 0, dressing: 0 } });
  const still = (a: Actor) => a !== bot;
  m.play(seconds(2), still, () => m.bots.debug(bot.id)!.goal === 'survive');
  assert.equal(m.bots.debug(bot.id)!.goal, 'survive');
  // Round behind the block, where no line reaches them.
  place(enemy, 25, 36);
  m.play(seconds(0.7), still);
  assert.equal(m.bots.debug(bot.id)!.goal, 'survive');
});


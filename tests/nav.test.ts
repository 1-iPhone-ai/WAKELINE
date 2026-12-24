import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNav, createFollower, pathLength } from '../src/ai/nav';
import type { NavMesh, NavStats, Waypoint } from '../src/ai/nav';
import { DT } from '../src/config/game';
import { clamp, hdistance, vec, wrapAngle } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { testMap } from '../src/maps/testmap';
import { emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import type { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import { Flag, SOLID_ALL } from '../src/world/brush';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { makeSim, seconds } from './helpers';

const map = testMap();
const nav = buildNav(map);

const noStats = (): NavStats => ({ stalls: 0, replans: 0, unexpectedFalls: 0 });
const uses = (path: Waypoint[] | null, action: Waypoint['action']) => !!path?.some((w) => w.action === action);

/** A minimal bot: turns toward what the follower asks for and feeds the command to the sim. */
function walker(sim: Sim, actor: Actor, goal: Vec3, opts: { sprint?: boolean; turn?: number; stop?: number } = {}) {
  const stats = noStats();
  const follower = createFollower(buildNav(sim.map), stats);
  follower.setDestination(goal, opts.stop ?? 0.5);
  let face: number | null = null;
  const used = new Set<string>();
  let stalled = false;
  const command = (): { cmd: Command; arrived: boolean } => {
    const cmd = emptyCommand();
    const turn = (opts.turn ?? 10) * DT;
    cmd.dYaw = clamp(wrapAngle((face ?? actor.yaw) - actor.yaw), -turn, turn);
    const r = follower.step(sim, actor, cmd, { viewYaw: wrapAngle(actor.yaw + cmd.dYaw), sprint: opts.sprint ?? true, crouch: false });
    face = r.faceYaw ?? r.travelYaw;
    stalled ||= r.stalled;
    const next = follower.path()[0];
    if (next) used.add(next.action);
    cmd.released = actor.heldButtons & ~cmd.held;
    return { cmd, arrived: r.arrived };
  };
  return { follower, stats, used, command, wasStalled: () => stalled };
}

/** Drive one actor until it arrives; returns the time taken or null. */
function drive(sim: Sim, goal: Vec3, limit: number, opts: { sprint?: boolean; turn?: number; stop?: number } = {}) {
  const actor = sim.actors[0]!;
  const bot = walker(sim, actor, goal, opts);
  for (let t = 0; t < seconds(limit); t++) {
    const { cmd, arrived } = bot.command();
    if (arrived) return { time: t * DT, actor, ...bot };
    sim.step(new Map([[actor.id, cmd]]));
  }
  return { time: null, actor, ...bot };
}

const simAt = (p: Vec3, on: MapDef = map) => makeSim([{ pos: vec(p.x, p.y + 0.01, p.z) }], {}, undefined, on);

test('the graph is baked once per map and keeps separate floor levels', () => {
  assert.equal(buildNav(map), nav);
  assert.ok(nav.nodeCount > 10_000);
  const top = nav.nearest(vec(10, 1.5, 16))!;
  assert.ok(Math.abs(top.y - 1.5) < 0.05, `platform ${top.y}`);
  const ledge = nav.nearest(vec(-20, 1.9, -7))!;
  assert.ok(Math.abs(ledge.y - 1.9) < 0.05, `ledge ${ledge.y}`);
  // No room to stand or crouch under the low ceiling: nothing on top of that ledge.
  const squeezed = nav.nearest(vec(-30, 1.9, -7))!;
  assert.ok(squeezed.y < 1 || hdistance(squeezed, vec(-30, 0, -7)) > 1.5);
});

test('routes go round walls and use stairs, ramp, jump, slide, mantle, drop and cable', () => {
  const wall = nav.findPath(vec(30, 0, -2), vec(30, 0, -8))!;
  assert.ok(wall.some((w) => w.pos.x < 27.8 || w.pos.x > 32.2), 'goes past an end of the wall');
  assert.ok(pathLength(vec(30, 0, -2), wall) > 7);
  for (const w of wall) assert.equal(w.action, 'walk');

  const stairs = nav.findPath(vec(10, 0, 6), vec(10, 1.5, 16))!;
  assert.ok(stairs.every((w) => w.action === 'walk'));
  assert.ok(Math.abs(stairs.at(-1)!.pos.y - 1.5) < 0.05);
  const ramp = nav.findPath(vec(-10, 0, 6), vec(-10, 2, 20))!;
  assert.ok(ramp.every((w) => w.action === 'walk'));
  assert.ok(Math.abs(ramp.at(-1)!.pos.y - 2) < 0.05);

  const gap = nav.findPath(vec(0, 0, -10), vec(0, 0, -30))!;
  assert.ok(uses(gap, 'jump'), 'jumps the drainage gap');
  assert.ok(uses(nav.findPath(vec(20, 0, -7), vec(20, 0, -13)), 'slide'), 'goes under the pipe');
  assert.ok(uses(nav.findPath(vec(-20, 0, -3), vec(-20, 1.9, -7)), 'mantle'), 'mantles the ledge');
  assert.ok(uses(nav.findPath(vec(0, 0, -10), vec(0, -3, -22)), 'drop'), 'drops into the channel');
  for (const [from, to] of [[vec(-40, 0, 19), vec(-40, 0, -14)], [vec(-40, 0, -12), vec(-40, 0, 22)]] as const) {
    const ride = nav.findPath(from, to)!;
    assert.equal(ride.find((w) => w.action === 'cable')?.ref, 0, 'rides the cable');
  }
});

test('no route out of the drainage channel, and walkOnly stays on foot', () => {
  assert.equal(nav.findPath(vec(0, -3, -22), vec(0, 0, -10)), null);
  assert.equal(nav.reachable(vec(0, -3, -22), vec(0, 0, -10)), false);
  assert.equal(nav.reachable(vec(0, 0, -10), vec(0, -3, -22)), true);
  assert.equal(nav.findPath(vec(0, 0, -10), vec(0, 0, -30), undefined, { walkOnly: true }), null);
});

test('avoid() moves the route to the safer side', () => {
  const from = vec(30, 0, -2);
  const to = vec(30, 0, -8);
  const right = nav.findPath(from, to, (p) => (p.x < 30 ? 5 : 0))!;
  const left = nav.findPath(from, to, (p) => (p.x > 30 ? 5 : 0))!;
  assert.ok(right.some((w) => w.pos.x > 32), 'keeps east of the wall');
  assert.ok(left.some((w) => w.pos.x < 28), 'keeps west of the wall');
  assert.equal(nav.findPath(from, to, (p) => (p.z < -5 ? Infinity : 0)), null, 'Infinity blocks');
});

const CASES: [string, Vec3, Vec3, number, string?][] = [
  ['round the thin wall', vec(30, 0, -2), vec(30, 0, -8), 3],
  ['up the stairs', vec(10, 0, 6), vec(10, 1.5, 16), 4],
  ['up the ramp', vec(-10, 0, 6), vec(-10, 2, 20), 4],
  ['over the drainage gap', vec(0, 0, -10), vec(0, 0, -30), 6, 'jump'],
  ['back over the gap', vec(0, 0, -30), vec(0, 0, -10), 6, 'jump'],
  ['under the pipe', vec(20, 0, -7), vec(20, 0, -13), 3, 'slide'],
  ['up the 1.9 m ledge', vec(-20, 0, -3), vec(-20, 1.9, -7), 3, 'mantle'],
  ['down off the ledge', vec(-20, 1.9, -7), vec(-20, 0, -3), 3, 'drop'],
  ['along the cable', vec(-40, 0, 19), vec(-40, 0, -14), 6, 'cable'],
  ['back along the cable', vec(-40, 0, -12), vec(-40, 0, 22), 7, 'cable'],
  ['down into the channel', vec(0, 0, -10), vec(0, -3, -22), 4, 'drop'],
  ['across the whole map', vec(-45, 0, 45), vec(45, 0, -45), 26, 'jump'],
];

test('a follower walks a sim actor to each goal', () => {
  for (const turn of [5, 14]) {
    for (const [name, from, goal, limit, action] of CASES) {
      const r = drive(simAt(from), goal, limit, { turn });
      assert.ok(r.time !== null, `${name} (turn ${turn}): stopped at ${JSON.stringify(r.actor.pos)}`);
      assert.ok(hdistance(r.actor.pos, goal) < 0.6 && Math.abs(r.actor.pos.y - goal.y) < 0.3, name);
      if (action) assert.ok(r.used.has(action), `${name}: used ${[...r.used]}`);
      assert.deepEqual(r.stats, noStats(), name);
    }
  }
  // Without the sprint option the follower still sprints for the jump itself.
  assert.ok(drive(simAt(vec(0, 0, -10)), vec(0, 0, -30), 8, { sprint: false }).time !== null, 'gap without sprint');
});

test('a jump waits while the caller looks elsewhere', () => {
  const sim = simAt(vec(0, 0, -10));
  const actor = sim.actors[0]!;
  actor.yaw = Math.PI;
  const stats = noStats();
  const follower = createFollower(nav, stats);
  follower.setDestination(vec(0, 0, -30), 0.5);
  for (let t = 0; t < seconds(2.8); t++) {
    const cmd = emptyCommand();
    const r = follower.step(sim, actor, cmd, { viewYaw: actor.yaw, sprint: true, crouch: false });
    assert.equal(r.stalled, false);
    sim.step(new Map([[actor.id, cmd]]));
  }
  assert.ok(actor.pos.y > -0.1 && actor.pos.z > -20.5, `held back at ${actor.pos.z}`);
  assert.deepEqual(stats, noStats());
  // Now free to turn: it goes.
  const bot = walker(sim, actor, vec(0, 0, -30));
  let arrived = false;
  for (let t = 0; t < seconds(6) && !arrived; t++) {
    const next = bot.command();
    arrived = next.arrived;
    sim.step(new Map([[actor.id, next.cmd]]));
  }
  assert.ok(arrived, `stopped at ${JSON.stringify(actor.pos)}`);
});

test('bots sent to the same spot settle there without reporting stalls', () => {
  const sim = makeSim([...Array(5).keys()].map((i) => ({ pos: vec(-8 + i * 4, 0.01, 40), squad: 0 })), {}, undefined, map);
  const goal = vec(0, 0, 30);
  const bots = sim.actors.map((a) => walker(sim, a, goal));
  const done = new Set<number>();
  for (let t = 0; t < seconds(10); t++) {
    const cmds = new Map<number, Command>();
    sim.actors.forEach((a, i) => {
      const { cmd, arrived } = bots[i]!.command();
      if (arrived) done.add(a.id);
      cmds.set(a.id, cmd);
    });
    sim.step(cmds);
  }
  assert.equal(done.size, 5);
  for (const a of sim.actors) assert.ok(hdistance(a.pos, goal) < 2.5);
  assert.deepEqual(bots.map((b) => b.stats.stalls), [0, 0, 0, 0, 0]);
});

/** Two floors over a pit with one bridge, a door in a long wall, and a block with a climb link. */
function yard(): MapDef {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-20, -10, -20), max: vec(20, 12, 20) });
  // Slick pit walls: nobody climbs back out.
  const slick = SOLID_ALL | Flag.NoMantle;
  b.box(-20, -7, 3, 20, 0, 20, 'salt', slick);
  b.box(-20, -7, -20, 20, 0, -3, 'salt', slick);
  b.box(-20, -7, -3, 20, -6, 3, 'dark');
  b.box(8, -0.25, -3, 10, 0, 3, 'deck');
  b.box(-20, 0, 9.9, -0.7, 3, 10.1, 'ceramic');
  b.box(0.7, 0, 9.9, 20, 3, 10.1, 'ceramic');
  b.box(-0.7, 2.4, 9.9, 0.7, 3, 10.1, 'ceramic');
  b.door(0, 0, 10, 1.4, 2.4, 'x');
  // 3 m: too high to mantle from the ground, so only the authored link gets up there.
  b.box(-3, 0, -14, 3, 3, -10, 'concrete');
  b.link(vec(0, 0.01, -9.4), vec(0, 3.01, -10.7), 'mantle');
  return b.build();
}

test('closed doors are opened on the way, also by several bots at once', () => {
  const on = yard();
  const solo = drive(simAt(vec(5, 0, 15), on), vec(-5, 0, 6), 8);
  assert.ok(solo.time !== null, `stopped at ${JSON.stringify(solo.actor.pos)}`);
  assert.ok(solo.used.has('door'));
  assert.equal(solo.stats.stalls, 0);

  const sim = makeSim([0, 1, 2, 3, 4, 5].map((i) => ({ pos: vec(-3 + i * 1.2, 0.01, 14), squad: 0 })), {}, undefined, on);
  const bots = sim.actors.map((a, i) => walker(sim, a, vec(-3 + (5 - i) * 1.2, 0, 6), { stop: 0.7 }));
  const done = new Set<number>();
  for (let t = 0; t < seconds(14) && done.size < 6; t++) {
    const cmds = new Map<number, Command>();
    sim.actors.forEach((a, i) => {
      const { cmd, arrived } = bots[i]!.command();
      if (arrived) done.add(a.id);
      cmds.set(a.id, cmd);
    });
    sim.step(cmds);
  }
  assert.equal(done.size, 6, 'all six get through the doorway');
});

test('authored links are used', () => {
  const on = yard();
  const path = buildNav(on).findPath(vec(5, 0, -8), vec(0, 3, -12))!;
  assert.ok(uses(path, 'mantle'));
  const r = drive(simAt(vec(5, 0, -8), on), vec(0, 3, -12), 8);
  assert.ok(r.time !== null, `stopped at ${JSON.stringify(r.actor.pos)}`);
});

test('a blocked route is detected: stall, replan, then give up', () => {
  const sim = simAt(vec(0, 0, 44));
  // A wall the graph does not know about.
  const wall = new MapBuilder('w', 'w', { min: vec(0, 0, 0), max: vec(1, 1, 1) }).box(-60, 0, 36, 60, 4, 36.4, 'steel');
  sim.world.add(wall);
  const actor = sim.actors[0]!;
  const bot = walker(sim, actor, vec(0, 0, 32));
  let gaveUp = false;
  for (let t = 0; t < seconds(14) && !gaveUp; t++) {
    sim.step(new Map([[actor.id, bot.command().cmd]]));
    gaveUp = bot.stats.stalls >= 3 && bot.follower.path().length === 0;
  }
  assert.ok(bot.wasStalled());
  assert.ok(gaveUp, `stalls ${bot.stats.stalls}`);
  assert.equal(bot.stats.stalls, 3);
  assert.equal(bot.stats.replans, 2);
});

test('an unexpected fall is counted', () => {
  const on = yard();
  const sim = simAt(vec(9, 0, 7), on);
  const actor = sim.actors[0]!;
  const bot = walker(sim, actor, vec(9, 0, -7));
  const bridge = on.brushes.findIndex((b) => b.mat === 'deck');
  for (let t = 0; t < seconds(5); t++) {
    // Gone while there is still too far to go to grab the other side.
    if (actor.pos.z < 2.2) sim.world.setEnabled(bridge, false);
    sim.step(new Map([[actor.id, bot.command().cmd]]));
  }
  assert.ok(actor.pos.y < -5, 'fell into the pit');
  assert.equal(bot.stats.unexpectedFalls, 1);
});

test('one search budget per tick is shared by all followers', () => {
  const sim = makeSim([...Array(12).keys()].map((i) => ({ pos: vec(-22 + i * 4, 0.01, 40) })), {}, undefined, map);
  const bots = sim.actors.map((a) => walker(sim, a, vec(a.pos.x, 0, 24)));
  const planned = () => bots.filter((b) => b.follower.path().length > 0).length;
  const cmds = new Map(sim.actors.map((a, i) => [a.id, bots[i]!.command().cmd]));
  assert.ok(planned() >= 1 && planned() <= 3, `first tick planned ${planned()}`);
  sim.step(cmds);
  for (let t = 0; t < 10; t++) sim.step(new Map(sim.actors.map((a, i) => [a.id, bots[i]!.command().cmd])));
  assert.equal(planned(), 12);
});

test('breakwater: every spawn and area connects, and followers make the trips', () => {
  const bw = buildBreakwaterMap();
  const mesh: NavMesh = buildNav(bw);
  const places: [string, Vec3][] = [];
  for (const [group, list] of Object.entries(bw.spawns)) list.forEach((s, i) => places.push([`${group}${i}`, s.pos]));
  // Some area centres are inside machinery: use the closest walkable point.
  for (const a of bw.areas) places.push([a.name, mesh.nearest(a.center)!]);
  for (const [an, a] of places) {
    for (const [bn, b] of places) assert.ok(an === bn || mesh.findPath(a, b), `${an} -> ${bn}`);
  }
  const at = (name: string) => places.find((p) => p[0] === name)![1];
  const trips: [string, string][] = [
    ['a0', 'b0'], ['b0', 'Winch'], ['third0', 'Control Room'], ['a1', 'Cable Basin'], ['West Mast', 'East Mast'],
    ['Drainage Gap', 'Service Tunnel'], ['Upper Walkway', 'East Yard'], ['drillAllies1', 'drillEnemies0'],
    ['Control Room', 'drillEnemies1'], ['East Channel', 'Rear Catwalk'], ['West Yard', 'Intake Head'], ['b2', 'West Channel'],
  ];
  for (const [from, to] of trips) {
    const start = at(from);
    const limit = pathLength(start, mesh.findPath(start, at(to))!) / 4 + 6;
    const r = drive(simAt(start, bw), at(to), limit, { stop: 1.2 });
    assert.ok(r.time !== null, `${from} -> ${to}: stopped at ${JSON.stringify(r.actor.pos)}`);
    assert.equal(r.stats.unexpectedFalls, 0, `${from} -> ${to}`);
  }
});

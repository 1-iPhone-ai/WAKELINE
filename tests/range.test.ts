import test from 'node:test';
import assert from 'node:assert/strict';
import { DT } from '../src/config/game';
import { MOVE, VITALS } from '../src/config/tuning';
import { WEAPONS } from '../src/config/weapons';
import { pitchFromDir, sub, vec, wrapAngle, yawFromDir } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { buildRangeMap } from '../src/maps/range';
import {
  CABLE, COURSE, DRAIN, DRAIN_PAD, FIRING_X, LANE, PIPE, RACKS, RAMP, SPAWN, TERMINAL,
} from '../src/maps/range/layout';
import { eyePos, magazineSize, newMoveState } from '../src/sim/actor';
import { chestPos } from '../src/sim/combat/hitbox';
import { Btn, emptyCommand } from '../src/sim/commands';
import { createRangeRules, DEMO_ID, FIRST_TARGET_ID, PLAYER_ID } from '../src/sim/modes/range';
import { Sim } from '../src/sim/sim';
import type { SimOptions } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';

const HALF = Math.PI / 2;
const seconds = (s: number): number => Math.round(s / DT);
const hspeed = (a: Actor): number => Math.hypot(a.vel.x, a.vel.z);

function range(opts: Partial<SimOptions> = {}) {
  const rules = createRangeRules({ specialist: 'skiff', human: true, thirdParty: false, squads: 1, drill: false, round: 1, score: [] });
  const sim = new Sim(buildRangeMap(), rules, 11, opts);
  return { sim, rules, player: sim.actor(PLAYER_ID)! };
}

interface Input {
  /** Forward axis, -1..1. */
  fwd?: number;
  held?: number;
  tap?: number;
  /** Point the crosshair (including recoil) at this world position. */
  aim?: Vec3;
  /** Turn to this yaw with a level view. */
  face?: number;
}

/** One tick of player input, delivered as a command exactly like a real device. */
function step(sim: Sim, a: Actor, input: Input = {}): void {
  const c = emptyCommand();
  c.moveY = input.fwd ?? 0;
  c.held = (input.held ?? 0) | (input.tap ?? 0);
  c.pressed = (input.tap ?? 0) | (c.held & ~a.heldButtons);
  c.released = a.heldButtons & ~c.held;
  if (input.aim) {
    const d = sub(input.aim, eyePos(a));
    c.dYaw = wrapAngle(yawFromDir(d) - a.yaw - a.recoilYaw);
    c.dPitch = pitchFromDir(d) - a.pitch - a.recoilPitch;
  } else if (input.face !== undefined) {
    c.dYaw = wrapAngle(input.face - a.yaw);
    c.dPitch = -a.pitch;
  }
  sim.step(new Map([[a.id, c]]));
}

function idle(sim: Sim, a: Actor, time: number): void {
  for (let i = 0; i < seconds(time); i++) step(sim, a);
}

/** Move an actor to a spot (test setup only). */
function place(a: Actor, pos: Vec3, yaw: number): void {
  Object.assign(a.pos, pos);
  Object.assign(a.prevPos, pos);
  a.move = newMoveState(pos);
  a.yaw = yaw;
}

const toward = (a: Actor, x: number, z: number): number => Math.atan2(-(x - a.pos.x), -(z - a.pos.z));

function walkTo(sim: Sim, a: Actor, x: number, z: number, held = 0): void {
  for (let i = 0; i < seconds(12); i++) {
    if (Math.hypot(x - a.pos.x, z - a.pos.z) < 0.6) return;
    step(sim, a, { fwd: 1, held, face: toward(a, x, z) });
  }
  assert.fail(`never reached ${x}, ${z}; stuck at ${a.pos.x.toFixed(1)}, ${a.pos.y.toFixed(1)}, ${a.pos.z.toFixed(1)}`);
}

/** Lead a moving target and hold the trigger until it drops. Returns the seconds it took. */
function shootDown(sim: Sim, a: Actor, id: number): number {
  const target = sim.actor(id)!;
  const start = sim.time;
  while (target.life === 'alive') {
    assert.ok(sim.time - start < 8, `${target.name} still standing (${target.health + target.shield} left)`);
    const gun = a.weapons[a.active]!;
    const aim = chestPos(target);
    const flight = Math.hypot(aim.x - a.pos.x, aim.z - a.pos.z) / WEAPONS[gun.id].speed;
    aim.x += target.vel.x * flight;
    aim.z += target.vel.z * flight;
    const reload = gun.ammo === 0 && !a.reload;
    step(sim, a, { aim, held: gun.ammo > 0 ? Btn.Ads | Btn.Fire : 0, tap: reload ? Btn.Reload : 0 });
  }
  return sim.time - start;
}

test('the intake course runs from the start pad to the finish gate', (t) => {
  const { sim, rules, player } = range();
  const course = rules.state.course;
  assert.equal(player.holstered, true);
  assert.equal(course.phase, 'ready');

  // Sprint off the pad, slide down the ramp and stay down under the pipe.
  let rampSpeed = 0;
  let underPipe = false;
  while (player.pos.z > COURSE.pipeZ - 0.5) {
    assert.ok(sim.time < 10, 'never got past the pipe');
    const slide = player.pos.z < RAMP.z1 - 6;
    step(sim, player, { fwd: 1, held: Btn.Sprint | (slide ? Btn.Crouch : 0) });
    if (player.move.sliding && player.pos.z > RAMP.z0) rampSpeed = Math.max(rampSpeed, hspeed(player));
    if (Math.abs(player.pos.z - PIPE.z) < 0.3) underPipe = player.move.crouched;
  }
  assert.ok(underPipe, 'passed the pipe crouched');
  assert.ok(rampSpeed > MOVE.holsteredSprintSpeed + 1, `downhill slide speed ${rampSpeed}`);
  assert.equal(course.phase, 'running');
  assert.equal(course.checkpoint, 1);

  // Sprint and jump the drain.
  let jumped = false;
  while (!(jumped && player.move.grounded && player.pos.z < DRAIN.z0)) {
    assert.ok(sim.time < 14 && player.pos.y > -1, 'fell into the drain');
    const tap = !jumped && player.pos.z <= DRAIN.z1 + 0.3 ? Btn.Jump : 0;
    if (tap) jumped = true;
    step(sim, player, { fwd: 1, held: Btn.Sprint, tap });
  }

  // Draw and drop the three moving targets, then run through the gate.
  while (player.pos.z > -20) step(sim, player, { fwd: 1 });
  step(sim, player, { tap: Btn.Ads });
  assert.equal(player.holstered, false);
  assert.equal(course.checkpoint, 2);
  for (const target of sim.actors.filter((a) => a.name.startsWith('Course target'))) shootDown(sim, player, target.id);
  assert.equal(course.downed.size, 3);
  walkTo(sim, player, 0, COURSE.finishZ - 1.5, Btn.Sprint);

  assert.equal(course.phase, 'finished');
  assert.equal(course.penalty, 0);
  assert.ok(course.time! > 5 && course.time! < 30, `time ${course.time}`);
  assert.equal(course.best, course.time);
  assert.match(rules.hud!(sim, PLAYER_ID).lines[0]!, /^Course: \d+\.\d\d s/);
  t.diagnostic(`course ${course.time!.toFixed(2)} s, peak downhill slide ${rampSpeed.toFixed(1)} m/s`);
});

test('the plain route reaches the finish gate by walking only', (t) => {
  const { sim, rules, player } = range();
  for (const [x, z] of [[6.5, 30.5], [12.3, 30.5], [10.5, 26], [7, 20], [7, -12], [7, COURSE.finishZ - 1]] as const) {
    walkTo(sim, player, x, z);
  }
  assert.equal(rules.state.course.phase, 'finished');
  // Targets left standing cost time instead of blocking the finish.
  assert.equal(rules.state.course.penalty, 3 * COURSE.penalty);
  assert.equal(player.health + player.shield, VITALS.health + player.maxShield);
  t.diagnostic(`walked in ${rules.state.course.time!.toFixed(2)} s`);
});

test('a missed drain jump lands in the channel and walks out by either stair', () => {
  for (const way of [HALF, -HALF]) {
    const { sim, player } = range();
    place(player, vec(0, 0.01, -2), 0);
    const vitals = player.health + player.shield;
    // Jogging is not fast enough to clear it.
    let jumped = false;
    for (let i = 0; i < seconds(2.5); i++) {
      const tap = !jumped && player.pos.z <= DRAIN.z1 + 0.3 ? Btn.Jump : 0;
      if (tap) jumped = true;
      step(sim, player, { fwd: 1, tap });
    }
    assert.ok(player.pos.y < DRAIN.floor + 0.1, `in the channel (y ${player.pos.y})`);
    // The lips cannot be grabbed or climbed.
    for (let i = 0; i < seconds(1.5); i++) step(sim, player, { fwd: 1, tap: i % 40 === 0 ? Btn.Jump : 0 });
    assert.ok(player.pos.y < -1);
    for (let i = 0; i < seconds(6) && player.pos.y < -0.02; i++) step(sim, player, { fwd: 1, face: way });
    idle(sim, player, 0.3);
    assert.ok(player.pos.y > -0.05 && player.move.grounded, `walked out (y ${player.pos.y})`);
    assert.equal(player.health + player.shield, vitals);
  }
});

test('a range target drops, then stands back up', (t) => {
  const { sim, rules, player } = range();
  place(player, vec(FIRING_X - 0.5, 0.01, 27), -HALF);
  step(sim, player, { tap: Btn.Ads });
  for (const distance of [5, 25, 70]) {
    const target = sim.actors.find((a) => a.name === `Target ${distance} m`)!;
    const took = shootDown(sim, player, target.id);
    assert.equal(target.life, 'out');
    assert.equal(rules.state.lastDown?.distance, distance);
    t.diagnostic(`${distance} m down in ${took.toFixed(2)} s`);
    idle(sim, player, 1.5);
    assert.equal(target.life, 'out');
    idle(sim, player, 0.7);
    assert.equal(target.life, 'alive');
    assert.equal(target.health + target.shield, VITALS.health + target.maxShield);
    // Each target is shot with a full magazine.
    player.weapons[player.active]!.ammo = magazineSize(player.weapons[player.active]!);
  }
  assert.equal(sim.outSquads.size, 0);
});

test('every rack swaps in its weapon with a full magazine and reserve', () => {
  for (const rack of RACKS) {
    const { sim, rules, player } = range();
    place(player, vec(rack.pos.x, rack.pos.y, rack.pos.z - 1.2), Math.PI);
    idle(sim, player, 0.2);
    assert.equal(rules.candidates!(sim, player).length, 1);
    step(sim, player, { tap: Btn.Interact });
    const gun = player.weapons[player.active]!;
    const def = WEAPONS[rack.weapon];
    assert.equal(gun.id, rack.weapon);
    assert.equal(gun.ammo, magazineSize(gun));
    assert.ok(player.ammo[def.ammo] >= def.reserve);
    assert.equal(player.holstered, false);
  }
});

test('the cable carries the player in both directions', () => {
  const { sim, player } = range();
  place(player, vec(CABLE.x0, 0.31, CABLE.z), -HALF);
  const ride = (from: number, to: number) => {
    idle(sim, player, 0.3);
    step(sim, player, { tap: Btn.Interact });
    assert.ok(player.move.cable, `grabbed the cable at x ${from}`);
    for (let i = 0; i < seconds(5) && player.move.cable; i++) step(sim, player);
    assert.ok(Math.abs(player.pos.x - to) < 1.5, `rode to x ${player.pos.x.toFixed(1)}`);
    idle(sim, player, 1);
    assert.ok(player.move.grounded);
  };
  ride(CABLE.x0, CABLE.x1);
  walkTo(sim, player, CABLE.x1 + 0.3, CABLE.z);
  step(sim, player, { face: HALF });
  ride(CABLE.x1, CABLE.x0);
});

/** Wait behind the gate, follow the demonstrator down the lane and jump off the end of the wake. */
function laneRun(wakes: boolean) {
  const { sim, rules, player } = range({ wakes });
  place(player, vec(LANE.x, 0.01, LANE.startZ - 2), Math.PI);
  const { lane, demo } = rules.state;
  let go = -1;
  let jumped = false;
  for (let i = 0; i < seconds(20); i++) {
    if (go < 0 && demo.phase !== 'wait') go = sim.time + 0.4;
    const running = go >= 0 && sim.time >= go;
    const tap = running && !jumped && player.pos.z >= -3 ? Btn.Jump : 0;
    if (tap) jumped = true;
    step(sim, player, running ? { fwd: 1, held: Btn.Sprint, tap, face: toward(player, LANE.x, player.pos.z + 4) } : {});
    const result = lane.wake.last ?? lane.solo.last;
    if (result) return { ...result, rode: lane.wake.last !== null };
  }
  assert.fail('the lane run did not finish');
}

test('riding the demonstrator\'s wake is measurably faster through the lane', (t) => {
  const withWake = laneRun(true);
  const without = laneRun(false);
  t.diagnostic(`with wake:    ${withWake.time.toFixed(3)} s, exit ${withWake.speed.toFixed(2)} m/s`);
  t.diagnostic(`without wake: ${without.time.toFixed(3)} s, exit ${without.speed.toFixed(2)} m/s`);
  assert.equal(withWake.rode, true);
  assert.equal(without.rode, false);
  assert.ok(withWake.time < without.time - 0.3);
  assert.ok(withWake.speed > without.speed + 1.5);
});

test('the demonstrator keeps looping and laying wakes', () => {
  const { sim, player } = range();
  let laid = 0;
  for (let i = 0; i < seconds(60); i++) {
    step(sim, player);
    laid += sim.events.filter((e) => e.t === 'wakeStart' && e.creator === DEMO_ID).length;
  }
  // A passive visitor on the pad still sees it go by about every fifteen to twenty seconds.
  assert.ok(laid >= 3, `laid ${laid} wakes in a minute`);
});

test('the drain pad empties shields and the player can recharge them', () => {
  const { sim, player } = range();
  place(player, vec(DRAIN_PAD.x, DRAIN_PAD.y, DRAIN_PAD.z), 0);
  idle(sim, player, 2);
  assert.equal(player.shield, 0);
  assert.ok(player.health < VITALS.health);
  // Recharging works without stepping off: the pad drains once per visit.
  const cells = player.items.cell + player.items.pack;
  step(sim, player, { tap: Btn.Heal });
  idle(sim, player, 7);
  assert.ok(player.shield > 0);
  assert.equal(player.items.cell + player.items.pack, cells - 1);
  const shield = player.shield;
  idle(sim, player, 2);
  assert.equal(player.shield, shield);
});

test('a player downed by their own grenade is back on the start pad within seconds', () => {
  const { sim, player } = range();
  place(player, vec(0, 0.01, -20), 0);
  player.health = 20;
  player.shield = 0;
  step(sim, player, { tap: Btn.Ads });
  idle(sim, player, 0.8);
  step(sim, player, { tap: Btn.Throw, aim: vec(0, 0, -20.3) });
  step(sim, player, { tap: Btn.Fire });
  let downAt = -1;
  for (let i = 0; i < seconds(8); i++) {
    step(sim, player);
    if (downAt < 0 && player.life !== 'alive') downAt = sim.time;
    else if (downAt >= 0 && player.life === 'alive') break;
  }
  assert.ok(downAt >= 0, 'the grenade never hurt');
  assert.equal(player.life, 'alive');
  assert.ok(sim.time - downAt < 2);
  assert.ok(Math.abs(player.pos.x - SPAWN.pos.x) < 0.1 && Math.abs(player.pos.z - SPAWN.pos.z) < 0.1);
  assert.equal(player.health, VITALS.health);
  assert.equal(player.holstered, true);
});

test('the reset terminal restores the player, the targets and the demonstrator', () => {
  const { sim, rules, player } = range();
  const target = sim.actor(FIRST_TARGET_ID)!;
  idle(sim, player, 2);
  sim.damage({ victim: target.id, attacker: PLAYER_ID, amount: 500, source: 'latch', part: 'body', pos: { ...target.pos }, from: null });
  player.health = 40;
  player.frags = 0;
  player.weapons[0]!.ammo = 1;
  place(player, vec(TERMINAL.x, TERMINAL.y, TERMINAL.z), 0);
  idle(sim, player, 0.3);
  assert.equal(target.life, 'out');
  step(sim, player, { tap: Btn.Interact });
  assert.equal(rules.hud!(sim, PLAYER_ID).banner, 'Range reset');
  assert.equal(target.life, 'alive');
  assert.equal(player.health, VITALS.health);
  assert.equal(player.holstered, true);
  assert.equal(player.weapons[0]!.ammo, magazineSize(player.weapons[0]!));
  assert.equal(player.frags, 2);
  assert.equal(rules.state.demo.phase, 'wait');
  assert.equal(sim.wakes.length, 0);
});

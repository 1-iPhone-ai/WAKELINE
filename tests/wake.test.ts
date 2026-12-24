/**
 * The wake's rules one at a time: a rival may take it, walking or crossing it does nothing, so
 * does another elevation, it can run out under a rider, its speeds are capped with one jump push
 * per ride, and riding never chains straight into a wake of your own.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOVE, WAKE } from '../src/config/tuning';
import { vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { Btn } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import type { Sim } from '../src/sim/sim';
import type { Actor, Wake } from '../src/sim/types';
import { wakeReady } from '../src/sim/wake';
import { MapBuilder } from '../src/world/map';
import { hspeed, makeSim, run, seconds } from './helpers';
import type { Ctl } from './helpers';

const FWD: [number, number] = [0, 1];

function flat() {
  const b = new MapBuilder('flat', 'Flat', { min: vec(-80, -10, -80), max: vec(80, 40, 80) }, -8);
  b.box(-60, -1, -60, 60, 0, 60, 'concrete');
  b.spawn('a', 0, 0.01, 40, 0);
  return b.build();
}

/** Actor 0 creates (squad 1); actor 1 is the would-be rider (squad 0 unless said), heading -z. */
function pair(rider: Vec3, squad = 0): { sim: Sim; maker: Actor; a: Actor } {
  const sim = makeSim([{ squad: 1, pos: vec(0, 0.01, 40) }, { squad, pos: rider }], {}, undefined, flat());
  return { sim, maker: sim.actors[0]!, a: sim.actors[1]! };
}

function play(sim: Sim, ticks: number, fn: (a: Actor) => Ctl | null): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    run(sim, 1, fn);
    events.push(...sim.events);
  }
  return events;
}

/** The maker sprints, slides and slide-jumps: a real wake heading -z. */
function lay(sim: Sim, maker: Actor): Wake {
  const only = (c: Ctl) => (x: Actor) => (x === maker ? c : null);
  run(sim, seconds(1.2), only({ move: FWD, held: Btn.Sprint }));
  run(sim, 1, only({ move: FWD, held: Btn.Sprint, pressed: Btn.Crouch }));
  for (let i = 0; !wakeReady(sim, maker); i++) {
    assert.ok(i < seconds(1), 'never armed');
    run(sim, 1, only({ move: FWD, held: Btn.Crouch }));
  }
  run(sim, 1, only({ move: FWD, held: Btn.Crouch, pressed: Btn.Jump }));
  run(sim, seconds(1.2), only({ move: FWD, held: Btn.Sprint }));
  assert.equal(sim.wakes.length, 1);
  return sim.wakes[0]!;
}

/** A ribbon placed by hand: straight down -z from z = 30, `length` long at height y. */
function ribbon(sim: Sim, y: number, length = 55, life = 60): Wake {
  const points = Array.from({ length: length + 1 }, (_, i) => vec(0, y, 30 - i));
  const w: Wake = { id: 999, creator: 0, squad: 1, points, length, growing: false, born: sim.time, until: sim.time + life, riders: [] };
  sim.wakes.push(w);
  return w;
}

const sprint = (who: Actor) => (x: Actor): Ctl | null => (x === who ? { move: FWD, held: Btn.Sprint } : null);
const rides = (events: GameEvent[]) => events.filter((e) => e.t === 'wakeRide');

test('wake: a rival who sprints along it rides it, counted as an enemy follow', () => {
  const { sim, maker, a } = pair(vec(20, 0.01, 40));
  const w = lay(sim, maker);
  const start = w.points[0]!;
  Object.assign(a.pos, vec(start.x, 0.01, start.z + 5));
  const events = play(sim, seconds(1.5), sprint(a));
  assert.deepEqual(rides(events), [{ t: 'wakeRide', wake: w.id, rider: a.id, allied: false }]);
  assert.equal(sim.metrics.wakeEnemyFollows, 1);
  assert.equal(sim.metrics.wakeAlliedFollows, 0);
});

test('wake: walking along it or sprinting across it gives nothing', () => {
  const { sim, a } = pair(vec(0, 0.01, 34));
  ribbon(sim, 0.01);
  // Walking: no sprint, no push.
  const walked = play(sim, seconds(2), (x) => (x === a ? { move: FWD } : null));
  assert.equal(rides(walked).length, 0);
  assert.equal(a.move.boost, null);
  assert.ok(Math.abs(hspeed(a) - MOVE.runSpeed) < 0.05, `walk speed ${hspeed(a)}`);
  // Sprinting straight across it.
  Object.assign(a.pos, vec(-6, 0.01, 10));
  a.yaw = -Math.PI / 2;
  const crossed = play(sim, seconds(1.6), sprint(a));
  assert.ok(a.pos.x > 3, `crossed to x ${a.pos.x.toFixed(1)}`);
  assert.equal(rides(crossed).length, 0);
});

test('wake: more than the entry elevation above or below, it is out of reach', () => {
  for (const [y, ridden] of [[WAKE.entryElevation - 0.15, true], [WAKE.entryElevation + 0.15, false], [-WAKE.entryElevation - 0.15, false]] as const) {
    const { sim, a } = pair(vec(0, 0.01, 34));
    ribbon(sim, y);
    const events = play(sim, seconds(1), sprint(a));
    assert.equal(rides(events).length, ridden ? 1 : 0, `ribbon at ${y.toFixed(2)} m`);
    assert.equal(a.move.boost !== null, ridden);
  }
});

test('wake: a ride ends when the ribbon runs out under the rider', () => {
  const { sim, a } = pair(vec(0, 0.01, 30));
  const w = ribbon(sim, 0.01, 55, 1);
  play(sim, seconds(0.9), sprint(a));
  assert.ok(a.move.boost, 'riding');
  const fast = hspeed(a);
  assert.ok(fast > MOVE.sprintSpeed + 1, `boosted to ${fast}`);
  play(sim, seconds(0.3), sprint(a));
  assert.ok(!sim.wakes.includes(w) && a.move.boost === null, 'over');
  assert.ok(a.pos.z > w.points.at(-1)!.z + 10, 'well short of its end');
  play(sim, seconds(1), sprint(a));
  assert.ok(Math.abs(hspeed(a) - MOVE.sprintSpeed) < 0.05, `back to ${hspeed(a)}`);
});

test('wake: speed stays within the caps, with one jump push per ride', () => {
  const { sim, a } = pair(vec(0, 0.01, 34));
  ribbon(sim, 0.01);
  run(sim, 1, (x) => (x === a ? { pressed: Btn.Holster } : null));
  let peak = 0;
  play(sim, seconds(1.2), (x) => {
    peak = Math.max(peak, hspeed(a));
    return sprint(a)(x);
  });
  assert.ok(a.move.boost && peak > MOVE.holsteredSprintSpeed + 0.5, `riding holstered, peak ${peak}`);
  assert.ok(peak <= WAKE.boostSpeedCap + 1e-6, `ride capped: ${peak}`);
  const jumps: number[] = [];
  let top = 0;
  for (let n = 0; n < 2; n++) {
    const before = hspeed(a);
    const events = play(sim, 1, (x) => (x === a ? { move: FWD, held: Btn.Sprint, pressed: Btn.Jump } : null));
    jumps.push(events.filter((e) => e.t === 'wakeJump').length);
    top = Math.max(top, hspeed(a));
    if (n === 0) assert.ok(hspeed(a) > before + 0.5, `pushed from ${before} to ${hspeed(a)}`);
    else assert.ok(hspeed(a) <= before + 1e-6, `pushed again from ${before} to ${hspeed(a)}`);
    play(sim, seconds(0.9), (x) => {
      top = Math.max(top, hspeed(a));
      return sprint(a)(x);
    });
    assert.ok(a.move.grounded && a.move.boost, 'landed, still on the ribbon');
  }
  assert.deepEqual(jumps, [1, 0]);
  assert.ok(top <= WAKE.jumpImpulseCap + 1e-6, `jump capped: ${top}`);
});

test('wake: a rider cannot lay one of their own until regrounded without the boost', () => {
  const { sim, a } = pair(vec(0, 0.01, 34));
  ribbon(sim, 0.01, 8, 1.2);
  play(sim, seconds(1.5), sprint(a));
  assert.ok(a.move.needsReground, 'rode it');
  const attempt = (): number => {
    const only = (c: Ctl) => (x: Actor) => (x === a ? c : null);
    const had = sim.wakes.length;
    run(sim, 1, only({ move: FWD, held: Btn.Sprint, pressed: Btn.Crouch }));
    run(sim, seconds(0.45), only({ move: FWD, held: Btn.Crouch }));
    assert.ok(a.move.slideDist >= WAKE.armSlideDistance && hspeed(a) > WAKE.triggerSpeed, `slide ${a.move.slideDist} at ${hspeed(a)}`);
    run(sim, 1, only({ move: FWD, held: Btn.Crouch, pressed: Btn.Jump }));
    return sim.wakes.length - had;
  };
  // Straight off the ride: the slide-jump is good, but no wake comes of it.
  assert.equal(attempt(), 0);
  // After a spell on the ground, the same move lays one.
  play(sim, seconds(2), sprint(a));
  assert.equal(a.move.needsReground, false);
  assert.equal(attempt(), 1);
});

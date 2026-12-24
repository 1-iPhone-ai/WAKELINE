import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PING } from '../src/config/tuning';
import { hdistance, vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { testMap } from '../src/maps/testmap';
import { Btn, emptyCommand } from '../src/sim/commands';
import type { CommandAction, PingKind } from '../src/sim/commands';
import { downActor } from '../src/sim/combat/damage';
import { chestPos } from '../src/sim/combat/hitbox';
import { testRules } from '../src/sim/modes/test';
import { Sim } from '../src/sim/sim';
import { candidates, currentTarget } from '../src/sim/squad/interact';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { aimAt, makeSim, run, seconds } from './helpers';

/** An open yard with a door ahead of the origin and a cable overhead, just behind it. */
function yard(): MapDef {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-30, -10, -30), max: vec(30, 30, 30) }, -8);
  b.box(-30, -1, -30, 30, 0, 30, 'concrete');
  b.door(0, 0, -1.6, 1.6, 2.4, 'x');
  b.cable(-8, 2.3, 0.6, 8, 2.3, 0.6);
  return b.build();
}

/** Actor 0 faces the door; actor 1 is a squadmate standing out of reach; actor 2 is far away. */
const AT_DOOR = [
  { squad: 0, pos: vec(0, 0.01, 0) },
  { squad: 0, pos: vec(10, 0.01, -0.4) },
  { squad: 1, pos: vec(20, 0.01, 20) },
];

/** One tick in which actor 0 sends `action`. */
function act(sim: Sim, action: CommandAction): number {
  const cmd = emptyCommand();
  cmd.actions.push(action);
  sim.step(new Map([[0, cmd]]));
  return sim.events.filter((e) => e.t === 'ping').length;
}

const cycle = (sim: Sim) => act(sim, { type: 'cycleTarget' });
const ping = (sim: Sim, kind: PingKind) => act(sim, { type: 'ping', kind });
const label = (sim: Sim) => currentTarget(sim, sim.actor(0)!)?.label;

/** Put the squadmate on the floor within reach of actor 0. */
function downBeside(sim: Sim): void {
  const ally = sim.actor(1)!;
  ally.pos = vec(1, 0.01, -0.4);
  ally.prevPos = { ...ally.pos };
  downActor(sim, ally, null, 'latch');
  run(sim, 1);
}

test('"cycle target" steps through overlapping targets and the button acts on the choice', () => {
  const sim = makeSim(AT_DOOR, {}, undefined, yard());
  run(sim, 30);
  downBeside(sim);
  assert.deepEqual(candidates(sim, sim.actor(0)!).map((c) => c.kind), ['revive', 'door', 'cable']);
  assert.equal(label(sim), 'Revive T1');
  cycle(sim);
  assert.equal(label(sim), 'Open door');
  cycle(sim);
  assert.equal(label(sim), 'Ride cable');
  cycle(sim);
  assert.equal(label(sim), 'Revive T1');

  cycle(sim);
  run(sim, 1, (a) => (a.id === 0 ? { pressed: Btn.Interact } : null));
  assert.equal(sim.doors[0]!.open, true, 'the chosen door opened');
  assert.equal(sim.actor(0)!.interaction, null, 'no revive started');
  run(sim, 1);
  assert.equal(label(sim), 'Revive T1', 'once used, the choice is spent');
});

test('a cycled choice is dropped when what is in reach changes, so a new revive comes first', () => {
  const sim = makeSim(AT_DOOR, {}, undefined, yard());
  run(sim, 30);
  assert.equal(label(sim), 'Open door');
  cycle(sim);
  assert.equal(label(sim), 'Ride cable');
  run(sim, 60);
  assert.equal(label(sim), 'Ride cable', 'standing still keeps it');
  downBeside(sim);
  run(sim, 1);
  assert.equal(label(sim), 'Revive T1');
});

test('a cycled choice stays on the same thing when walking toward it reorders the list', () => {
  // Two racks ranked by distance, as on the range: A starts slightly nearer than B.
  const racks = [vec(-1, 0, -1), vec(1.2, 0, -1)];
  const rules = testRules(AT_DOOR.slice(0, 1));
  const used: string[] = [];
  rules.candidates = (_s, a) =>
    racks.map((p, i) => ({ kind: 'crate', targetId: i, priority: 25 - hdistance(a.pos, p), duration: 0, label: `rack ${'AB'[i]}` }));
  rules.completeInteraction = (_s, _a, it) => void used.push(it.label);
  const sim = new Sim(testMap(), rules, 1234);
  run(sim, 30);
  assert.equal(label(sim), 'rack A');
  cycle(sim);
  assert.equal(label(sim), 'rack B');
  run(sim, 12, () => ({ move: [1, 0] }));
  run(sim, 20);
  assert.equal(candidates(sim, sim.actor(0)!)[0]!.label, 'rack B', 'B is the nearer one now');
  assert.equal(label(sim), 'rack B');
  run(sim, 1, () => ({ pressed: Btn.Interact }));
  assert.deepEqual(used, ['rack B']);
});

test('a mode that handles "cycle target" itself is not cycled twice', () => {
  const rules = testRules(AT_DOOR);
  rules.handleAction = (_sim, a, action) => {
    if (action.type !== 'cycleTarget') return false;
    a.interactCycle++;
    return true;
  };
  const sim = new Sim(yard(), rules, 1234);
  run(sim, 30);
  cycle(sim);
  assert.equal(sim.actor(0)!.interactCycle, 1);
});

/** A pinger, a squadmate and an enemy, spread out on open ground. */
function pingSim(): Sim {
  const sim = makeSim([
    { squad: 0, human: true, pos: vec(0, 0.01, 0) },
    { squad: 0, pos: vec(3, 0.01, 0) },
    { squad: 1, pos: vec(30, 0.01, 30) },
  ]);
  run(sim, 10);
  return sim;
}

test('danger calls on their own are rate limited like any other ping', () => {
  const sim = pingSim();
  let sent = 0;
  for (let i = 0; i < 60; i++) {
    sent += ping(sim, 'danger');
    run(sim, seconds(0.1) - 1);
  }
  assert.equal(sent, PING.burstLimit);
});

test('a double tap upgrades its own mark for free; the pair counts as one call', () => {
  const sim = pingSim();
  const doubleTap = () => {
    const first = ping(sim, 'auto');
    run(sim, seconds(0.1));
    return first + ping(sim, 'danger');
  };
  let sent = 0;
  for (let i = 0; i < PING.burstLimit; i++) {
    sent += doubleTap();
    assert.deepEqual(sim.pings.map((p) => p.kind), ['danger'], 'the upgrade replaces the first mark');
    run(sim, seconds(0.5));
  }
  assert.equal(sent, PING.burstLimit * 2);
  assert.equal(doubleTap(), 0, 'the burst limit still applies');
});

/** testMap's thin wall (z = -5, x 28..32) stands between the pinger and the enemy. */
function contact(mate: { pos: Vec3; yaw: number; human?: boolean }) {
  const sim = makeSim(
    [{ squad: 0, human: true, pos: vec(20, 0.01, 2) }, { squad: 0, ...mate }, { squad: 1, pos: vec(30, 0.01, -15) }],
    {}, undefined, testMap(),
  );
  run(sim, 30);
  const me = sim.actor(0)!;
  const foe = sim.actor(2)!;
  // Mark the enemy from beside the wall, then step behind it.
  aimAt(me, chestPos(foe));
  ping(sim, 'auto');
  me.pos = vec(30, 0.01, 2);
  me.prevPos = { ...me.pos };
  run(sim, 12);
  const at = { ...foe.pos };
  foe.pos = vec(31.5, 0.01, -16);
  foe.prevPos = { ...foe.pos };
  run(sim, 12);
  const mark = sim.pings.find((p) => p.kind === 'enemy')!;
  assert.ok(mark, 'contact marked');
  return { mark, at, foe };
}

test('a contact becomes last-known when the only squadmate with a clear line looks away', () => {
  const { mark, at } = contact({ pos: vec(10, 0.01, -10), yaw: Math.PI / 2 });
  assert.equal(mark.lastKnown, true);
  assert.deepEqual(mark.pos, at, 'it stays where the enemy was last seen');
});

test('a contact stays live while a squadmate is looking at it', () => {
  const { mark, foe } = contact({ pos: vec(10, 0.01, -10), yaw: -Math.PI / 2 });
  assert.equal(mark.lastKnown, false);
  assert.deepEqual(mark.pos, foe.pos);
});

test('a bot also keeps a near contact live from its shoulder, a player does not see that far round', () => {
  // The enemy is about 10 m away and some 90 degrees off this view.
  const beside = { pos: vec(20, 0.01, -15), yaw: 0.05 };
  assert.equal(contact(beside).mark.lastKnown, false);
  assert.equal(contact({ ...beside, human: true }).mark.lastKnown, true);
});

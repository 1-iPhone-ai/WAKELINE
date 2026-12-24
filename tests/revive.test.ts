/** Two hands reaching for one downed teammate, and a downed player nobody reaches. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SQUAD } from '../src/config/tuning';
import { vec } from '../src/core/math';
import { Btn } from '../src/sim/commands';
import { downActor } from '../src/sim/combat/damage';
import type { GameEvent } from '../src/sim/events';
import type { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import { makeSim, run, seconds } from './helpers';

/** A downed actor with a squadmate at each side, both in reach, and a rival far off. */
function pickup(): { sim: Sim; ally: Actor; left: Actor; right: Actor } {
  const sim = makeSim([
    { squad: 0, pos: vec(0, 0.01, 30) },
    { squad: 0, pos: vec(-1.2, 0.01, 30) },
    { squad: 0, pos: vec(1.2, 0.01, 30) },
    { squad: 1, pos: vec(30, 0.01, -30) },
  ]);
  const [ally, left, right] = sim.actors as [Actor, Actor, Actor, Actor];
  downActor(sim, ally, null, 'latch');
  run(sim, 1);
  return { sim, ally, left, right };
}

/** Step `ticks` with the given actors holding Interact, collecting events. */
function hold(sim: Sim, ticks: number, who: readonly Actor[]): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    run(sim, 1, (a) => (who.includes(a) ? { held: Btn.Interact } : {}));
    events.push(...sim.events);
  }
  return events;
}

const count = (events: GameEvent[], t: GameEvent['t']) => events.filter((e) => e.t === t).length;

test('revive: two squadmates pressing on the same tick give one revive, not two', () => {
  const { sim, ally, left, right } = pickup();
  const events = hold(sim, seconds(SQUAD.reviveTime + 1), [left, right]);
  assert.equal(count(events, 'reviveStart'), 1);
  assert.equal(count(events, 'revived'), 1);
  assert.equal(ally.life, 'alive');
  assert.equal(ally.health, SQUAD.reviveHealth);
});

test('revive: the second takes over only once the first lets go', () => {
  const { sim, ally, left, right } = pickup();
  const first = hold(sim, seconds(1), [left, right]);
  const started = first.find((e) => e.t === 'reviveStart');
  assert.ok(started && started.t === 'reviveStart');
  const [holder, other] = started.actor === left.id ? [left, right] : [right, left];
  // The other pressing again changes nothing while the first holds on.
  hold(sim, 2, [holder]);
  const again = hold(sim, seconds(1), [holder, other]);
  assert.equal(count(again, 'reviveStart'), 0);
  assert.equal(ally.revivedBy, holder.id);
  // Let go, and a fresh press takes over from nothing.
  const released = hold(sim, 2, []);
  assert.equal(count(released, 'reviveCancel'), 1);
  assert.equal(ally.revivedBy, null);
  const taken = hold(sim, seconds(SQUAD.reviveTime) - 2, [other]);
  assert.deepEqual(taken.filter((e) => e.t === 'reviveStart').map((e) => e.t === 'reviveStart' && e.actor), [other.id]);
  assert.equal(ally.life, 'downed', 'a takeover does not inherit progress');
  const done = hold(sim, 4, [other]);
  assert.ok(done.some((e) => e.t === 'revived' && e.by === other.id));
});

test('bleed-out: a downed player left alone is eliminated when the timer runs out', () => {
  const { sim, ally } = pickup();
  const events = hold(sim, seconds(SQUAD.bleedTime - 0.5), []);
  assert.equal(ally.life, 'downed');
  assert.equal(count(events, 'elim'), 0);
  assert.ok(ally.down!.bleed < 1);
  const after = hold(sim, seconds(1), []);
  const elim = after.filter((e) => e.t === 'elim');
  assert.deepEqual(elim.map((e) => e.t === 'elim' && [e.victim, e.source]), [[ally.id, 'bleed']]);
  assert.equal(ally.life, 'out');
});

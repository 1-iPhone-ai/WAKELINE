/**
 * Walking down stairs keeps the feet on them, while ledges, slides off edges and jumps behave as
 * they did: anything taller than a riser is still a fall.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DT } from '../src/config/game';
import { MOVE } from '../src/config/tuning';
import { vec } from '../src/core/math';
import { Btn } from '../src/sim/commands';
import type { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import type { MapDef } from '../src/world/map';
import { MapBuilder } from '../src/world/map';
import { makeSim, run, seconds } from './helpers';

/** Flights of exactly 0.3 m risers going down toward -z, a low step, and a 1.5 m drop. */
function steps(): MapDef {
  const b = new MapBuilder('steps', 'Steps', { min: vec(-60, -10, -60), max: vec(60, 30, 60) });
  b.box(-50, -1, -50, 50, 0, 50, 'concrete');
  b.stairs(-2, 0, 0, 2, 2.4, 6, 'z+', 'deck');
  b.box(-2, 0, 6, 2, 2.4, 14, 'deck');
  b.box(8, 0, 0, 12, 0.35, 14, 'deck');
  b.box(18, 0, 0, 22, 1.5, 14, 'deck');
  b.spawn('a', 30, 0.01, 30, 0);
  return b.build();
}

const map = steps();

function walker(x: number, y: number, z: number): { sim: Sim; a: Actor } {
  const sim = makeSim([{ pos: vec(x, y, z), yaw: 0 }], {}, undefined, map);
  run(sim, 5, () => ({}));
  return { sim, a: sim.actors[0]! };
}

/** Hold forward (and `held`) until z passes `end`; counts airborne ticks and landing thumps. */
function descend(sim: Sim, a: Actor, held: number, end: number, pressAt = -1, pressed = 0): { air: number; lands: number; top: number } {
  let air = 0;
  let lands = 0;
  let top = a.pos.y;
  for (let t = 0; t < seconds(8) && a.pos.z > end; t++) {
    run(sim, 1, () => ({ move: [0, 1], held, pressed: t === pressAt ? pressed : 0 }));
    if (!a.move.grounded) air++;
    top = Math.max(top, a.pos.y);
    lands += sim.events.filter((e) => e.t === 'sound' && e.kind === 'land').length;
  }
  return { air, lands, top };
}

for (const [name, held] of [['walking', 0], ['sprinting', Btn.Sprint], ['crouching', Btn.Crouch]] as const) {
  test(`stairs: ${name} down 0.3 m risers stays on the ground all the way`, () => {
    const { sim, a } = walker(0, 2.41, 9);
    const r = descend(sim, a, held, -1);
    assert.equal(r.air, 0, `${r.air} ticks airborne`);
    assert.equal(r.lands, 0);
    assert.ok(Math.abs(a.pos.y) < 0.05, `ended at y ${a.pos.y}`);
  });
}

test('stairs: a slide down the flight stays on it', () => {
  const { sim, a } = walker(0, 2.41, 13);
  run(sim, seconds(0.7), () => ({ move: [0, 1], held: Btn.Sprint }));
  run(sim, 1, () => ({ move: [0, 1], held: Btn.Crouch, pressed: Btn.Crouch }));
  assert.ok(a.move.sliding, 'sliding');
  const r = descend(sim, a, Btn.Crouch, -1);
  assert.equal(r.air, 0, `${r.air} ticks airborne`);
});

test('stairs: a jump on the flight still leaves it', () => {
  const { sim, a } = walker(0, 2.41, 9);
  run(sim, seconds(1.1), () => ({ move: [0, 1] }));
  assert.ok(a.pos.z < 5 && a.pos.y < 2.2 && a.move.grounded, `on the stairs at ${a.pos.z.toFixed(1)}`);
  const from = a.pos.y;
  const r = descend(sim, a, 0, -1, 0, Btn.Jump);
  assert.ok(r.top - from > 0.8, `rose ${(r.top - from).toFixed(2)} m`);
  assert.ok(r.air > seconds(0.4));
});

test('ledges: a drop taller than a riser is still a fall, sliding or walking', () => {
  for (const [x, height] of [[10, 0.35], [20, 1.5]] as const) {
    assert.ok(height > MOVE.groundSnap);
    for (const slide of [false, true]) {
      const { sim, a } = walker(x, height + 0.01, 8);
      if (slide) {
        run(sim, seconds(0.6), () => ({ move: [0, 1], held: Btn.Sprint }));
        run(sim, 1, () => ({ move: [0, 1], held: Btn.Crouch, pressed: Btn.Crouch }));
        assert.ok(a.move.sliding && a.pos.z > 0, 'sliding before the edge');
      }
      let left: { speed: number; vy: number } | null = null;
      for (let t = 0; t < seconds(4) && a.pos.z > -3; t++) {
        const was = a.move.grounded;
        const speed = Math.hypot(a.vel.x, a.vel.z);
        run(sim, 1, () => ({ move: [0, 1], held: slide ? Btn.Crouch : 0 }));
        if (was && !a.move.grounded && !left) left = { speed: Math.hypot(a.vel.x, a.vel.z) - speed, vy: a.vel.y };
      }
      assert.ok(left, `never left the ${height} m ledge`);
      // No snap down and no kick: it starts to fall from rest and keeps its pace.
      assert.ok(left.vy <= 0 && left.vy > -2 * MOVE.gravity * DT && Math.abs(left.speed) < 0.5, JSON.stringify(left));
      run(sim, seconds(1), () => ({}));
      assert.ok(Math.abs(a.pos.y) < 0.05, `landed on the floor, not at ${a.pos.y}`);
    }
  }
});

test('stairs: the descent is the same at 30, 60 and 120 frames a second', () => {
  const drive = (fps: number) => {
    const { sim, a } = walker(0, 2.41, 9);
    const trail: number[] = [];
    let acc = 0;
    let ticks = 0;
    while (ticks < seconds(2)) {
      acc += 1 / fps;
      while (acc >= DT - 1e-9 && ticks < seconds(2)) {
        acc -= DT;
        ticks++;
        run(sim, 1, () => ({ move: [0, 1], held: Btn.Sprint }));
        trail.push(a.pos.y, a.pos.z, a.move.grounded ? 1 : 0);
      }
    }
    return trail;
  };
  const ref = drive(60);
  assert.deepEqual(drive(30), ref);
  assert.deepEqual(drive(120), ref);
});

/**
 * Cancelling a vault or mantle with crouch must never leave the body inside the obstacle.
 * A vault passes over the far corner of a deep crate, so the cancel has to wait for open air.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOVE } from '../src/config/tuning';
import { vec } from '../src/core/math';
import { Btn } from '../src/sim/commands';
import { clearAt } from '../src/sim/movement';
import type { MapDef } from '../src/world/map';
import { MapBuilder } from '../src/world/map';
import { makeSim, run, seconds } from './helpers';

/** Flat ground with one crate whose near face is at z = -2, running toward -z. */
function crate(height: number, depth: number): MapDef {
  const b = new MapBuilder('crate', 'Crate', { min: vec(-30, -10, -30), max: vec(30, 30, 30) });
  b.box(-25, -1, -25, 25, 0, 25, 'concrete');
  b.box(-1.5, 0, -2 - depth, 1.5, height, -2, 'deck');
  b.spawn('a', 0, 0.01, 1, 0);
  return b.build();
}

for (const kind of [
  { name: 'vault', height: 1.1, depth: 1.2 }, // The basin crate where a cancel wedged the body.
  { name: 'vault', height: 0.9, depth: 1.1 },
  { name: 'vault', height: 1.1, depth: 0.5 },
  { name: 'mantle', height: 1.8, depth: 3 },
]) {
  test(`cancelling a ${kind.name} over a ${kind.height} m by ${kind.depth} m crate never traps the body`, () => {
    const map = crate(kind.height, kind.depth);
    let cancels = 0;
    for (let after = 0; after <= 40; after++) {
      const sim = makeSim([{ pos: vec(0, 0.01, 1), yaw: 0 }], {}, undefined, map);
      const a = sim.actors[0]!;
      run(sim, 5, () => ({}));
      // Run at the crate and jump when close, which starts the move.
      let t = 0;
      for (; t < seconds(2) && !a.move.mantle; t++) {
        run(sim, 1, () => ({ move: [0, 1], pressed: a.pos.z < -1.3 ? Btn.Jump : 0 }));
      }
      assert.ok(a.move.mantle, 'the move started');
      assert.equal(a.move.mantle!.kind, kind.name);
      run(sim, after, () => ({ move: [0, 1] }));
      if (!a.move.mantle) break; // It finished before this cancel could be pressed.
      cancels++;
      run(sim, 1, () => ({ pressed: Btn.Crouch }));
      run(sim, seconds(2), () => ({}));
      assert.ok(clearAt(sim, a.pos, MOVE.crouchHeight),
        `inside the crate after cancelling ${after} ticks in: ${a.pos.x.toFixed(2)}, ${a.pos.y.toFixed(2)}, ${a.pos.z.toFixed(2)}`);
      // Whatever it landed on, it can still walk.
      const before = vec(a.pos.x, a.pos.y, a.pos.z);
      run(sim, seconds(1), () => ({ move: [1, 0] }));
      assert.ok(Math.hypot(a.pos.x - before.x, a.pos.z - before.z) > 0.5,
        `stuck after cancelling ${after} ticks in at ${before.x.toFixed(2)}, ${before.y.toFixed(2)}, ${before.z.toFixed(2)}`);
    }
    assert.ok(cancels > 10, `only ${cancels} cancel times tried`);
  });
}

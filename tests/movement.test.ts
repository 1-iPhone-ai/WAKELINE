import test from 'node:test';
import assert from 'node:assert/strict';
import { MOVE, WAKE } from '../src/config/tuning';
import { Btn } from '../src/sim/commands';
import { canStand, clearAt } from '../src/sim/movement';
import { wakeReady } from '../src/sim/wake';
import { vec } from '../src/core/math';
import { hspeed, makeSim, run, seconds } from './helpers';
import { buildRangeMap } from '../src/maps/range';

const FWD: [number, number] = [0, 1];

test('run, sprint and holstered sprint reach the tuned speeds', () => {
  const sim = makeSim([{ pos: vec(5, 0.01, 40) }]);
  const a = sim.actors[0]!;
  run(sim, seconds(1), () => ({ move: FWD }));
  assert.ok(Math.abs(hspeed(a) - MOVE.runSpeed) < 0.05, `run ${hspeed(a)}`);
  run(sim, seconds(1), () => ({ move: FWD, held: Btn.Sprint }));
  assert.ok(Math.abs(hspeed(a) - MOVE.sprintSpeed) < 0.05, `sprint ${hspeed(a)}`);
  run(sim, 1, () => ({ move: FWD, held: Btn.Sprint, pressed: Btn.Holster }));
  run(sim, seconds(1), () => ({ move: FWD, held: Btn.Sprint }));
  assert.ok(Math.abs(hspeed(a) - MOVE.holsteredSprintSpeed) < 0.05, `holstered ${hspeed(a)}`);
});

test('diagonal speed stays bounded and analog input walks', () => {
  const sim = makeSim([{ pos: vec(0, 0.01, 40) }]);
  const a = sim.actors[0]!;
  run(sim, seconds(1), () => ({ move: [1, 1] }));
  assert.ok(hspeed(a) <= MOVE.runSpeed + 0.05);
  run(sim, seconds(1), () => ({ move: [0, 0.4] }));
  assert.ok(Math.abs(hspeed(a) - 0.4 * MOVE.runSpeed) < 0.05, `walk ${hspeed(a)}`);
});

/** Sprint toward -z, then crouch and keep holding it. */
function sprintSlide(sim: ReturnType<typeof makeSim>, sprintTicks: number, slideTicks: number, extra = 0) {
  run(sim, sprintTicks, () => ({ move: FWD, held: Btn.Sprint | extra }));
  run(sim, 1, () => ({ move: FWD, held: Btn.Sprint | extra, pressed: Btn.Crouch }));
  run(sim, slideTicks, () => ({ move: FWD, held: Btn.Crouch | extra }));
}

test('a fresh sprint-slide on flat ground arms a wake and a slide-jump launches it', () => {
  for (const holster of [false, true]) {
    const sim = makeSim([{ pos: vec(5, 0.01, 45) }]);
    const a = sim.actors[0]!;
    if (holster) run(sim, 1, () => ({ pressed: Btn.Holster }));
    sprintSlide(sim, seconds(1.2), 0);
    let armedAt = -1;
    let armedTicks = 0;
    for (let i = 0; i < seconds(1); i++) {
      run(sim, 1, () => ({ move: FWD, held: Btn.Crouch }));
      if (wakeReady(sim, a)) {
        if (armedAt < 0) armedAt = i;
        armedTicks++;
      }
    }
    assert.ok(armedAt >= 0, 'never armed');
    assert.ok(armedTicks >= seconds(0.2), `arm window too short: ${armedTicks} ticks (holster ${holster})`);
  }
  const sim = makeSim([{ pos: vec(5, 0.01, 45) }]);
  const a = sim.actors[0]!;
  sprintSlide(sim, seconds(1.2), 0);
  while (!wakeReady(sim, a)) run(sim, 1, () => ({ move: FWD, held: Btn.Crouch }));
  run(sim, 1, () => ({ move: FWD, held: Btn.Crouch, pressed: Btn.Jump }));
  assert.equal(sim.wakes.length, 1);
  run(sim, seconds(1), () => ({ move: FWD }));
  const w = sim.wakes[0]!;
  assert.ok(w.length > 3 && w.length <= WAKE.forwardLength + 1e-6, `length ${w.length}`);
  assert.ok(a.wakeReadyAt > sim.time + 6, 'cooldown');
});

test('ordinary jumps and crouch walking leave no wake', () => {
  const sim = makeSim([{ pos: vec(0, 0.01, 45) }]);
  run(sim, seconds(1), () => ({ move: FWD, held: Btn.Sprint }));
  run(sim, 1, () => ({ move: FWD, held: Btn.Sprint, pressed: Btn.Jump }));
  run(sim, seconds(1), () => ({ move: FWD, held: Btn.Crouch }));
  run(sim, 1, () => ({ move: FWD, pressed: Btn.Jump }));
  run(sim, seconds(1), () => ({ move: FWD }));
  assert.equal(sim.wakes.length, 0);
});

test('slide passes under the pipe and stays crouched until there is room', () => {
  const sim = makeSim([{ pos: vec(20, 0.01, -1) }]);
  const a = sim.actors[0]!;
  sprintSlide(sim, seconds(0.95), 0);
  let under = false;
  for (let i = 0; i < seconds(2); i++) {
    // Release crouch just as we go under: we must stay down until there is room.
    run(sim, 1, () => ({ move: FWD, held: a.pos.z > -9.7 ? Btn.Crouch : 0 }));
    if (a.pos.z < -9.6 && a.pos.z > -10.4) {
      under = true;
      assert.ok(a.move.crouched, 'crouched under the pipe');
      assert.ok(!canStand(sim, a));
    }
  }
  assert.ok(under, `never went under the pipe, z=${a.pos.z}`);
  assert.ok(a.pos.z < -11, `did not get through, z=${a.pos.z}`);
  assert.ok(!a.move.crouched, 'stands up once clear');
});

test('standing up is refused under the pipe', () => {
  const sim = makeSim([{ pos: vec(20, 0.01, -10) }]);
  const a = sim.actors[0]!;
  assert.ok(!clearAt(sim, a.pos, MOVE.standHeight));
});

test('sprint jump clears the drainage gap, run jump does not', () => {
  for (const [sprint, expectClear] of [[true, true], [false, false]] as const) {
    const sim = makeSim([{ pos: vec(0, 0.01, -8) }]);
    const a = sim.actors[0]!;
    let jumped = false;
    for (let i = 0; i < seconds(4); i++) {
      const jump = !jumped && a.pos.z <= -19.8;
      if (jump) jumped = true;
      run(sim, 1, () => ({ move: FWD, held: sprint ? Btn.Sprint : 0, pressed: jump ? Btn.Jump : 0 }));
    }
    if (expectClear) assert.ok(a.pos.y > -0.1 && a.pos.z < -24.6, `sprint should clear: y=${a.pos.y} z=${a.pos.z}`);
    else assert.ok(a.pos.y < -1, `run jump should fail: y=${a.pos.y} z=${a.pos.z}`);
  }
});

test('mantle onto a 1.9 m ledge; refused under a low ceiling', () => {
  const sim = makeSim([{ pos: vec(-20, 0.01, -4) }, { pos: vec(-30, 0.01, -3.5) }]);
  const [open, blocked] = [sim.actors[0]!, sim.actors[1]!];
  run(sim, seconds(1.6), (a, t) => ({
    move: a.pos.y > 1.8 ? [0, 0] : FWD,
    pressed: t === seconds(0.25) || t === seconds(0.9) ? Btn.Jump : 0,
  }));
  assert.ok(open.pos.y > 1.8, `mantled y=${open.pos.y} z=${open.pos.z}`);
  assert.ok(blocked.pos.y < 1, `blocked mantle should fail: y=${blocked.pos.y}`);
});

test('mantle can be cancelled to drop back', () => {
  const sim = makeSim([{ pos: vec(-20, 0.01, -5.4) }]);
  const a = sim.actors[0]!;
  run(sim, 1, () => ({ move: FWD, pressed: Btn.Jump }));
  assert.ok(a.move.mantle, 'mantle started');
  run(sim, 5, () => ({ move: FWD }));
  run(sim, 1, () => ({ pressed: Btn.Crouch }));
  assert.equal(a.move.mantle, null);
  run(sim, seconds(1), () => ({}));
  assert.ok(a.pos.y < 0.1 && a.pos.z > -6, `dropped back: y=${a.pos.y} z=${a.pos.z}`);
});

test('thin walls stop fast movement and railings block shots and bodies', () => {
  const sim = makeSim([{ pos: vec(30, 0.01, 6) }, { pos: vec(36, 0.01, 6) }]);
  const [a, b] = [sim.actors[0]!, sim.actors[1]!];
  a.vel.z = -60;
  run(sim, seconds(1), (x) => (x === a ? { move: FWD, held: Btn.Sprint } : { move: FWD }));
  assert.ok(a.pos.z > -4.95 + MOVE.radius - 0.02, `tunneled: ${a.pos.z}`);
  assert.ok(b.pos.z > -4.95 + MOVE.radius - 0.1, `walked through rail: ${b.pos.z}`);
});

test('stairs and ramps keep the runner grounded', () => {
  const sim = makeSim([{ pos: vec(10, 0.01, 6), yaw: Math.PI }, { pos: vec(-10, 0.01, 6), yaw: Math.PI }]);
  const [stairs, ramp] = [sim.actors[0]!, sim.actors[1]!];
  run(sim, seconds(3), (a) => ({ move: a.pos.z < (a === stairs ? 16 : 20) ? FWD : [0, 0] }));
  assert.ok(stairs.pos.y > 1.45 && stairs.move.grounded, `stairs y=${stairs.pos.y} z=${stairs.pos.z}`);
  assert.ok(ramp.pos.y > 1.9 && ramp.move.grounded, `ramp y=${ramp.pos.y} z=${ramp.pos.z}`);
});

test('crouch spam cannot accelerate without limit', () => {
  const sim = makeSim([{ pos: vec(0, 0.01, 45) }]);
  const a = sim.actors[0]!;
  let max = 0;
  run(sim, seconds(1), () => ({ move: FWD, held: Btn.Sprint }));
  for (let i = 0; i < 300; i++) {
    run(sim, 1, () => ({ move: FWD, held: Btn.Sprint, pressed: i % 4 === 0 ? Btn.Crouch : 0 }));
    max = Math.max(max, hspeed(a));
    if (a.pos.z < -15) a.pos.z = 45;
  }
  assert.ok(max <= MOVE.sprintSpeed + MOVE.slideBoost + 0.1, `max ${max}`);
});

test('cable ride works in both directions and can be left by jumping', () => {
  for (const [yaw, dir] of [[0, -1], [Math.PI, 1]] as const) {
    const start = dir < 0 ? 16 : -6;
    const sim = makeSim([{ pos: vec(-40, 0.01, start), yaw }]);
    const a = sim.actors[0]!;
    // Jump and grab the cable.
    run(sim, 1, () => ({ pressed: Btn.Jump }));
    run(sim, seconds(0.2), () => ({}));
    run(sim, 1, () => ({ pressed: Btn.Interact }));
    assert.ok(a.move.cable, `attached (yaw ${yaw})`);
    run(sim, seconds(1), () => ({ held: 0 }));
    assert.ok(Math.sign(a.pos.z - start) === dir, `moved ${a.pos.z - start}`);
    run(sim, 1, () => ({ pressed: Btn.Jump }));
    assert.equal(a.move.cable, null);
  }
});

test('falling out of bounds returns to the last safe spot with a small penalty', () => {
  const sim = makeSim([{ pos: vec(0, 0.01, 0) }]);
  const a = sim.actors[0]!;
  run(sim, seconds(1), () => ({}));
  a.pos.y = -30;
  run(sim, 2, () => ({}));
  assert.ok(a.pos.y > -1);
  assert.ok(a.health + a.shield < 175);
});

test('movement is identical across render frame rates (fixed step)', () => {
  const drive = (fps: number) => {
    const sim = makeSim([{ pos: vec(0, 0.01, 45) }]);
    const a = sim.actors[0]!;
    let acc = 0;
    let ticks = 0;
    for (let frame = 0; ticks < seconds(3); frame++) {
      acc += 1 / fps;
      while (acc >= 1 / 60 - 1e-9 && ticks < seconds(3)) {
        const t = ticks++;
        acc -= 1 / 60;
        run(sim, 1, () => ({ move: FWD, held: Btn.Sprint | (t > 60 ? Btn.Crouch : 0), pressed: t === 90 ? Btn.Jump : 0 }));
      }
    }
    return [a.pos.x, a.pos.y, a.pos.z];
  };
  const ref = drive(60);
  assert.deepEqual(drive(30), ref);
  assert.deepEqual(drive(120), ref);
});

test('running off the side of a ramp never freezes the runner', () => {
  // Found by fuzzing: overhanging the ramp edge and moving down-slope, float noise made the sweep
  // report an instant hit on every tick.
  const sim = makeSim([{ pos: vec(3.829396125033093, 1.0011222694820177, 17.630052193179417) }], {}, undefined, buildRangeMap());
  const a = sim.actors[0]!;
  a.yaw = -0.787;
  a.move.grounded = true;
  Object.assign(a.move.groundNormal, { x: 0, y: 0.9778024140774094, z: -0.20952908873087345 });
  Object.assign(a.vel, { x: 5.311913039003437, y: 0, z: -5.294674670465153 });
  const from = { ...a.pos };
  run(sim, seconds(0.5), () => ({ move: [0, 1], held: Btn.Sprint }));
  assert.ok(Math.hypot(a.pos.x - from.x, a.pos.z - from.z) > 2, 'kept moving');
});

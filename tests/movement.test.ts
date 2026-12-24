import test from 'node:test';
import assert from 'node:assert/strict';
import { DT } from '../src/config/game';
import { MOVE, WAKE } from '../src/config/tuning';
import { WEAPONS } from '../src/config/weapons';
import { Btn } from '../src/sim/commands';
import { canStand, clearAt } from '../src/sim/movement';
import { wakeReady } from '../src/sim/wake';
import { TEST_LOADOUT } from '../src/sim/modes/test';
import { hdir, vec } from '../src/core/math';
import { hspeed, makeSim, run, seconds } from './helpers';
import { buildRangeMap } from '../src/maps/range';
import { CABLE } from '../src/maps/range/layout';
import { MapBuilder } from '../src/world/map';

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

// ---------------------------------------------------------------- edge grace and launch height

/** Flat floor with a little extra geometry, for cases the shared test map does not have. */
function flatMap(extra: (b: MapBuilder) => void) {
  const b = new MapBuilder('flat', 'Flat', { min: vec(-80, -10, -80), max: vec(80, 40, 80) }, -8);
  b.box(-60, -1, -60, 60, 0, 60, 'concrete');
  extra(b);
  b.spawn('a', 0, 0.01, 40, 0);
  return b.build();
}

test('no free mid-air jump after dropping or jumping off a cable', () => {
  // Stand on the range's west grip pad, ride east, then leave the cable.
  const ride = () => {
    const sim = makeSim([{ pos: vec(CABLE.x0 + 0.6, 0.31, CABLE.z), yaw: -Math.PI / 2 }], {}, undefined, buildRangeMap());
    const a = sim.actors[0]!;
    run(sim, 10);
    run(sim, 1, () => ({ pressed: Btn.Interact }));
    run(sim, seconds(1));
    assert.ok(a.move.cable, 'riding');
    return { sim, a };
  };
  const dropped = ride();
  run(dropped.sim, 1, () => ({ pressed: Btn.Crouch }));
  run(dropped.sim, 2);
  run(dropped.sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(dropped.a.vel.y < 0, `air jump after a drop: vy=${dropped.a.vel.y}`);

  const jumped = ride();
  run(jumped.sim, 1, () => ({ pressed: Btn.Jump }));
  run(jumped.sim, 3);
  const vy = jumped.a.vel.y;
  run(jumped.sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(jumped.a.vel.y < vy, `second jump off the cable: vy ${vy} -> ${jumped.a.vel.y}`);
});

test('no free mid-air jump after cancelling a mantle', () => {
  const sim = makeSim([{ pos: vec(-20, 0.01, -5.4) }]);
  const a = sim.actors[0]!;
  run(sim, 5);
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(a.move.mantle, 'mantle started');
  run(sim, 14);
  run(sim, 1, () => ({ pressed: Btn.Crouch }));
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(a.vel.y <= 0, `air jump after a mantle cancel: vy=${a.vel.y}`);
});

test('a cancelled mantle is no springboard to a ledge above the climb limit', () => {
  // Cancel half way up the crate, jump, then head for the 4 m block behind.
  const sim = makeSim([{ pos: vec(0, 0.01, 0.6) }], {}, undefined, flatMap((b) => {
    b.box(-1, 0, -2, 1, 1.9, 0, 'steel');
    b.box(-1, 0, 1.4, 1, 4, 4.4, 'ceramic');
  }));
  const a = sim.actors[0]!;
  run(sim, 5);
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  run(sim, 14);
  assert.ok(a.move.mantle && a.pos.y < 1.85, `half way up: ${a.pos.y}`);
  run(sim, 1, () => ({ pressed: Btn.Crouch }));
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  a.yaw = Math.PI;
  let peak = 0;
  for (let i = 0; i < seconds(2); i++) {
    run(sim, 1, () => ({ move: FWD }));
    peak = Math.max(peak, a.pos.y);
  }
  assert.ok(peak < MOVE.climbMaxHeight, `reached ${peak.toFixed(2)} m`);
});

test('a cancelled mantle cannot climb higher than the ground it started from allows', () => {
  // Drop from a 3 m block first, so an old launch height is lying around, then mantle the crate,
  // cancel, and climb at the wall beside it.
  const sim = makeSim([{ pos: vec(0, 3.01, 3) }], {}, undefined, flatMap((b) => {
    b.box(-1, 0, 2, 1, 3, 4, 'steel');
    b.box(-1, 0, -8, 0.55, 1.9, -6, 'steel');
    b.box(0.55, 0, -8, 3, 5, -4, 'ceramic');
  }));
  const a = sim.actors[0]!;
  run(sim, seconds(2), () => ({ move: FWD }));
  assert.ok(a.move.grounded && a.pos.y < 0.1 && a.pos.z < -5, `at the crate: y=${a.pos.y} z=${a.pos.z}`);
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(a.move.mantle, 'mantle started');
  run(sim, 16);
  run(sim, 1, () => ({ pressed: Btn.Crouch }));
  a.yaw = -Math.PI / 2;
  let peak = 0;
  for (let i = 0; i < seconds(2); i++) {
    run(sim, 1, () => ({ move: FWD }));
    peak = Math.max(peak, a.pos.y);
  }
  assert.ok(peak < MOVE.climbMaxHeight, `climbed to ${peak.toFixed(2)} m`);
});

// ---------------------------------------------------------------- slide impulse and overspeed

/** Flat, endless runway heading -z: returns distance covered, teleporting back as needed. */
function runway() {
  const sim = makeSim([{ pos: vec(0, 0.01, 55) }], {}, undefined, flatMap(() => {}));
  const a = sim.actors[0]!;
  let covered = 0;
  const step = (held: number, pressed = 0): void => {
    const z = a.pos.z;
    run(sim, 1, () => ({ move: FWD, held, pressed }));
    covered += z - a.pos.z;
    if (a.pos.z < -45) a.pos.z += 90;
  };
  return { sim, a, step, covered: () => covered };
}

test('tapping crouch cannot farm slide impulses or outrun a plain sprint', () => {
  for (const period of [16, 24, 40, 75]) {
    const r = runway();
    for (let i = 0; i < seconds(1); i++) r.step(Btn.Sprint);
    const from = r.covered();
    let impulses = 0;
    for (let i = 0; i < seconds(6); i++) {
      const before = hspeed(r.a);
      r.step(Btn.Sprint | (i % period < 2 ? Btn.Crouch : 0));
      if (hspeed(r.a) - before > 1.5) impulses++;
    }
    const gain = (r.covered() - from) / (6 * MOVE.sprintSpeed);
    assert.ok(gain < 1.06, `tap every ${period} ticks: ${((gain - 1) * 100).toFixed(1)}% faster, ${impulses} impulses`);
    if (period <= 40) assert.equal(impulses, 1, `only the first, fresh impulse (every ${period} ticks)`);
  }
});

test('a second slide impulse needs sprint speed again, not speed left over from the slide', () => {
  const r = runway();
  for (let i = 0; i < seconds(1); i++) r.step(Btn.Sprint);
  r.step(Btn.Sprint | Btn.Crouch);
  assert.ok(hspeed(r.a) > MOVE.sprintSpeed + 2, `fresh impulse ${hspeed(r.a)}`);
  for (let i = 0; i < 14; i++) r.step(Btn.Sprint);
  const before = hspeed(r.a);
  r.step(Btn.Sprint | Btn.Crouch);
  assert.ok(hspeed(r.a) <= before + 0.05, `boosted again at ${before.toFixed(2)} -> ${hspeed(r.a).toFixed(2)}`);
  // Sprint for a while and it comes back.
  for (let i = 0; i < seconds(1.5); i++) r.step(Btn.Sprint);
  r.step(Btn.Sprint | Btn.Crouch);
  assert.ok(hspeed(r.a) > MOVE.sprintSpeed + 2, `impulse regained ${hspeed(r.a)}`);
});

test('riding a wake does not stop the slide impulse being earned back', () => {
  // A rider is faster than a plain sprint for as long as the ride lasts.
  const sim = makeSim([{ pos: vec(0, 0.01, 27) }, { squad: 1, pos: vec(25, 0.01, 27) }], {}, undefined, flatMap(() => {}));
  const a = sim.actors[0]!;
  const points = Array.from({ length: 56 }, (_, i) => vec(0, 0.01, 27 - i));
  sim.wakes.push({ id: 999, creator: 1, squad: 1, points, length: 55, growing: false, born: 0, until: 60, riders: [] });
  a.move.slideReady = false;
  run(sim, seconds(2), () => ({ held: Btn.Sprint, move: FWD }));
  assert.ok(a.move.boost && hspeed(a) > MOVE.sprintSpeed + 1, `riding at ${hspeed(a).toFixed(2)}`);
  assert.ok(a.move.slideReady);
});

test('every weapon re-earns the slide impulse and arms a wake again, the heavy Kiln too', () => {
  for (const primary of Object.keys(WEAPONS) as (keyof typeof WEAPONS)[]) {
    const sim = makeSim([{ pos: vec(5, 0.01, 55) }], {}, { ...TEST_LOADOUT, primary }, flatMap(() => {}));
    const a = sim.actors[0]!;
    for (let n = 1; n <= 3; n++) {
      a.pos.z = 55;
      run(sim, seconds(1.5), () => ({ move: FWD, held: Btn.Sprint }));
      let peak = 0;
      let armed = false;
      for (let i = 0; i < seconds(0.8); i++) {
        run(sim, 1, () => ({ move: FWD, held: Btn.Sprint | Btn.Crouch }));
        peak = Math.max(peak, hspeed(a));
        armed ||= wakeReady(sim, a);
      }
      assert.ok(peak > MOVE.sprintSpeed * WEAPONS[primary].moveMult + 2 && armed, `${primary} slide ${n}: peak ${peak.toFixed(2)}, armed ${armed}`);
      run(sim, seconds(1));
    }
  }
});

test('a slide-jump keeps its speed in the air, but hopping cannot keep it for ever', () => {
  for (const crouch of [false, true]) {
    const r = runway();
    for (let i = 0; i < seconds(1); i++) r.step(Btn.Sprint);
    for (let i = 0; i < seconds(0.3); i++) r.step(Btn.Sprint | Btn.Crouch);
    r.step(Btn.Sprint | Btn.Crouch, Btn.Jump);
    const takeoff = hspeed(r.a);
    assert.ok(takeoff > 9, `slide-jump ${takeoff}`);
    for (let i = 0; i < seconds(0.5); i++) r.step(0);
    assert.ok(!r.a.move.grounded && hspeed(r.a) > takeoff - 0.05, `momentum in the air ${hspeed(r.a)}`);
    for (let i = 0; i < seconds(4); i++) r.step(crouch ? Btn.Crouch : 0, i % 5 === 0 ? Btn.Jump : 0);
    assert.ok(hspeed(r.a) < MOVE.sprintSpeed + 0.1, `still ${hspeed(r.a).toFixed(2)} m/s after hopping (crouch ${crouch})`);
  }
});

// ---------------------------------------------------------------- consumables

test('using a consumable limits a slide, a slide in progress and hopping', () => {
  const limit = MOVE.runSpeed * MOVE.consumableMultiplier;
  const start = () => {
    const r = runway();
    r.a.shield = 0;
    for (let i = 0; i < seconds(1); i++) r.step(Btn.Sprint);
    return r;
  };

  // Heal, then crouch out of the sprint: no slide.
  const slide = start();
  slide.step(Btn.Sprint, Btn.Heal);
  for (let i = 0; i < seconds(1); i++) {
    slide.step(Btn.Crouch);
    assert.ok(!slide.a.move.sliding, 'no slide while healing');
  }
  assert.ok(slide.a.heal && hspeed(slide.a) <= limit + 0.01, `crouched at ${hspeed(slide.a)}`);

  // Heal in the middle of a slide: the slide ends and the speed goes with it.
  const mid = start();
  for (let i = 0; i < 6; i++) mid.step(Btn.Sprint | Btn.Crouch);
  assert.ok(mid.a.move.sliding);
  mid.step(Btn.Crouch, Btn.Heal);
  for (let i = 0; i < seconds(0.3); i++) mid.step(Btn.Crouch);
  assert.ok(mid.a.heal && !mid.a.move.sliding && mid.a.move.crouched);
  assert.ok(hspeed(mid.a) <= MOVE.crouchSpeed, `still ${hspeed(mid.a)}`);

  // Heal and hop at once, while still carrying sprint speed.
  const hop = start();
  hop.step(Btn.Sprint, Btn.Heal);
  const from = hop.covered();
  for (let i = 0; i < seconds(3); i++) hop.step(0, i % 6 === 0 ? Btn.Jump : 0);
  assert.ok(hop.a.heal);
  assert.ok(hop.covered() - from < limit * 3 + 0.5, `hopped ${(hop.covered() - from).toFixed(1)} m in 3 s`);

  // Land into a held crouch while healing: no slide either.
  const land = start();
  land.step(Btn.Sprint, Btn.Jump);
  land.step(Btn.Crouch, Btn.Heal);
  for (let i = 0; i < seconds(1); i++) {
    land.step(Btn.Crouch);
    assert.ok(!land.a.move.sliding, 'no landing slide while healing');
  }
});

test('using a consumable limits the speed out of a vault or a wall rebound', () => {
  const limit = MOVE.runSpeed * MOVE.consumableMultiplier;
  /** Facing -z, 0.6 m short of the obstacle, already patching up. */
  const at = (extra: (b: MapBuilder) => void) => {
    const sim = makeSim([{ pos: vec(0, 0.01, 0.6) }], {}, undefined, flatMap(extra));
    const a = sim.actors[0]!;
    a.shield = 0;
    run(sim, 5);
    run(sim, 1, () => ({ pressed: Btn.Heal }));
    return { sim, a };
  };

  const vault = at((b) => b.box(-2, 0, -0.3, 2, 1, 0, 'steel'));
  run(vault.sim, 1, () => ({ pressed: Btn.Jump }));
  assert.equal(vault.a.move.mantle?.kind, 'vault');
  while (vault.a.move.mantle) run(vault.sim, 1);
  assert.ok(vault.a.heal && hspeed(vault.a) <= limit + 0.01, `out of the vault at ${hspeed(vault.a)}`);

  const wall = at((b) => b.box(-2, 0, -0.5, 2, 4, 0, 'steel'));
  run(wall.sim, 1, () => ({ pressed: Btn.Jump }));
  run(wall.sim, 4);
  run(wall.sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(wall.a.move.reboundUsed && wall.a.vel.y > 4, 'rebounded');
  assert.ok(wall.a.heal && hspeed(wall.a) <= limit + 0.01, `off the wall at ${hspeed(wall.a)}`);
});

// ---------------------------------------------------------------- long falls

test('a long fall taken at slide-jump speed gives no landing slide either', () => {
  // Fast enough that even the speed left after the fall would otherwise start a slide.
  const sim = makeSim([{ pos: vec(0, 8.01, 36) }], {}, undefined, flatMap(() => {}));
  const a = sim.actors[0]!;
  a.vel.z = -11.5;
  while (a.move.recoverUntil === 0) {
    assert.ok(sim.time < 3, 'never landed');
    run(sim, 1, () => ({ held: Btn.Crouch }));
  }
  assert.ok(hspeed(a) >= MOVE.slideEntrySpeed, `landed at ${hspeed(a).toFixed(2)}`);
  assert.ok(!a.move.sliding);
});

test('a long fall costs a brief recovery that neither crouch nor a buffered jump skips', () => {
  for (const trick of ['none', 'crouch', 'jump'] as const) {
    const sim = makeSim([{ pos: vec(0, 8.01, 36) }], {}, undefined, flatMap((b) => {
      b.box(-4, 0, 20, 4, 8, 40, 'deck');
    }));
    const a = sim.actors[0]!;
    let pressed = false;
    const drive = (): void => {
      const low = !a.move.grounded && a.pos.y < 0.8 && a.vel.y < 0;
      const jump = trick === 'jump' && low && !pressed;
      pressed ||= jump;
      const crouch = trick === 'crouch' && a.pos.y < 6 ? Btn.Crouch : 0;
      run(sim, 1, () => ({ move: FWD, held: Btn.Sprint | crouch, pressed: jump ? Btn.Jump : 0 }));
    };
    while (!(a.move.grounded && a.pos.y < 0.5)) {
      assert.ok(sim.time < 5, 'never landed');
      drive();
    }
    const slowed = MOVE.sprintSpeed * MOVE.hardLandingSpeedMult;
    while (sim.time < a.move.recoverUntil - DT) {
      assert.ok(!a.move.sliding && a.vel.y <= 0 && hspeed(a) <= slowed + 0.2,
        `${trick}: sliding=${a.move.sliding} speed=${hspeed(a).toFixed(2)} vy=${a.vel.y.toFixed(2)}`);
      drive();
    }
    // Recovered: jumping works again.
    run(sim, 3);
    run(sim, 1, () => ({ pressed: Btn.Jump }));
    assert.ok(a.vel.y > 4, `${trick}: jump after recovery, vy=${a.vel.y}`);
  }
});

// ---------------------------------------------------------------- wake ribbon and cable ends

/** Slide-jump down -z, then turn through `angle` over a second while sprinting. */
function turningWake(angle: number) {
  const sim = makeSim([{ pos: vec(0, 0.01, 55) }], {}, undefined, flatMap(() => {}));
  const a = sim.actors[0]!;
  run(sim, seconds(1), () => ({ move: FWD, held: Btn.Sprint }));
  run(sim, seconds(0.55), () => ({ move: FWD, held: Btn.Sprint | Btn.Crouch }));
  run(sim, 1, () => ({ move: FWD, held: Btn.Sprint | Btn.Crouch, pressed: Btn.Jump }));
  const wake = sim.wakes[0]!;
  assert.ok(wake, 'launched');
  for (let t = 0; t < seconds(2); t++) {
    if (t < seconds(1)) a.yaw += angle / seconds(1);
    run(sim, 1, () => ({ move: FWD, held: Btn.Sprint }));
  }
  return wake;
}

test('a ribbon stops before it doubles back on itself, but follows a corner', () => {
  const uturn = turningWake(Math.PI);
  for (let i = 1; i < uturn.points.length; i++) {
    const dir = hdir(uturn.points[i - 1]!, uturn.points[i]!);
    // Launched toward -z: no segment may point more than the reversal angle away from that.
    assert.ok(-dir.z >= Math.cos(WAKE.reversalAngle) - 0.02, `segment ${i} runs back: z=${dir.z.toFixed(2)}`);
  }
  assert.ok(!uturn.growing);
  const corner = turningWake(Math.PI / 2);
  assert.ok(corner.length > WAKE.forwardLength - 0.5, `corner cut short at ${corner.length}`);
});

test('the cable can be boarded at either end whichever way the rider looks', () => {
  for (const [end, far] of [[CABLE.x0, CABLE.x1], [CABLE.x1, CABLE.x0]] as const) {
    const inward = Math.sign(far - end);
    for (const x of [end - inward * 0.5, end, end + inward * 0.5]) {
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        const sim = makeSim([{ pos: vec(x, 0.31, CABLE.z), yaw }], {}, undefined, buildRangeMap());
        const a = sim.actors[0]!;
        run(sim, 8);
        run(sim, 1, () => ({ pressed: Btn.Interact }));
        run(sim, seconds(0.8));
        const where = `x=${x} yaw=${yaw.toFixed(2)}`;
        assert.ok(a.move.cable, `attached and still riding (${where})`);
        assert.ok((a.pos.x - x) * inward > 3, `moving toward the far end (${where}): ${a.pos.x}`);
      }
    }
  }
});

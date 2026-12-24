/** First-person camera: the eye eases over stair steps and otherwise sits exactly on the simulation's. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DT } from '../src/config/game';
import { defaultSettings } from '../src/config/settings';
import { MOVE } from '../src/config/tuning';
import { vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { buildRangeMap } from '../src/maps/range';
import { testMap } from '../src/maps/testmap';
import { CameraRig } from '../src/render/camera';
import { Btn } from '../src/sim/commands';
import type { MapDef } from '../src/world/map';
import { makeSim, run, seconds } from './helpers';
import type { Ctl } from './helpers';

/** One actor seen through the camera, one frame per tick. */
function film(map: MapDef, at: Vec3, yaw: number) {
  const sim = makeSim([{ pos: at, yaw }], {}, undefined, map);
  const me = sim.actors[0]!;
  const rig = new CameraRig();
  rig.setSize(1280, 720);
  const settings = defaultSettings();
  const frame = () => rig.follow(sim, me, { actorId: me.id, alpha: 1, yaw: me.yaw, pitch: 0, spectating: false }, settings, DT, sim.time);
  run(sim, 30);
  frame();

  /** Run for `time` seconds. Reports the biggest one-frame moves and how far the eye trailed. */
  const play = (time: number, ctl: Ctl) => {
    const out = { drawn: 0, truth: 0, lag: 0 };
    let drawn = rig.camera.position.y;
    let truth = me.pos.y + me.move.eyeHeight;
    for (let i = 0; i < seconds(time); i++) {
      run(sim, 1, () => ctl);
      frame();
      const y = rig.camera.position.y;
      const real = me.pos.y + me.move.eyeHeight;
      out.drawn = Math.max(out.drawn, Math.abs(y - drawn));
      out.truth = Math.max(out.truth, Math.abs(real - truth));
      out.lag = Math.max(out.lag, Math.abs(y - real));
      drawn = y;
      truth = real;
    }
    return out;
  };
  const offset = () => rig.camera.position.y - (me.pos.y + me.move.eyeHeight);
  return { sim, me, rig, settings, frame, play, offset };
}

const walk: Ctl = { move: [0, 1] };

test('stair steps ease the eye up and down instead of popping it', () => {
  for (const [name, map, at, yaw, climb] of [
    ['test stairs up', testMap(), vec(10, 0.01, 8), Math.PI, 1.5],
    ['range stairs up', buildRangeMap(), vec(13, 0.01, 30.5), Math.PI / 2, 3],
    ['range stairs down', buildRangeMap(), vec(5.5, 3.01, 30.5), -Math.PI / 2, -3],
  ] as const) {
    const t = film(map, at, yaw);
    const from = t.me.pos.y;
    const seen = t.play(1.6, walk);
    assert.ok(Math.abs(t.me.pos.y - from - climb) < 0.05, `${name}: walked the whole flight (${t.me.pos.y})`);
    assert.ok(seen.truth > 0.29, `${name}: the simulation steps ${seen.truth.toFixed(2)} m in a tick`);
    assert.ok(seen.drawn < 0.13, `${name}: the camera moved ${seen.drawn.toFixed(3)} m in one frame`);
    assert.ok(seen.lag <= MOVE.stepHeight, `${name}: the eye trailed by ${seen.lag.toFixed(2)} m`);
    t.play(0.4, {});
    assert.ok(Math.abs(t.offset()) < 0.002, `${name}: settled on the true eye height (${t.offset()})`);
  }
});

test('the eye only trails steps: slopes, jumps and another view follow the simulation at once', () => {
  const slope = film(testMap(), vec(-10, 0.01, 7), Math.PI);
  const climbed = slope.play(2.1, walk);
  assert.ok(slope.me.pos.y > 1.5, 'walked up the ramp');
  assert.ok(climbed.lag < 0.03, `the eye fell ${climbed.lag.toFixed(3)} m behind on a ramp`);

  // No landing dip with reduced motion, so the camera is exactly the eye if nothing is smoothed.
  const hop = film(testMap(), vec(0, 0.01, 0), 0);
  hop.settings.access.reducedMotion = true;
  hop.play(0.1, {});
  const jumped = hop.play(1, { pressed: Btn.Jump });
  assert.ok(jumped.truth > 0.05 && jumped.lag < 1e-9, `a jump was smoothed by ${jumped.lag}`);

  // A step left half taken does not carry over to whoever is watched next, or past a reset.
  const t = film(testMap(), vec(10, 0.01, 8), Math.PI);
  for (let i = 0; i < seconds(1) && t.offset() > -0.1; i++) t.play(DT, walk);
  assert.ok(t.offset() < -0.1, 'caught mid-step');
  t.rig.reset();
  t.frame();
  assert.ok(Math.abs(t.offset()) < 1e-9);
});

/** Combat effects, driven headlessly: a drawn tracer ends where the hit code says the round does. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Texture } from 'three';
import { DT } from '../src/config/game';
import { defaultSettings } from '../src/config/settings';
import { vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { QUALITY } from '../src/render/context';
import type { FrameContext } from '../src/render/context';
import { Effects } from '../src/render/effects';
import type { TextureLibrary } from '../src/render/textures';
import { downActor } from '../src/sim/combat/damage';
import { makeSim } from './helpers';

test('a tracer is not stopped by a downed head that the shot passes', () => {
  // Downed against the thin wall at z -5, head toward it and poking out of the far face.
  const sim = makeSim([
    { squad: 0, pos: vec(25, 0.01, -3) },
    { squad: 1, pos: vec(30, 0.01, -5.4), yaw: Math.PI },
    { squad: 1, pos: vec(-30, 0.01, 35) },
  ]);
  const [shooter, down] = [sim.actors[0]!, sim.actors[1]!];
  downActor(sim, down, 0, 'sounder');

  const effects = new Effects({ get: () => new Texture() } as unknown as TextureLibrary, { value: 0 });
  const ctx: FrameContext = {
    sim, viewer: shooter, hiddenId: shooter.id, viewerSquad: 0, homeSquad: 0, spectating: false, camera: new PerspectiveCamera(),
    alpha: 1, dt: DT, time: 0, simTime: sim.time, settings: defaultSettings(), quality: QUALITY.medium,
  };
  const tracer = (pos: Vec3, dir: Vec3): number => {
    effects.handle([{ t: 'shot', actor: shooter.id, weapon: 'sounder', pos, dir }], ctx);
    return effects['streaks'].at(-1)!.max;
  };

  const past = tracer(vec(25, 0.59, -4.86), vec(1, 0, 0));
  assert.ok(past > 6, `ended ${past.toFixed(2)} m out, on a head behind the wall`);
  const onto = tracer(vec(30, 0.59, -8), vec(0, 0, 1));
  assert.ok(onto < 3, `from their own side it ends on them, not ${onto.toFixed(2)} m out`);
});

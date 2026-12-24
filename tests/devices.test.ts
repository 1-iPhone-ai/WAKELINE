/** Device visuals, driven headlessly: what each side is shown of a sensor, and the landing estimate. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mesh, MeshBasicMaterial, PerspectiveCamera, Texture } from 'three';
import { ABILITY } from '../src/config/abilities';
import { DT } from '../src/config/game';
import { defaultSettings } from '../src/config/settings';
import { vec } from '../src/core/math';
import { QUALITY } from '../src/render/context';
import type { FrameContext } from '../src/render/context';
import { Devices } from '../src/render/devices';
import { ParticlePool } from '../src/render/particles';
import { Ribbons } from '../src/render/ribbons';
import type { TextureLibrary } from '../src/render/textures';
import { predictLanding } from '../src/sim/abilities';
import { Btn } from '../src/sim/commands';
import type { Sim } from '../src/sim/sim';
import type { Actor, Device } from '../src/sim/types';
import { makeSim, run, seconds } from './helpers';

function scene(sim: Sim, viewer: Actor) {
  const clock = { value: 0 };
  const textures = { get: () => new Texture() } as unknown as TextureLibrary;
  const devices = new Devices(new MeshBasicMaterial(), textures, clock, new Ribbons(clock), new ParticlePool(64, true, clock));
  const ctx: FrameContext = {
    sim, viewer, hiddenId: viewer.id, viewerSquad: viewer.squad, homeSquad: viewer.squad, spectating: false, camera: new PerspectiveCamera(),
    alpha: 1, dt: DT, time: 0, simTime: sim.time, settings: defaultSettings(), quality: QUALITY.medium,
  };
  const draw = (time: number) => {
    ctx.time = time;
    ctx.simTime = sim.time;
    devices.update(ctx);
  };
  return { devices, ctx, draw };
}

/** One live sensor of `squad`, with a fresh footprint in it, watched by squad 0. */
function sensor(squad: number) {
  const sim = makeSim([{ squad: 0, specialist: 'spool' }]);
  const device: Device = {
    id: sim.id(), kind: 'sensor', owner: 99, squad, pos: vec(0, 0.25, 6), end: null, dir: null, hp: 40, born: 0, until: 100,
    footprints: [{ pos: vec(1, 0, 6), at: sim.time }],
  };
  sim.devices.push(device);
  const s = scene(sim, sim.actors[0]!);
  const view = () => s.devices['views'].get(device.id)!;
  /** Every mesh of the sensor as drawn right now. */
  const drawn = () =>
    view().group.children.filter((o): o is Mesh => o instanceof Mesh && o.visible).map((m) => {
      const material = m.material as MeshBasicMaterial;
      return { turn: m.rotation.y, size: m.scale.x, opacity: material.opacity, depthTest: material.depthTest };
    });
  const edge = () => drawn().filter((m) => Math.abs(m.size - ABILITY.sensorRadius) < 0.01 && m.opacity > 0.1);
  return { ...s, device, drawn, edge, prints: () => s.devices['prints'].count };
}

test('an enemy sensor turns, pulses and shows the edge of its radius, all behind walls when walls are there', () => {
  const s = sensor(1);
  s.draw(1);
  s.draw(2);
  const first = s.drawn();
  assert.equal(s.edge().length, 1, 'the radius is marked on the ground');
  s.draw(2.25);
  const later = s.drawn();
  assert.ok(later.some((m, i) => Math.abs(m.turn - first[i]!.turn) > 0.3), 'something on it turns');
  assert.ok(later.some((m, i) => Math.abs(m.size - first[i]!.size) > 0.5), 'a pulse runs outward');
  assert.ok([...first, ...later].every((m) => m.depthTest), 'nothing is drawn through walls');
});

test('what a sensor hears is for its owner alone', () => {
  const enemy = sensor(1);
  enemy.draw(1);
  enemy.draw(2);
  const before = enemy.drawn();
  enemy.devices.pulse(enemy.device.id, 2);
  enemy.draw(2);
  assert.deepEqual(enemy.drawn(), before, 'a detection changes nothing an enemy can see');
  assert.equal(enemy.prints(), 0, 'no footprints');

  const own = sensor(0);
  own.draw(1);
  own.draw(2);
  const quiet = own.drawn();
  own.devices.pulse(own.device.id, 2);
  own.draw(2.1);
  assert.notDeepEqual(own.drawn(), quiet);
  assert.ok(own.drawn().some((m) => m.opacity > 0.4), 'a bright pulse the moment it hears');
  assert.equal(own.prints(), 1);
});

/** Opacity and spot of the landing ring Skiff is shown, or null. */
function landingRing(s: ReturnType<typeof scene>, time: number) {
  s.draw(time);
  const ring = s.devices['guideRings'].find((r) => r.mesh.visible && Math.abs(r.mesh.scale.x - 0.5) < 1e-9);
  return ring ? { opacity: ring.material.opacity, at: ring.mesh.position.clone() } : null;
}

test('skiff is shown the landing estimate while lining the jump up, fainter than in the air', () => {
  const sim = makeSim([{ squad: 0, specialist: 'skiff', pos: vec(20, 0.01, 40) }]);
  const me = sim.actors[0]!;
  const s = scene(sim, me);
  assert.equal(landingRing(s, 0), null, 'nothing while standing');

  run(sim, seconds(1.2), () => ({ move: [0, 1], held: Btn.Sprint }));
  assert.ok(me.move.grounded);
  const lined = landingRing(s, 1);
  assert.ok(lined, 'shown before takeoff');
  const due = predictLanding(sim, me)!;
  assert.ok(Math.hypot(lined.at.x - due.x, lined.at.z - due.z) < 1e-6, 'where the jump would come down');

  run(sim, 6, () => ({ move: [0, 1], held: Btn.Sprint | Btn.Jump }));
  assert.equal(me.move.grounded, false);
  const flying = landingRing(s, 2);
  assert.ok(flying && flying.opacity > lined.opacity * 1.5, `${lined.opacity} on the ground, ${flying?.opacity} in the air`);
});

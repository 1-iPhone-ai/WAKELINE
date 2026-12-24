/** Reduced motion and reduced flashing on the Trios effects, driven headlessly. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mesh, MeshBasicMaterial, PerspectiveCamera, ShaderMaterial, Sprite, Texture } from 'three';
import type { Object3D } from 'three';
import { DT } from '../src/config/game';
import { defaultSettings } from '../src/config/settings';
import type { Settings } from '../src/config/settings';
import { vec } from '../src/core/math';
import { QUALITY } from '../src/render/context';
import type { FrameContext } from '../src/render/context';
import type { Particles } from '../src/render/particles';
import { Pickups } from '../src/render/pickups';
import { Pings } from '../src/render/pings';
import { LaunchRailView } from '../src/render/rail';
import { Stations } from '../src/render/stations';
import type { MapDef } from '../src/world/map';

/** Pings paint their icons on a canvas; a context that ignores every call is enough here. */
const brush = new Proxy({} as Record<string | symbol, unknown>, {
  get: (t, k) => (k in t ? t[k] : () => {}),
  set: (t, k, v) => ((t[k] = v), true),
});
Object.assign(globalThis, { document: { createElement: () => ({ width: 0, height: 0, getContext: () => brush }) } });

type Access = Partial<Settings['access']>;

function context(access: Access, pings: unknown[] = []): FrameContext {
  const settings = defaultSettings();
  Object.assign(settings.access, access);
  return {
    sim: { actors: [], pings } as unknown as FrameContext['sim'], viewer: null, hiddenId: -1, viewerSquad: 0, homeSquad: 0, spectating: false,
    camera: new PerspectiveCamera(), alpha: 1, dt: DT, time: 0, simTime: 0, settings, quality: QUALITY.medium,
  };
}

/** A squadmate comes back at the only station; the burst and ground ring are sampled over the flash. */
function returnBurst(access: Access) {
  let sparks = 0;
  const particles = { light: { spawn: () => sparks++ } } as unknown as Particles;
  const stations = new Stations(new MeshBasicMaterial(), particles, { get: () => new Texture() });
  stations.loadMap({ stations: [{ id: 0, pos: vec(0, 0, 0) }] } as unknown as MapDef);
  const ctx = context(access);
  stations.handle([{ t: 'returned', actor: 1, by: 2, pos: vec(0, 0, 0) }], ctx);
  const parts: Object3D[] = stations.group.children[0]!.children;
  const burst = parts.find((c) => c instanceof Sprite)!;
  const ring = parts.find((c) => c.name === 'ground-ring') as Mesh;
  const sizes: { burst: number; ring: number; shown: boolean }[] = [];
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 15; k++) {
      ctx.time += DT;
      stations.update(ctx);
    }
    sizes.push({ burst: burst.scale.x, ring: ring.scale.x, shown: burst.visible });
  }
  return { sparks, sizes };
}

test('the return burst grows by default, holds still with reduced motion and goes with reduced flashing', () => {
  const full = returnBurst({});
  assert.ok(full.sizes.every((s) => s.shown));
  assert.ok(full.sizes[3]!.burst > full.sizes[0]!.burst + 2, 'the burst grows');
  assert.ok(full.sizes[3]!.ring > full.sizes[0]!.ring + 2, 'the ground ring widens');

  const still = returnBurst({ reducedMotion: true });
  for (const s of still.sizes) {
    assert.equal(s.burst, still.sizes[0]!.burst);
    assert.equal(s.ring, still.sizes[0]!.ring);
  }

  const calm = returnBurst({ reducedFlash: true });
  assert.ok(calm.sizes.every((s) => !s.shown), 'no burst sprite');
  assert.ok(calm.sparks > 0 && calm.sparks < full.sparks / 2, 'far fewer sparks');
});

test('ping rings stop pulsing with reduced motion and the beam stops flickering with reduced flashing', () => {
  const sample = (access: Access) => {
    const pings = new Pings();
    const ping = { id: 1, squad: 0, kind: 'route', pos: vec(5, 0, 0), born: 0, until: 60, lastKnown: false };
    const ctx = context(access, [ping]);
    const rings = new Set<string>();
    const beams = new Set<string>();
    for (let i = 0; i < 90; i++) {
      ctx.time += DT * 2;
      ctx.simTime += DT * 2;
      pings.update(ctx);
      const [sprite, ring, beam] = pings.group.children[0]!.children as [Sprite, Mesh, Mesh];
      if (ctx.simTime > 0.3) rings.add(`${ring.scale.x.toFixed(3)} ${sprite.scale.x.toFixed(4)}`);
      beams.add((beam.material as MeshBasicMaterial).opacity.toFixed(3));
    }
    pings.dispose();
    return { rings: rings.size, beams: beams.size };
  };
  const full = sample({});
  assert.ok(full.rings > 10 && full.beams > 10);
  assert.equal(sample({ reducedMotion: true }).rings, 1);
  assert.equal(sample({ reducedMotion: true }).beams, 1);
  const flash = sample({ reducedFlash: true });
  assert.equal(flash.beams, 1);
  assert.ok(flash.rings > 10, 'reduced flashing keeps the motion');
});

test('an expiring flight log beacon holds steady with reduced flashing', () => {
  const sample = (access: Access) => {
    const pickups = new Pickups(new MeshBasicMaterial(), {} as Particles);
    const ctx = context(access);
    const logs = [{ id: 1, squad: 0, pos: vec(2, 0, 0), holder: null, expiresAt: 8 }];
    ctx.sim = { items: [], crates: [], throwables: [], logs, time: 0 } as unknown as FrameContext['sim'];
    const seen = new Set<boolean>();
    for (let i = 0; i < 120; i++) {
      ctx.time += DT;
      pickups.update(ctx);
      seen.add(pickups.group.children.at(-1)!.visible);
    }
    pickups.dispose();
    return [...seen].sort();
  };
  assert.deepEqual(sample({}), [false, true], 'blinks in its last seconds');
  assert.deepEqual(sample({ reducedFlash: true }), [true]);
});

test('the launch rail chevrons stop flowing with reduced motion', () => {
  const flow = (access: Access) => {
    const rail = new LaunchRailView(new MeshBasicMaterial(), { get: () => new Texture() });
    const ctx = context(access);
    ctx.sim = { rail: { a: vec(0, 60, 0), b: vec(80, 60, 0) }, actors: [] } as unknown as FrameContext['sim'];
    for (let i = 0; i < 30; i++) rail.update(ctx);
    const value = ((rail.group.children[0] as Mesh).material as ShaderMaterial).uniforms.uFlow!.value as number;
    rail.dispose();
    return value;
  };
  assert.ok(flow({}) > 1);
  assert.equal(flow({ reducedMotion: true }), 0);
  assert.ok(flow({ reducedFlash: true }) > 1, 'reduced flashing keeps the motion');
});

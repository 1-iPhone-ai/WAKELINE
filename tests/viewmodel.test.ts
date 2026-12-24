/** First-person arms: sight alignment, reload timing, world weapon models and state coverage. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Mesh, Quaternion, Vector3 } from 'three';
import { DT } from '../src/config/game';
import { defaultSettings } from '../src/config/settings';
import { WEAPON_IDS } from '../src/config/weapons';
import type { WeaponId } from '../src/config/weapons';
import { createViewModel } from '../src/render/viewmodel';
import { newReloadFrame, sampleReload } from '../src/render/viewmodel/reload';
import { createWeaponModel, weaponMuzzle } from '../src/render/weapon-models';
import { Btn } from '../src/sim/commands';
import type { Actor } from '../src/sim/types';
import { makeSim, run } from './helpers';

const loadout = (id: WeaponId) => ({
  primary: id, secondary: (id === 'dart' ? 'latch' : 'dart') as WeaponId, cells: 3, packs: 1, dressings: 1, frags: 1, clouds: 1,
});

function setup(id: WeaponId) {
  const sim = makeSim([{}], {}, loadout(id));
  const actor = sim.actors[0]!;
  const vm = createViewModel();
  const settings = defaultSettings();
  const frame = (dt = DT) => vm.update(sim, actor, sim.events, dt, settings);
  /** Step the simulation with buttons held, updating the arms after every step. */
  const play = (ticks: number, held: (i: number) => number, each: () => void = () => {}) => {
    for (let i = 0; i < ticks; i++) {
      run(sim, 1, () => ({ held: held(i) }));
      frame();
      each();
    }
  };
  return { sim, actor, vm, settings, frame, play };
}

const offCentre = (p: { x: number; y: number }) => Math.hypot(p.x, p.y);

test('every sight puts its aiming point on the screen centre at full aim', () => {
  for (const id of WEAPON_IDS) {
    const t = setup(id);
    t.play(50, () => Btn.Ads);
    assert.equal(t.actor.ads, 1, `${id} reached full aim`);
    assert.ok(offCentre(t.vm.aimPointNdc()) < 1e-6, `${id} at rest`);

    // Recoil kicks pivot about the aiming point.
    let worst = 0;
    let shots = 0;
    t.play(90, (i) => Btn.Ads | (i % 24 < 3 ? Btn.Fire : 0), () => {
      shots += t.sim.events.filter((e) => e.t === 'shot').length;
      if (t.actor.ads === 1 && !t.actor.reload) worst = Math.max(worst, offCentre(t.vm.aimPointNdc()));
    });
    assert.ok(shots > 0, `${id} fired`);
    assert.ok(worst < 1e-6, `${id} while firing: ${worst}`);

    // Turning, strafing and sliding move the weapon but not the sight picture.
    t.play(40, () => Btn.Ads);
    for (let i = 0; i < 40; i++) {
      t.actor.ads = 1;
      t.actor.yaw += 0.06;
      t.actor.pitch = Math.sin(i / 6) * 0.3;
      t.actor.vel.x = 5;
      t.actor.vel.z = -3;
      t.actor.move.grounded = true;
      t.actor.move.sliding = i > 10;
      t.frame();
      assert.ok(offCentre(t.vm.aimPointNdc()) < 1e-6, `${id} while moving, frame ${i}`);
    }
  }
});

test('hip weapons sit low and to the right, clear of the reticle', () => {
  for (const id of WEAPON_IDS) {
    const t = setup(id);
    t.play(60, () => 0);
    const p = t.vm.aimPointNdc();
    assert.ok(p.x > 0.08 && p.y < -0.05, `${id}: ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`);
  }
});

test('no muzzle crosses the reticle during a reload', () => {
  for (const id of WEAPON_IDS) {
    const t = setup(id);
    t.play(60, () => 0);
    t.actor.weapons[t.actor.active]!.ammo = 0;
    t.play(1, () => Btn.Reload);
    const v = t.vm as unknown as { mountPos: Vector3; mountQuat: Quaternion; camera: { fov: number } };
    let closest = 9;
    let frames = 0;
    t.play(260, () => 0, () => {
      if (!t.actor.reload) return;
      frames++;
      const m = weaponMuzzle(id);
      const p = new Vector3(m.x, m.y, m.z).applyQuaternion(v.mountQuat).add(v.mountPos);
      closest = Math.min(closest, Math.hypot(p.x, p.y) / (-p.z * Math.tan((v.camera.fov * Math.PI) / 360)));
    });
    assert.ok(frames > 30, `${id} reloaded`);
    assert.ok(closest > 0.09, `${id}: muzzle came within ${closest.toFixed(3)} half-heights of the centre`);
  }
});

test('reduced motion nearly removes bob and sway', () => {
  const spread = (reduced: boolean) => {
    const t = setup('latch');
    t.settings.access.reducedMotion = reduced;
    t.play(60, () => 0);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < 180; i++) {
      t.actor.vel.z = -6;
      t.actor.move.grounded = true;
      t.actor.yaw = Math.sin(i / 12);
      t.frame();
      const p = t.vm.aimPointNdc();
      xs.push(p.x);
      ys.push(p.y);
    }
    return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
  };
  const full = spread(false);
  const calm = spread(true);
  assert.ok(full > 0.05, `bob and sway are visible: ${full}`);
  assert.ok(calm < full * 0.15, `reduced: ${calm} of ${full}`);
});

test('a hard landing dips the weapon briefly', () => {
  const t = setup('latch');
  t.play(60, () => 0);
  const rest = t.vm.aimPointNdc().y;
  t.actor.vel.y = -9;
  t.actor.move.grounded = true;
  t.frame();
  t.actor.vel.y = 0;
  t.vm.update(t.sim, t.actor, [{ t: 'sound', actor: 0, kind: 'land', pos: t.actor.pos, loud: 10 }], DT, t.settings);
  let low = rest;
  for (let i = 0; i < 20; i++) {
    t.frame();
    low = Math.min(low, t.vm.aimPointNdc().y);
  }
  assert.ok(low < rest - 0.03, `dipped from ${rest} to ${low}`);
  for (let i = 0; i < 60; i++) t.frame();
  // Idle breathing alone moves the sight by up to about 0.015.
  const after = t.vm.aimPointNdc().y;
  assert.ok(Math.abs(after - rest) < 0.018, `recovered: ${after} vs ${rest}`);
});

test('swapping lowers the old weapon, raises the new one and is settled by readyAt', () => {
  const t = setup('latch');
  t.play(60, () => 0);
  t.play(1, () => Btn.Slot2);
  const readyAt = t.actor.readyAt;
  const shown: string[] = [];
  let atReady = 0;
  t.play(90, () => 0, () => {
    shown.push(t.vm.probe().weapon!);
    if (Math.abs(t.sim.time - readyAt) < DT / 2) atReady = t.vm.aimPointNdc().y;
  });
  assert.equal(shown[0], 'latch');
  assert.equal(shown.at(-1), 'dart');
  assert.equal(shown.lastIndexOf('latch') + 1, shown.indexOf('dart'));
  assert.ok(Math.abs(atReady - t.vm.aimPointNdc().y) < 0.04, `settled: ${atReady} vs ${t.vm.aimPointNdc().y}`);
});

test('reload choreography is finite and returns to rest as the reload ends', () => {
  const f = newReloadFrame();
  for (const id of WEAPON_IDS) {
    for (const empty of [false, true]) {
      for (let p = 0.001; p < 1; p += 0.004) {
        sampleReload(f, id, p, empty, 4);
        for (const v of [f.gun.x, f.gun.y, f.gun.z, f.gun.rx, f.gun.ry, f.gun.rz, f.bolt, f.pump, f.slide]) assert.ok(Number.isFinite(v));
        assert.ok(f.left.p.length() < 1 && f.mag.length() < 0.8, `${id} ${p}`);
      }
      sampleReload(f, id, 0.999, empty, 4);
      const rest = Math.max(Math.abs(f.gun.x), Math.abs(f.gun.y), Math.abs(f.gun.rx), Math.abs(f.gun.rz), f.mag.length(), f.pump, f.slide, f.bolt, f.left.w, f.right.w);
      assert.ok(rest < 0.01, `${id} empty=${empty} ends at rest: ${rest}`);
      assert.ok(f.magVisible && !f.spareVisible);
    }
  }
});

test('reload animation follows the simulation timer exactly', () => {
  for (const id of WEAPON_IDS) {
    const t = setup(id);
    t.play(40, () => 0);
    t.actor.weapons[0]!.ammo = 0;
    t.play(1, () => Btn.Reload);
    assert.ok(t.actor.reload, `${id} started reloading`);
    const { start, end } = t.actor.reload!;
    while (t.actor.reload) {
      t.play(1, () => 0);
      if (t.actor.reload) assert.ok(Math.abs(t.vm.probe().reload - (t.sim.time - start) / (end - start)) < 1e-9, id);
    }
    assert.ok(Math.abs(t.sim.time - end) < DT + 1e-9);
  }
});

test('world weapon models point their barrels along -Z with few draw calls', () => {
  for (const id of WEAPON_IDS) {
    const model = createWeaponModel(id, 'third');
    model.updateMatrixWorld(true);
    const box = new Box3().setFromObject(model);
    const muzzle = model.userData.muzzle as { x: number; y: number; z: number };
    assert.ok(muzzle.z < -0.1, id);
    assert.ok(Math.abs(box.min.z - muzzle.z) < 0.03, `${id} muzzle at the front: ${box.min.z} vs ${muzzle.z}`);
    assert.ok(box.max.z < 0.45, id);
    let meshes = 0;
    model.traverse((o) => {
      if (o instanceof Mesh) meshes++;
    });
    assert.ok(meshes <= 3, `${id}: ${meshes} meshes`);
  }
});

test('cancelling an inspect or a reload eases the hands back instead of snapping', () => {
  const steps = (cancel: (t: ReturnType<typeof setup>) => void, lead: (t: ReturnType<typeof setup>) => void) => {
    const t = setup('latch');
    t.play(60, () => 0);
    lead(t);
    const hand = () => (t.vm as unknown as { leftHand: { pos: { clone(): Vector3 } } }).leftHand.pos.clone();
    let last = hand();
    let worst = 0;
    cancel(t);
    const measure = () => {
      const now = hand();
      // Changing to the other weapon's grip happens with both lowered out of frame.
      if (t.vm.probe().weapon === 'latch') worst = Math.max(worst, now.distanceTo(last));
      last = now;
    };
    measure();
    t.play(20, () => 0, measure);
    return worst;
  };
  const inspect = steps(
    (t) => { t.actor.ads = 0.2; },
    (t) => { t.play(1, () => Btn.Inspect); t.play(60, () => 0); },
  );
  const swap = (t: ReturnType<typeof setup>) => { t.play(1, () => Btn.Slot2); };
  const plain = steps(swap, () => {});
  const reloading = steps(swap, (t) => { t.actor.weapons[0]!.ammo = 3; t.play(1, () => Btn.Reload); t.play(40, () => 0); });
  assert.ok(inspect < 0.12, `inspect cancel moved ${inspect} in one frame`);
  assert.ok(reloading < plain + 0.05, `reload cancel moved ${reloading} in one frame, a plain swap ${plain}`);
});

test('after a stretch without updates the arms take up the current weapon at once', () => {
  const t = setup('latch');
  t.play(60, () => 0);
  run(t.sim, 1, () => ({ held: Btn.Slot2 }));
  run(t.sim, 120);
  t.frame();
  assert.equal(t.vm.probe().weapon, 'dart');
  const first = t.vm.aimPointNdc().y;
  t.play(30, () => 0);
  assert.ok(Math.abs(t.vm.aimPointNdc().y - first) < 0.03, `no late draw: ${first} then ${t.vm.aimPointNdc().y}`);
});

test('empty hands still punch, heal and climb', () => {
  const t = setup('latch');
  t.frame();
  t.actor.weapons = [null, null];
  for (const act of [
    () => { t.actor.melee = { startedAt: t.sim.time, done: false }; },
    () => { t.actor.melee = null; t.actor.heal = { kind: 'cell', start: t.sim.time, end: t.sim.time + 2 }; },
    () => { t.actor.heal = null; t.actor.move.mantle = { kind: 'mantle', t: 0.2, duration: 0.5 } as never; },
  ]) {
    act();
    for (let i = 0; i < 30; i++) t.frame();
    const probe = t.vm.probe();
    assert.equal(probe.weapon, null);
    assert.ok(probe.finite && probe.draws > 0);
  }
});

test('every actor state animates without broken transforms, and hides when out', () => {
  const states: [string, (a: Actor, time: number) => void][] = [
    ['hip', () => {}],
    ['cell', (a, time) => { a.heal = { kind: 'cell', start: time, end: time + 2 }; }],
    ['pack', (a, time) => { a.heal = { kind: 'pack', start: time, end: time + 5 }; }],
    ['dressing', (a, time) => { a.heal = { kind: 'dressing', start: time, end: time + 4 }; }],
    ['melee', (a, time) => { a.melee = { startedAt: time, done: false }; }],
    ['throw ready', (a) => { a.ability.preview = 'throwable'; }],
    ['throwing', (a, time) => { a.throwState = { kind: 'cloud', start: time }; }],
    ['aiming ability', (a) => { a.ability.preview = 'tactical'; }],
    ['revive', (a) => { a.interaction = { kind: 'revive', progress: 1, duration: 4 } as never; }],
    ['station', (a) => { a.interaction = { kind: 'station', progress: 1, duration: 4 } as never; }],
    ['mantle', (a) => { a.move.mantle = { kind: 'mantle', t: 0.2, duration: 0.5 } as never; }],
    ['vault', (a) => { a.move.mantle = { kind: 'vault', t: 0.1, duration: 0.3 } as never; }],
    ['cable', (a) => { a.move.cable = { cableId: 0, t: 0.5, dir: 1, speed: 9 }; }],
    ['sprint', (a) => { a.move.sprinting = true; a.vel.z = -8; }],
    ['slide', (a) => { a.move.sliding = true; a.vel.z = -8; }],
    ['holstered', (a) => { a.holstered = true; a.move.sprinting = true; a.vel.z = -8; }],
    ['downed', (a) => { a.life = 'downed'; a.down = { bleed: 20, guard: 30, health: 40, guardUp: true, downedBy: null, downedAt: 0 }; }],
  ];
  for (const id of WEAPON_IDS) {
    for (const [name, apply] of states) {
      const t = setup(id);
      t.frame();
      apply(t.actor, t.sim.time);
      for (let i = 0; i < 45; i++) t.frame();
      const probe = t.vm.probe();
      assert.ok(probe.finite, `${id} ${name}`);
      assert.ok(probe.draws > 0, `${id} ${name} draws something`);
      assert.equal(probe.weapon, id);
      t.actor.life = 'out';
      t.frame();
      assert.equal(t.vm.probe().draws, 0, `${id} ${name} hidden when out`);
      t.vm.dispose();
    }
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS, WEAPON_IDS } from '../src/config/weapons';
import { DT } from '../src/config/game';
import { Btn } from '../src/sim/commands';
import { chestPos } from '../src/sim/combat/hitbox';
import { vec } from '../src/core/math';
import { aimAt, makeSim, run, seconds } from './helpers';

const IDEAL: Record<string, { hits: number; time: number }> = {
  latch: { hits: 12, time: 1.0 }, bristle: { hits: 16, time: 0.9375 }, bellows: { hits: 3, time: 1.2 },
  sounder: { hits: 5, time: 1.0 }, kiln: { hits: 10, time: 1.0 }, dart: { hits: 8, time: 1.0 },
};

test('ideal body hits and time from first hit to down match the table', () => {
  for (const id of WEAPON_IDS) {
    const loadout = { primary: id, secondary: 'dart' as const, cells: 0, packs: 0, dressings: 0, frags: 0, clouds: 0 };
    const sim = makeSim([{ squad: 0, pos: vec(0, 0.01, 10) }, { squad: 1, pos: vec(0, 0.01, 5) }], {}, loadout);
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    run(sim, seconds(1), () => ({ held: Btn.Ads }));
    let hits = 0;
    let first = -1;
    let down = -1;
    let prevShot = false;
    for (let i = 0; i < seconds(5) && down < 0; i++) {
      aimAt(a, chestPos(b));
      a.recoilPitch = a.recoilYaw = 0;
      // Automatic weapons hold the trigger; semi-automatic ones press fresh as soon as ready.
      const auto = WEAPONS[id].auto;
      const ready = sim.time + DT >= a.weapons[0]!.nextShotAt - 1e-6;
      const fire: boolean = auto || (ready && !prevShot);
      prevShot = !auto && fire;
      run(sim, 1, (x) => (x === a ? { held: Btn.Ads | (fire ? Btn.Fire : 0) } : null));
      const tickHits = sim.events.filter((e) => e.t === 'hit' && e.victim === b.id);
      if (tickHits.length) {
        if (first < 0) first = sim.time;
        hits += WEAPONS[id].pellets > 1 ? 1 : tickHits.length;
        if (WEAPONS[id].pellets > 1) assert.equal(tickHits.length, WEAPONS[id].pellets, `${id} every pellet lands`);
      }
      if (sim.events.some((e) => e.t === 'down' && e.victim === b.id)) down = sim.time;
    }
    assert.ok(down > 0, `${id} never downed`);
    assert.equal(hits, IDEAL[id]!.hits, `${id} hits`);
    assert.ok(Math.abs(down - first - IDEAL[id]!.time) <= DT + 1e-6, `${id} time ${(down - first).toFixed(4)}`);
  }
});

test('shield damage carries into health on the same shot', () => {
  const sim = makeSim([{ squad: 0 }, { squad: 1 }]);
  const b = sim.actors[1]!;
  b.shield = 5;
  sim.damage({ victim: 1, attacker: 0, amount: 39, source: 'sounder', part: 'body', pos: b.pos, from: null });
  run(sim, 1);
  assert.equal(b.shield, 0);
  assert.equal(b.health, 66);
  assert.ok(sim.events.some((e) => e.t === 'shieldBreak'));
});

test('a target behind solid cover takes no damage, at every stance', () => {
  for (const crouch of [false, true]) {
    const sim = makeSim([{ squad: 0, pos: vec(30, 0.01, 0) }, { squad: 1, pos: vec(30, 0.01, -8) }]);
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    run(sim, seconds(0.5), (x) => ({ held: crouch ? Btn.Crouch : 0 }));
    for (let i = 0; i < seconds(2); i++) {
      aimAt(a, chestPos(b));
      run(sim, 1, (x) => (x === a ? { held: Btn.Fire | (crouch ? Btn.Crouch : 0) } : { held: crouch ? Btn.Crouch : 0 }));
    }
    assert.equal(b.health + b.shield, 175, `crouch=${crouch}`);
  }
});

test('the muzzle path is checked: cover between muzzle and target intercepts', () => {
  // The eye clears a 1.5 m wall, the lower muzzle does not; a railing intercepts too.
  for (const [x, z, mat] of [[45, -4.0, 'concrete'], [36, -4.0, 'rail']] as const) {
    const sim = makeSim([{ squad: 0, pos: vec(x, 0.01, z) }, { squad: 1, pos: vec(x, 0.01, -12) }]);
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    const crouch = mat === 'rail' ? Btn.Crouch : 0;
    run(sim, seconds(0.5), (x) => (x === a ? { held: crouch } : null));
    let blocked = 0;
    for (let i = 0; i < 40; i++) {
      aimAt(a, chestPos(b));
      a.recoilPitch = a.recoilYaw = 0;
      run(sim, 1, (x) => (x === a ? { held: crouch | Btn.Fire } : null));
      blocked += sim.events.filter((e) => e.t === 'impact' && e.mat === mat).length;
    }
    assert.ok(blocked > 0, `${mat} should intercept rounds`);
    if (mat === 'concrete') assert.equal(b.health + b.shield, 175);
  }
});

test('cancelled reload moves no ammo; a completed one moves it exactly once', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  const w = a.weapons[0]!;
  w.ammo = 4;
  const reserve = a.ammo.light;
  run(sim, 1, () => ({ pressed: Btn.Reload }));
  run(sim, seconds(1), () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Melee }));
  run(sim, seconds(2), () => ({}));
  assert.equal(w.ammo, 4);
  assert.equal(a.ammo.light, reserve);
  run(sim, 1, () => ({ pressed: Btn.Reload }));
  run(sim, seconds(3), () => ({}));
  assert.equal(w.ammo, 24);
  assert.equal(a.ammo.light, reserve - 20);
});

test('rapid swapping does not bypass the pump cooldown or duplicate ammo', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  run(sim, 1, () => ({ pressed: Btn.Slot2 }));
  run(sim, seconds(0.6), () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  const next = a.weapons[1]!.nextShotAt;
  run(sim, 1, () => ({ pressed: Btn.Slot1 }));
  run(sim, 1, () => ({ pressed: Btn.Slot2 }));
  run(sim, 2, () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  assert.equal(a.weapons[1]!.ammo, 4, 'no second blast before the pump is ready');
  assert.ok(a.weapons[1]!.nextShotAt === next);
});

test('a held trigger repeats only on automatic weapons', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  run(sim, 1, () => ({ pressed: Btn.Slot2 }));
  run(sim, seconds(0.6), () => ({}));
  run(sim, seconds(2), () => ({ held: Btn.Fire }));
  assert.equal(a.weapons[1]!.ammo, 4);
});

test('the fire latch needs a release before firing again', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  a.fireLatch = true;
  a.heldButtons = Btn.Fire;
  run(sim, seconds(1), () => ({ held: Btn.Fire }));
  assert.equal(a.weapons[0]!.ammo, 24);
  run(sim, 2, () => ({}));
  run(sim, 2, () => ({ held: Btn.Fire }));
  assert.ok(a.weapons[0]!.ammo < 24);
});

test('consumables apply and spend together on the final tick; firing interrupts', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  a.shield = 10;
  run(sim, 1, () => ({ pressed: Btn.Heal }));
  assert.equal(a.heal?.kind, 'pack');
  const end = a.heal!.end;
  while (sim.time + DT < end - 1e-6) run(sim, 1, () => ({}));
  assert.equal(a.shield, 10);
  assert.equal(a.items.pack, 1);
  run(sim, 1, () => ({}));
  assert.equal(a.shield, a.maxShield);
  assert.equal(a.items.pack, 0);
  a.shield = 10;
  run(sim, 1, () => ({ pressed: Btn.Heal }));
  run(sim, seconds(1), () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  run(sim, seconds(3), () => ({}));
  assert.equal(a.shield, 10);
  assert.equal(a.items.cell, 3, 'no cell spent on a cancelled use');
});

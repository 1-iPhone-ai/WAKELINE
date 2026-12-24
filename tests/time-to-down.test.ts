/**
 * Measured time to down the range's strafing targets at 5, 25 and 70 m, misses included, set
 * against the ideal table. The shooter is a plain model of a decent player: it sees the target a
 * little late, leads from what it saw, wanders around that point and counters most of the recoil.
 * The table is printed with the test output (`node --import tsx --test tests/time-to-down.test.ts`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DT } from '../src/config/game';
import { WEAPON_IDS, WEAPONS } from '../src/config/weapons';
import type { WeaponId } from '../src/config/weapons';
import { addS, clone, DEG, pitchFromDir, sub, vec, wrapAngle, yawFromDir } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { buildRangeMap } from '../src/maps/range';
import { FIRING_X, TARGETS } from '../src/maps/range/layout';
import { applyLoadout, eyePos, newMoveState } from '../src/sim/actor';
import { chestPos } from '../src/sim/combat/hitbox';
import { Btn, emptyCommand } from '../src/sim/commands';
import { createRangeRules, idealDown, PLAYER_ID } from '../src/sim/modes/range';
import type { LastDown } from '../src/sim/modes/range';
import { Sim } from '../src/sim/sim';

/** Seconds the shooter's picture of the target is behind the truth. */
const LAG = 0.15;
/** Hand wander about the aim point, unmagnified (standard deviation; a sight's zoom narrows it), and how fast it drifts. */
const WANDER = 0.55 * DEG;
const DRIFT = 0.2;
/** Share of the recoil the shooter pulls back down. */
const RECOIL_CONTROL = 0.8;
const TRIALS = 8;
const GIVE_UP = 20;

interface Result {
  downs: number;
  /** Medians over the downs; null when it never dropped. */
  time: number | null;
  fromHit: number | null;
  /** Shots landed out of shots fired, over every trial that ended in a down. */
  accuracy: number | null;
}

const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1]!;

function measure(weapon: WeaponId, distance: number, seed: number, after?: (sim: Sim, rules: ReturnType<typeof createRangeRules>) => void): Result {
  const rules = createRangeRules({ specialist: 'skiff', human: true, thirdParty: false, squads: 1, drill: false, round: 1, score: [] });
  const sim = new Sim(buildRangeMap(), rules, seed);
  const me = sim.actor(PLAYER_ID)!;
  const spec = TARGETS.find((t) => t.distance === distance)!;
  const target = sim.actors.find((a) => a.name === spec.name)!;
  const rng = new Rng(seed * 977 + distance);
  const downs: LastDown[] = [];
  const equip = () => {
    applyLoadout(me, { primary: weapon, secondary: 'dart', cells: 0, packs: 0, dressings: 0, frags: 0, clouds: 0 });
    // Plenty of spare rounds: ammunition pressure is not what this measures.
    me.ammo[WEAPONS[weapon].ammo] = 999;
  };
  for (let trial = 0; trial < TRIALS; trial++) {
    Object.assign(me.pos, vec(FIRING_X - 0.5, 0.01, spec.anchor.z));
    Object.assign(me.prevPos, me.pos);
    me.move = newMoveState(me.pos);
    equip();
    // Aim in, weapon up, while the target strafes on and heals from the last trial.
    const seen: { pos: Vec3; vel: Vec3 }[] = [];
    let errYaw = 0;
    let errPitch = 0;
    const tick = (firing: boolean) => {
      seen.push({ pos: chestPos(target), vel: clone(target.vel) });
      const late = seen[Math.max(0, seen.length - 1 - Math.round(LAG / DT))]!;
      const gun = me.weapons[me.active]!;
      const eye = eyePos(me);
      const flight = Math.hypot(late.pos.x - eye.x, late.pos.z - eye.z) / WEAPONS[weapon].speed;
      const aim = sub(addS(late.pos, late.vel, LAG + flight), eye);
      const keep = Math.exp(-DT / DRIFT);
      const kick = WANDER * WEAPONS[weapon].adsZoom * Math.sqrt(1 - keep * keep);
      errYaw = errYaw * keep + rng.gaussian() * kick;
      errPitch = errPitch * keep + rng.gaussian() * kick;
      const c = emptyCommand();
      c.dYaw = wrapAngle(yawFromDir(aim) + errYaw - me.yaw - me.recoilYaw * RECOIL_CONTROL);
      c.dPitch = pitchFromDir(aim) + errPitch - me.pitch - me.recoilPitch * RECOIL_CONTROL;
      // Automatic fire is held; semi-automatic and pump guns are pressed again as soon as ready.
      const ready = sim.time + DT >= gun.nextShotAt - 1e-6;
      const trigger = firing && gun.ammo > 0 && (WEAPONS[weapon].auto || (ready && !(me.heldButtons & Btn.Fire)));
      c.held = Btn.Ads | (trigger ? Btn.Fire : 0) | (gun.ammo === 0 && !me.reload ? Btn.Reload : 0);
      c.pressed = c.held & ~me.heldButtons;
      c.released = me.heldButtons & ~c.held;
      sim.step(new Map([[me.id, c]]));
    };
    for (let i = 0; i < 4 / DT && (target.life !== 'alive' || i < 1 / DT); i++) tick(false);
    assert.equal(target.life, 'alive');
    const before = rules.state.lastDown;
    for (let i = 0; i < GIVE_UP / DT && target.life === 'alive'; i++) tick(true);
    const done = rules.state.lastDown;
    if (done && done !== before) {
      downs.push(done);
      after?.(sim, rules);
    }
    // Let go, and let a target that survived heal and forget the attempt.
    for (let i = 0; i < 3.5 / DT; i++) tick(false);
  }
  const all = (f: (d: LastDown) => number) => downs.reduce((n, d) => n + f(d), 0);
  return {
    downs: downs.length,
    time: downs.length ? median(downs.map((d) => d.time)) : null,
    fromHit: downs.length ? median(downs.map((d) => d.fromHit)) : null,
    accuracy: downs.length ? all((d) => d.hits) / all((d) => d.shots) : null,
  };
}

test('time to down strafing targets at 5, 25 and 70 m, misses included', (t) => {
  const show = (r: Result) =>
    r.time === null ? `none in ${GIVE_UP} s` : `${r.time.toFixed(2)} s / ${r.fromHit!.toFixed(2)} s, ${Math.round(r.accuracy! * 100)}%, ${r.downs}/${TRIALS}`;
  t.diagnostic('weapon | ideal from first hit | 5 m | 25 m | 70 m   (from first shot / from first hit, shots landed, downs)');
  for (const id of WEAPON_IDS) {
    const ideal = idealDown(id);
    const at = [5, 25, 70].map((d) => measure(id, d, 41));
    t.diagnostic(`${WEAPONS[id].name} | ${ideal.time.toFixed(2)} s, ${ideal.hits} hits | ${at.map(show).join(' | ')}`);
    assert.equal(at[0]!.downs, TRIALS, `${id} fails to down the 5 m target`);
    for (const r of at) {
      if (r.time === null) continue;
      assert.ok(r.fromHit! <= r.time + 1e-9 && r.accuracy! > 0 && r.accuracy! <= 1, `${id}: ${JSON.stringify(r)}`);
    }
    // Misses cost time: up close the measured figure is near the ideal, never under a tick of it.
    assert.ok(at[0]!.time! >= ideal.time - DT - 1e-6, `${id} beat the ideal at 5 m: ${at[0]!.time}`);
  }
});

test('the range readout shows the time from the first shot, shots landed and the ideal', () => {
  const lines: string[] = [];
  measure('latch', 25, 41, (sim, rules) => lines.push(...rules.hud!(sim, PLAYER_ID).lines));
  const shown = lines.find((l) => l.startsWith('Last down: 25 m'));
  const match = /^Last down: 25 m in (\d+\.\d\d) s from first shot, (\d+)\/(\d+) hit$/.exec(shown ?? '');
  assert.ok(match, `${shown}`);
  const [time, hits, shots] = match.slice(1).map(Number) as [number, number, number];
  assert.ok(hits >= idealDown('latch').hits && shots > hits && time > idealDown('latch').time, shown);
  assert.ok(lines.some((l) => /^First hit to down \d+\.\d\d s · Latch ideal 1\.00 s \(12 hits\)$/.test(l)), lines.join(' | '));
});

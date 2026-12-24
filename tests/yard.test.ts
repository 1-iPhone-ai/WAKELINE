/** Echo Yard places three sensors or none: a short yard is never bought with the full recharge. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ABILITY } from '../src/config/abilities';
import { distance, vec } from '../src/core/math';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { abilityPreview } from '../src/sim/abilities';
import { Btn } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import type { Sim } from '../src/sim/sim';
import type { MapDef } from '../src/world/map';
import { MapBuilder } from '../src/world/map';
import { aimAt, makeSim, run } from './helpers';

/** A 3 m wide walk over a drop, and a 2 m stub of pier with its own block to aim from. */
function narrow(): MapDef {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-60, -30, -60), max: vec(60, 30, 60) }, -25);
  b.box(-1.5, -1, -9, 1.5, 0, 9, 'concrete');
  b.box(19, -1, -1, 21, 0, 1, 'concrete');
  b.box(18, -1, 7, 22, 0, 11, 'concrete');
  b.spawn('a', 0, 0.01, 7, 0);
  return b.build();
}

function click(sim: Sim, button: number): GameEvent[] {
  const events: GameEvent[] = [];
  run(sim, 1, () => ({ pressed: button }));
  events.push(...sim.events);
  run(sim, 1);
  events.push(...sim.events);
  return events;
}

test('echo yard: where the triangle does not fit, three spots are still found', () => {
  const sim = makeSim([{ squad: 0, specialist: 'gauge', pos: { x: 0, y: 0.01, z: 7 } }], {}, undefined, narrow());
  const me = sim.actor(0)!;
  me.ability.ultimateReadyAt = 0;
  aimAt(me, vec(0, 0, 0));
  click(sim, Btn.Ultimate);
  const p = abilityPreview(sim, me)!;
  assert.ok(p.valid, p.reason);
  assert.equal(p.points.length, 3);
  for (const s of p.points) assert.ok(Math.abs(s.x) <= 1.5 && Math.abs(s.z) <= 9 && Math.abs(s.y) < 0.01, 'on the walk');
  for (let i = 0; i < 3; i++) for (let k = i + 1; k < 3; k++) assert.ok(distance(p.points[i]!, p.points[k]!) >= ABILITY.yardMinGap);
  click(sim, Btn.Fire);
  assert.equal(sim.devices.filter((d) => d.kind === 'sensor').length, 3);
  assert.ok(me.ability.ultimateReadyAt > sim.time + 50);
});

test('echo yard: with room for fewer than three it refuses and keeps the charge', () => {
  const sim = makeSim([{ squad: 0, specialist: 'gauge', pos: { x: 20, y: 0.01, z: 9 } }], {}, undefined, narrow());
  const me = sim.actor(0)!;
  me.ability.ultimateReadyAt = 0;
  aimAt(me, vec(20, 0, 0));
  click(sim, Btn.Ultimate);
  assert.equal(abilityPreview(sim, me)!.reason, 'Not enough open ground');
  const events = click(sim, Btn.Fire);
  assert.ok(events.some((e) => e.t === 'abilityFail' && e.reason === 'Not enough open ground'));
  assert.equal(sim.devices.length, 0);
  assert.equal(me.ability.ultimateReadyAt, 0);
});

test('echo yard: every placement the preview accepts on Breakwater has three separate spots', () => {
  const sim = makeSim([{ squad: 0, specialist: 'gauge' }], {}, undefined, buildBreakwaterMap());
  const me = sim.actor(0)!;
  me.ability.preview = 'ultimate';
  let accepted = 0;
  for (let x = -44; x <= 44; x += 8) {
    for (let z = -36; z <= 36; z += 8) {
      const g = sim.world.groundAt(x, 8, z, 12);
      if (!g) continue;
      for (let h = 0; h < 8; h++) {
        me.pos = vec(x, g.y + 0.01, z);
        me.yaw = (h * Math.PI) / 4;
        me.pitch = -0.2;
        const p = abilityPreview(sim, me)!;
        if (!p.valid) continue;
        accepted++;
        assert.equal(p.points.length, 3, `from (${x}, ${z}) heading ${h}`);
        for (let i = 0; i < 3; i++) for (let k = i + 1; k < 3; k++) assert.ok(distance(p.points[i]!, p.points[k]!) >= ABILITY.yardMinGap);
      }
    }
  }
  assert.ok(accepted > 300, `only ${accepted} placements accepted`);
});

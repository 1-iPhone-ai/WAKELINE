/** Specialist descriptions, durations and the remaining time of a deployed ability. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPECIALIST_IDS, SPECIALISTS } from '../src/config/specialists';
import { vec } from '../src/core/math';
import type { Device } from '../src/sim/types';
import { kitLines, liveSeconds } from '../src/ui/kit';
import { makeSim } from './helpers';

test('every specialist kit names all three parts, with durations and recharges', () => {
  for (const id of SPECIALIST_IDS) {
    const s = SPECIALISTS[id];
    const [passive, tactical, ultimate] = kitLines(id);
    assert.deepEqual([passive!.name, tactical!.name, ultimate!.name], [s.passive.name, s.tactical.name, s.ultimate.name]);
    for (const line of [passive!, tactical!, ultimate!]) assert.ok(line.text.length > 10 && !/\(\d+ s\)/.test(line.text), line.text);
    for (const [line, a] of [[tactical!, s.tactical], [ultimate!, s.ultimate]] as const) {
      assert.match(line.timing, new RegExp(`\\b${a.cooldown} s recharge`));
      if (a.duration >= 2) assert.match(line.timing, new RegExp(`lasts ${a.duration} s`));
      else assert.doesNotMatch(line.timing, /lasts/);
    }
  }
});

test('a deployed ability reports the time it has left, only to its owner and slot', () => {
  const sim = makeSim([{ squad: 0, specialist: 'gauge' }, { squad: 0, specialist: 'gauge' }]);
  const device = (kind: Device['kind'], owner: number, until: number, hp = 1): Device => (
    { id: sim.devices.length + 1, kind, owner, squad: 0, pos: vec(), end: null, dir: null, hp, born: 0, until, footprints: [] }
  );
  sim.time = 5;
  sim.devices.push(device('thread', 0, 12), device('sensor', 0, 9), device('sensor', 0, 11), device('sensor', 1, 30), device('gust', 0, 30, 0));
  assert.equal(liveSeconds(sim, 0, 'gauge', 'tactical'), 7);
  assert.equal(liveSeconds(sim, 0, 'gauge', 'ultimate'), 6, 'the last of the three sensors');
  assert.equal(liveSeconds(sim, 1, 'gauge', 'tactical'), 0);
  assert.equal(liveSeconds(sim, 0, 'skiff', 'ultimate'), 0, 'a destroyed lane is gone');
  assert.equal(liveSeconds(sim, 0, 'skiff', 'tactical'), 0, 'an instant turn leaves nothing');
});

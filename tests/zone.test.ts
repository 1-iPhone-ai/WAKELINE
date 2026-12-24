/**
 * Zone announcements: every circle sits inside the last on ground that can be walked to, without
 * searching the map for a path while the match is running.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNav } from '../src/ai/nav';
import { TRIOS } from '../src/config/tuning';
import { hdistance, vec } from '../src/core/math';
import { buildBasinMap } from '../src/maps/basin';
import { createTriosRules } from '../src/sim/modes/trios';
import { Front } from '../src/sim/modes/trios-zone';
import { Sim } from '../src/sim/sim';
import type { Circle } from '../src/sim/types';

test('zone: each announced circle is nested, walkable to and cheap to choose', () => {
  const map = buildBasinMap();
  const nav = buildNav(map);
  const from = map.stations[0]!.pos;
  let traces = 0;
  let moved = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const sim = new Sim(map, createTriosRules({ specialist: 'skiff', human: false, thirdParty: false, squads: 6, drill: false, round: 1, score: [] }), seed);
    const groundAt = sim.world.groundAt.bind(sim.world);
    sim.world.groundAt = (...args) => (traces++, groundAt(...args));
    const front = new Front();
    front.init(sim);
    for (const phase of TRIOS.zone.phases) {
      sim.time = phase.announce;
      const prev: Circle = { ...sim.zone!.current };
      traces = 0;
      front.update(sim, 6);
      const next = sim.zone!.next;
      // A walk of at most 40 m in quarter metre strides for each of 32 draws, and no search.
      assert.ok(traces <= 32 * 160, `seed ${seed}: ${traces} ground traces`);
      assert.ok(Math.hypot(next.x - prev.x, next.z - prev.z) + next.r <= prev.r + 0.01, `seed ${seed}: not nested`);
      if (next.x !== prev.x || next.z !== prev.z) moved++;
      // Some surface under the centre is one a walker can reach (it may lie under a roof).
      let reached = false;
      for (let y = 3; y >= -3 && !reached; y -= 0.5) {
        const g = sim.world.groundAt(next.x, y + 0.05, next.z, 0.6);
        const node = g && nav.nearest(vec(next.x, g.y, next.z));
        reached = !!node && hdistance(node, vec(next.x, 0, next.z)) < 1.5 && Math.abs(node.y - g!.y) < 1 &&
          !!nav.findPath(from, node, undefined, { walkOnly: true });
      }
      assert.ok(reached, `seed ${seed}: nobody can walk to (${next.x.toFixed(1)}, ${next.z.toFixed(1)})`);
      sim.zone!.current = { ...next };
    }
  }
  assert.ok(moved > 6 * TRIOS.zone.phases.length * 0.8, `only ${moved} circles moved`);
});

test('layering: the simulation does not depend on the bots', () => {
  const root = fileURLToPath(new URL('../src/sim', import.meta.url));
  for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!name.endsWith('.ts')) continue;
    assert.doesNotMatch(readFileSync(join(root, name), 'utf8'), /from '(\.\.\/)+ai\//, `${name} imports from src/ai`);
  }
});

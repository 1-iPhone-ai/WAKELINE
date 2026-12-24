/**
 * What a ping marks: the view ray passes glass and rails, a tagged deck takes the mark for its
 * edge and the air over it, and a downed ally only takes it when the view is really on them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { vec, hdistance, lerp } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { eyePos } from '../src/sim/actor';
import { chestPos } from '../src/sim/combat/hitbox';
import { sightClear } from '../src/sim/combat/vision';
import { createSkirmishRules } from '../src/sim/modes/skirmish';
import { Sim } from '../src/sim/sim';
import { handlePing } from '../src/sim/squad/ping';
import type { Actor, PingMark } from '../src/sim/types';
import { Flag } from '../src/world/brush';
import { aimAt } from './helpers';

const map = buildBreakwaterMap();

/** The prepared rescue start, one step in, so the teammate is down. */
function drill(): { sim: Sim; you: Actor; ally: Actor } {
  const sim = new Sim(map, createSkirmishRules({ specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill: true, round: 1, score: [] }), 7);
  sim.step(new Map());
  return { sim, you: sim.actors[0]!, ally: sim.actors[1]! };
}

function pingAt(sim: Sim, a: Actor, p: Vec3): PingMark {
  a.pingTimes = [];
  aimAt(a, p);
  const mark = handlePing(sim, a, 'auto');
  assert.ok(mark, 'ping refused');
  return mark;
}

/** Floor, front edge, rail, windscreen and the air over the walkway deck, clear of the enemy on it. */
const WALKWAY: readonly Vec3[] = [-16, -11, -4, 2, 5].flatMap((x) => [
  vec(x, 3.2, -27.5), vec(x, 3.1, -26), vec(x, 4.1, -26.05), vec(x, 4.4, -27),
]);

test('ping: the drill line "cover the upper walkway" can be marked from the start and the ramp head', () => {
  const { sim, you } = drill();
  const start = vec(you.pos.x, you.pos.y, you.pos.z);
  for (const from of [start, vec(0, 2.41, 14.6)]) {
    you.pos = from;
    // Only points with nothing solid in the way (the west turbine hides part of the walkway).
    const shown = WALKWAY.filter((p) => sim.world.lineClear(eyePos(you), lerp(p, eyePos(you), 0.002), Flag.Sight));
    assert.ok(shown.length >= 12, `only ${shown.length} points in view`);
    for (const p of shown) {
      const mark = pingAt(sim, you, p);
      const where = `from (${from.x}, ${from.z}) at (${p.x}, ${p.y}, ${p.z}): ${mark.kind} (${mark.pos.x.toFixed(1)}, ${mark.pos.y.toFixed(1)}, ${mark.pos.z.toFixed(1)})`;
      assert.equal(mark.kind, 'route', where);
      assert.ok(Math.abs(mark.pos.y - 3.2) < 0.01, where);
      assert.ok(mark.pos.z >= -29 && mark.pos.z <= -26, where);
      assert.ok(Math.abs(mark.pos.x - p.x) < 2.5, where);
    }
  }
});

test('ping: a downed teammate takes the mark only when the view is on them and they can be seen', () => {
  const { sim, you, ally } = drill();
  const on = pingAt(sim, you, chestPos(ally));
  assert.equal(on.kind, 'revive');
  assert.equal(on.target, ally.id);

  // A little off them, at the ground beside them: still a call for them.
  const beside = pingAt(sim, you, vec(ally.pos.x + 3, 0, ally.pos.z));
  assert.equal(beside.kind, 'revive', 'nothing farther is under the crosshair');

  // Over their head at the far walkway: the walkway, not them.
  const past = pingAt(sim, you, vec(ally.pos.x + 1, 3.2, -27.5));
  assert.equal(past.kind, 'route');

  // Behind the winch: aiming straight at where they lie does not call for someone out of sight.
  you.pos = vec(2, 0.01, -24);
  assert.ok(hdistance(you.pos, ally.pos) < 10 && !sightClear(sim, eyePos(you), chestPos(ally)), 'the winch hides them from here');
  assert.notEqual(pingAt(sim, you, chestPos(ally)).kind, 'revive');
});

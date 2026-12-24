/** Two bots bound for the same cable must not hold each other off the takeoff. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NavStats } from '../src/ai/nav';
import { buildNav } from '../src/ai/nav';
import { Steering } from '../src/ai/steering';
import { hdistance, vec } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { makeSim, seconds } from './helpers';

/** Two decks with open air between them: the cable is the only way across. */
function gap(): MapDef {
  const b = new MapBuilder('gap', 'Gap', { min: vec(-30, -10, -12), max: vec(30, 20, 12) }, -8);
  b.box(-24, -1, -8, -7, 0, 8, 'concrete');
  b.box(7, -1, -8, 24, 0, 8, 'concrete');
  b.cable(-7.5, 2.3, 0, 7.5, 2.3, 0);
  return b.build();
}

for (const offset of [0.4, 0.3]) {
  test(`cable: two bots ${offset * 2} m apart astride the takeoff both get across`, () => {
    const map = gap();
    const sim = makeSim(
      // Either side of the boarding point under the near end of the cable.
      [{ squad: 0, pos: vec(-7.2, 0.01, -0.25 - offset) }, { squad: 0, pos: vec(-7.3, 0.01, -0.25 + offset) }],
      {}, undefined, map,
    );
    const nav = buildNav(map);
    const stats: NavStats = { stalls: 0, replans: 0, unexpectedFalls: 0 };
    const bots = sim.actors.map((a) => ({ a, steer: new Steering(nav, stats, new Rng(a.id + 1)) }));
    const goals = [vec(16, 0, -2), vec(16, 0, 2)];
    for (let t = 0; t < seconds(12); t++) {
      const cmds = new Map<number, Command>();
      for (const [i, { a, steer }] of bots.entries()) {
        const cmd = emptyCommand();
        steer.setDestination(goals[i]!, 0.5);
        const travel = steer.travel(sim, a, cmd, a.yaw, false, false);
        // Turn the body the way the route asks, as the bot brain does.
        const face = travel.faceYaw ?? travel.travelYaw;
        if (face !== null) cmd.dYaw = Math.atan2(Math.sin(face - a.yaw), Math.cos(face - a.yaw)) * 0.3;
        steer.separate(sim, a, cmd, a.yaw, sim.actors);
        cmds.set(a.id, cmd);
      }
      sim.step(cmds);
    }
    for (const { a } of bots) assert.ok(hdistance(a.pos, goals[a.id]!) < 3, `${a.name} is still at x=${a.pos.x.toFixed(1)}, z=${a.pos.z.toFixed(1)}`);
  });
}

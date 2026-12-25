/** Two bots that reach a doorway side by side must not hold each other against its jambs. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildNav } from '../src/ai/nav';
import { Steering } from '../src/ai/steering';
import { hdir, vec, yawFromDir } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { makeSim, seconds } from './helpers';

/** A wall with an open doorway shaped like the pump house's: 1.6 m wide in 0.4 m of masonry. */
function wall(): MapDef {
  const b = new MapBuilder('doorway', 'Doorway', { min: vec(-20, -5, -20), max: vec(20, 20, 20) });
  b.box(-20, -1, -20, 20, 0, 20, 'concrete');
  b.box(-0.2, 0, -20, 0.2, 3.7, -0.8, 'concrete');
  b.box(-0.2, 0, 0.8, 0.2, 3.7, 20, 'concrete');
  return b.build();
}
const MAP = wall();

// Against the wall, each a few centimetres wide of the opening, as two bots were found.
for (const wide of [0.48, 0.5]) {
  test(`doorway: two bots ${wide * 2} m abreast on the jambs both get through`, () => {
    const sim = makeSim([{ squad: 0, pos: vec(-0.551, 0.01, -wide) }, { squad: 0, pos: vec(-0.551, 0.01, wide) }], {}, undefined, MAP);
    const nav = buildNav(MAP);
    const bots = sim.actors.map((a) => ({ a, steer: new Steering(nav, { stalls: 0, replans: 0, unexpectedFalls: 0 }, new Rng(a.id + 1)) }));
    for (let t = 0; t < seconds(2); t++) {
      const cmds = new Map<number, Command>();
      for (const { a, steer } of bots) {
        // The course a route through the door gives: onward, and in toward the middle of it.
        a.yaw = yawFromDir(hdir(a.pos, vec(a.pos.x + 1.25, 0, 0)));
        const cmd = emptyCommand();
        cmd.moveY = 1;
        steer.separate(sim, a, cmd, a.yaw, sim.actors);
        cmds.set(a.id, cmd);
      }
      sim.step(cmds);
    }
    for (const { a } of bots) assert.ok(a.pos.x > 0.6, `${a.name} is still at x=${a.pos.x.toFixed(3)}, z=${a.pos.z.toFixed(3)}`);
  });
}

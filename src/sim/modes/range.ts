/** Placeholder range rules; the intake course replaces them. */
import { applyLoadout, newActor } from '../actor';
import type { ModeRules, RulesSetup } from '../mode';
import type { Sim } from '../sim';

export function createRangeRules(setup: RulesSetup): ModeRules {
  return {
    id: 'range',
    allowReturns: false,
    init(sim: Sim) {
      const spawn = sim.map.spawns.player![0]!;
      const a = newActor({ id: 0, squad: 0, name: 'You', human: setup.human, specialist: setup.specialist, pos: spawn.pos, yaw: spawn.yaw });
      applyLoadout(a, { primary: 'latch', secondary: 'bellows', cells: 4, packs: 2, dressings: 2, frags: 2, clouds: 2 });
      sim.actors.push(a);
    },
  };
}

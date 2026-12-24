/** Minimal rules used by unit tests: actors are created from a plain list. */
import type { ActorSpec } from '../actor';
import { applyLoadout, newActor } from '../actor';
import type { Loadout } from '../actor';
import type { ModeRules } from '../mode';
import type { Sim } from '../sim';

export const TEST_LOADOUT: Loadout = { primary: 'latch', secondary: 'bellows', cells: 3, packs: 1, dressings: 1, frags: 1, clouds: 1 };

export function testRules(specs: Partial<ActorSpec>[], loadout: Loadout = TEST_LOADOUT): ModeRules {
  return {
    id: 'test',
    allowReturns: false,
    init(sim: Sim) {
      specs.forEach((s, i) => {
        const a = newActor({
          id: i, squad: s.squad ?? i, name: s.name ?? `T${i}`, human: s.human ?? false,
          specialist: s.specialist ?? 'skiff', pos: s.pos ?? { x: i * 3, y: 0.01, z: 0 }, yaw: s.yaw ?? 0,
        });
        applyLoadout(a, loadout);
        sim.actors.push(a);
      });
    },
  };
}

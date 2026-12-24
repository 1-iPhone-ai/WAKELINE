/** Bot director stub; replaced by the full AI. */
import type { BotDirector } from '../app/contracts';
import { emptyCommand } from '../sim/commands';
import type { Command } from '../sim/commands';
import type { Sim } from '../sim/sim';

export type Difficulty = 'easy' | 'normal' | 'hard';

export function createBotDirector(_opts: { difficulty: Difficulty; seed: number }): BotDirector {
  return {
    think(sim: Sim, out: Map<number, Command>) {
      for (const a of sim.actors) if (!a.human) out.set(a.id, emptyCommand());
    },
    debug: () => null,
  };
}

/** Rules that differ between the range, skirmishes and trios. Everything else is shared. */
import type { Command, CommandAction } from './commands';
import type { Actor, InteractCandidate, Interaction } from './types';
import type { Sim } from './sim';

export interface ModeRules {
  readonly id: 'range' | 'skirmish' | 'trios' | 'test';
  readonly allowReturns: boolean;
  /** Create actors and the initial world state. */
  init(sim: Sim): void;
  preStep?(sim: Sim, cmds: ReadonlyMap<number, Command>): void;
  postStep?(sim: Sim): void;
  /** Extra interaction targets (loot, flight logs, launch stations...). */
  candidates?(sim: Sim, actor: Actor): InteractCandidate[];
  completeInteraction?(sim: Sim, actor: Actor, it: Interaction): void;
  cancelInteraction?(sim: Sim, actor: Actor, it: Interaction): void;
  handleAction?(sim: Sim, actor: Actor, action: CommandAction): boolean;
  onDown?(sim: Sim, victim: Actor, attacker: number | null): void;
  onElim?(sim: Sim, victim: Actor, attacker: number | null): void;
  onSquadOut?(sim: Sim, squad: number): void;
}

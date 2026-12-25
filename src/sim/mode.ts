/** Rules that differ between the range, skirmishes and trios. Everything else is shared. */
import type { SpecialistId } from '../config/specialists';
import type { Command, CommandAction } from './commands';
import type { Actor, InteractCandidate, Interaction } from './types';
import type { Sim } from './sim';

/** What a mode needs to know to set up its actors and world. */
export interface RulesSetup {
  /** The player's specialist (chosen first; allies fill the others). */
  specialist: SpecialistId;
  /** False for all-bot matches: no actor is marked human. */
  human: boolean;
  thirdParty: boolean;
  squads: number;
  /** Prepared rescue start instead of a fresh round. */
  drill: boolean;
  round: number;
  /** Round wins so far per squad, for side swaps. */
  score: readonly number[];
}

/** What the HUD shows for the current mode. */
export interface ModeHud {
  headline?: string;
  objective?: string;
  /** Seconds remaining, if the mode is timed. */
  timer?: number;
  banner?: string;
  lines: string[];
  squadsLeft?: number;
}

export interface RoundOutcome {
  /** Winning squad, or null for a draw. */
  winner: number | null;
  reason: string;
}

export interface ModeRules {
  readonly id: 'range' | 'skirmish' | 'trios' | 'test';
  readonly allowReturns: boolean;
  /**
   * Two squads start apart with the same kit: bots hold their ground behind cover, recharge, and
   * press only with an edge. Off in the rescue drill, where the fight is already one-sided.
   */
  readonly mirrored?: boolean;
  /** Create actors and the initial world state. */
  init(sim: Sim): void;
  preStep?(sim: Sim, cmds: ReadonlyMap<number, Command>): void;
  /**
   * Drive a specific actor from the mode itself (range demonstrator). It goes through the same
   * movement and combat rules as any other command. Return null to leave the actor alone.
   */
  scriptedCommand?(sim: Sim, actor: Actor): Command | null;
  postStep?(sim: Sim): void;
  /** Extra interaction targets (loot, flight logs, launch stations...). */
  candidates?(sim: Sim, actor: Actor): InteractCandidate[];
  completeInteraction?(sim: Sim, actor: Actor, it: Interaction): void;
  cancelInteraction?(sim: Sim, actor: Actor, it: Interaction): void;
  handleAction?(sim: Sim, actor: Actor, action: CommandAction): boolean;
  onDown?(sim: Sim, victim: Actor, attacker: number | null): void;
  onElim?(sim: Sim, victim: Actor, attacker: number | null): void;
  onSquadOut?(sim: Sim, squad: number): void;
  hud?(sim: Sim, viewer: number): ModeHud;
  /** Non-null once the round (or match) is decided. */
  outcome?(sim: Sim): RoundOutcome | null;
}

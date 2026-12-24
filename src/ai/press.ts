/**
 * Putting the interact button on a chosen thing. Loot underfoot can outrank the door or log a bot
 * means to use, so it cycles to the right target first, as a player would.
 */
import { Btn } from '../sim/commands';
import type { Command } from '../sim/commands';
import type { Sim } from '../sim/sim';
import { candidates, currentTarget } from '../sim/squad/interact';
import type { Actor, InteractCandidate } from '../sim/types';

/** Press interact on the candidate of this kind and id. False if it is not on offer. */
export function pressFor(sim: Sim, me: Actor, cmd: Command, kind: InteractCandidate['kind'], id: number): boolean {
  // Still held from the last press: the sim would ignore another one.
  if (me.heldButtons & Btn.Interact) return false;
  const current = currentTarget(sim, me);
  if (current?.kind !== kind || current.targetId !== id) {
    const list = candidates(sim, me);
    const at = list.findIndex((c) => c.kind === kind && c.targetId === id);
    if (at < 0) return false;
    const turns = (((at - me.interactCycle) % list.length) + list.length) % list.length;
    for (let i = 0; i < turns; i++) cmd.actions.push({ type: 'cycleTarget' });
  }
  cmd.held |= Btn.Interact;
  cmd.pressed |= Btn.Interact;
  return true;
}

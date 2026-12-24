/**
 * The hands-on end of a Trios errand: once in reach, take the item through the inventory actions
 * a player has, or face the crate, flight log or station and use the interact button.
 */
import { SQUAD, TRIOS } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { hdistance } from '../../core/math';
import { Btn } from '../../sim/commands';
import type { Command } from '../../sim/commands';
import { inLootReach } from '../../sim/items/loot';
import type { Sim } from '../../sim/sim';
import type { Actor } from '../../sim/types';
import { pressFor } from '../press';
import { up } from '../tactics';

export type Use =
  | { kind: 'item'; id: number; pos: Vec3; slot: number | null; drop: number | null }
  | { kind: 'crate' | 'log' | 'station'; id: number; pos: Vec3 };

/** Close enough to act (the sim has the final word). */
export function useReach(sim: Sim, me: Actor, use: Use): boolean {
  const d = hdistance(me.pos, use.pos);
  const dy = Math.abs(use.pos.y - me.pos.y);
  switch (use.kind) {
    case 'item':
    case 'crate':
      return d < 2 && inLootReach(sim, me, use.pos);
    case 'log':
      return d < SQUAD.logReach - 0.15 && dy < 1.4;
    case 'station':
      return d < TRIOS.station.reach - 0.2 && dy < 1.5;
  }
}

/** Where to look while doing it. */
export const useLook = (use: Use): Vec3 => up(use.pos, use.kind === 'station' ? 1.2 : 0.25);

export function useHands(sim: Sim, me: Actor, use: Use, cmd: Command): void {
  if (use.kind === 'item') {
    if (use.drop !== null) cmd.actions.push({ type: 'inventory', inv: { op: 'drop', slot: use.drop } });
    if (use.slot !== null && (me.active !== use.slot || me.holstered)) cmd.actions.push({ type: 'inventory', inv: { op: 'equip', index: use.slot } });
    cmd.actions.push({ type: 'inventory', inv: { op: 'pickup', itemId: use.id } });
  } else if (use.kind === 'station' && me.interaction?.kind === 'station') {
    cmd.held |= Btn.Interact;
  } else pressFor(sim, me, cmd, use.kind, use.id);
}

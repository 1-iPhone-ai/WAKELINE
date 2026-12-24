/**
 * End-of-tick resolution, in a fixed order: apply damage, invalidate interrupted channels,
 * complete surviving interactions, then evaluate squad survival.
 */
import { CONSUMABLES, VITALS } from '../../config/tuning';
import { clone } from '../../core/math';
import { applyDamage, eliminate } from '../combat/damage';
import type { Sim } from '../sim';
import { cancelChannel, channelValid, completeChannel } from './interact';

export function resolveTick(sim: Sim): void {
  const queue = sim.damageQueue;
  sim.damageQueue = [];
  for (const d of queue) applyDamage(sim, d);

  for (const a of sim.actors) {
    if (a.interaction && !channelValid(sim, a, a.interaction)) cancelChannel(sim, a);
    if (a.heal && a.life !== 'alive') a.heal = null;
  }

  for (const a of sim.actors) {
    if (a.interaction && a.interaction.progress >= a.interaction.duration - 1e-6) completeChannel(sim, a);
  }
  for (const a of sim.actors) {
    if (!a.heal || sim.time + 1e-6 < a.heal.end) continue;
    const kind = a.heal.kind;
    const c = CONSUMABLES[kind];
    a.heal = null;
    if (a.items[kind] <= 0) continue;
    // Spend and apply together.
    a.items[kind]--;
    a.shield = Math.min(a.maxShield, a.shield + c.shield);
    a.health = Math.min(VITALS.health, a.health + c.health);
    sim.emit({ t: 'heal', actor: a.id, kind, phase: 'done', pos: clone(a.pos) });
  }

  evaluateSquads(sim);
}

export function evaluateSquads(sim: Sim): void {
  const squads = new Set(sim.actors.map((a) => a.squad));
  const newlyOut: number[] = [];
  for (const squad of squads) {
    if (sim.outSquads.has(squad)) continue;
    const members = sim.actors.filter((a) => a.squad === squad);
    if (members.some((a) => a.life === 'alive')) continue;
    newlyOut.push(squad);
  }
  for (const squad of newlyOut) {
    sim.outSquads.add(squad);
    sim.squadOutAt.set(squad, sim.tick);
    for (const a of sim.actors) {
      if (a.squad === squad && a.life === 'downed') eliminate(sim, a, a.down?.downedBy ?? null, 'bleed');
    }
    sim.emit({ t: 'squadOut', squad });
    sim.rules.onSquadOut?.(sim, squad);
  }
}

/** A squad's place: 1 while it stands, then by the order squads fell. Falling together shares the better place. */
export function squadPlace(sim: Sim, squad: number): number {
  const out = [...sim.outSquads];
  let i = out.indexOf(squad);
  if (i < 0) return 1;
  const at = sim.squadOutAt.get(squad);
  while (at !== undefined && sim.squadOutAt.get(out[i + 1]!) === at) i++;
  return new Set(sim.actors.map((a) => a.squad)).size - i;
}

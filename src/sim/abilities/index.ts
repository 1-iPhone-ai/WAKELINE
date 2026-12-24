/** Specialist kits and deployed devices. */
import type { Command } from '../commands';
import type { Sim } from '../sim';
import type { Actor } from '../types';

export function updateAbilities(_sim: Sim, _a: Actor, _c: Command): void {
  // Implemented with the specialist kits.
}

export function updateDevices(sim: Sim): void {
  if (sim.devices.length) sim.devices = sim.devices.filter((d) => d.hp > 0 && d.until > sim.time);
}

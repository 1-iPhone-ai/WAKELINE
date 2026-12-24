/** Shrinking safe circle: the skirmish salt front and the trios closing phases. */
import { clamp, clone, lerpN } from '../core/math';
import type { Sim } from './sim';
import type { Circle, Zone } from './types';

export function newZone(start: Circle): Zone {
  return {
    active: true, phase: 0, current: { ...start }, from: { ...start }, next: { ...start },
    shrinkStart: Infinity, shrinkEnd: Infinity, dps: 0, final: false,
  };
}

export function outsideZone(z: Zone, x: number, zz: number): number {
  return Math.hypot(x - z.current.x, zz - z.current.z) - z.current.r;
}

export function updateZone(sim: Sim): void {
  const z = sim.zone;
  if (!z || !z.active) return;
  if (sim.time >= z.shrinkStart) {
    const u = z.shrinkEnd > z.shrinkStart ? clamp((sim.time - z.shrinkStart) / (z.shrinkEnd - z.shrinkStart), 0, 1) : 1;
    z.current = { x: lerpN(z.from.x, z.next.x, u), z: lerpN(z.from.z, z.next.z, u), r: lerpN(z.from.r, z.next.r, u) };
  } else {
    z.current = { ...z.from };
  }
  if (z.dps <= 0 || sim.tick % 30 !== 0) return;
  for (const a of sim.actors) {
    if (a.life === 'out' || a.dive) continue;
    if (outsideZone(z, a.pos.x, a.pos.z) > 0) {
      sim.damage({ victim: a.id, attacker: null, amount: z.dps * 0.5, source: 'zone', part: 'body', pos: clone(a.pos), from: null });
    }
  }
}

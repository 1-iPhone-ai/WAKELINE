/** Controller aim slowdown. It only scales stick turn speed; it never rotates or fires. */
import { clamp, distance, dot, forwardFromAngles, normalize, sub } from '../core/math';
import { eyePos } from '../sim/actor';
import { chestPos } from '../sim/combat/hitbox';
import { sightClear } from '../sim/combat/vision';
import type { Sim } from '../sim/sim';

const RANGE = 45;

/** 1 = no slowdown. Cover, cloud, gadgets and downed actors give none. */
export function aimSlowFactor(sim: Sim, actorId: number, yaw: number, pitch: number, strength: number): number {
  const a = sim.actor(actorId);
  if (!a || a.life !== 'alive' || strength <= 0 || a.ability.preview) return 1;
  const eye = eyePos(a);
  const dir = forwardFromAngles(yaw, pitch);
  let weight = 0;
  for (const e of sim.actors) {
    if (e.squad === a.squad || e.life !== 'alive') continue;
    const chest = chestPos(e);
    const d = distance(eye, chest);
    if (d > RANGE || d < 0.01) continue;
    const angle = Math.acos(clamp(dot(normalize(sub(chest, eye)), dir), -1, 1));
    const inner = Math.atan2(0.45, d);
    const outer = inner * 2.2 + 0.015;
    if (angle >= outer || !sightClear(sim, eye, chest)) continue;
    weight = Math.max(weight, angle <= inner ? 1 : 1 - (angle - inner) / (outer - inner));
  }
  return 1 - clamp(strength, 0, 0.9) * weight;
}

/** Finite-speed rounds with swept collision against the world, bodies, heads and devices. */
import { DT } from '../../config/game';
import { WEAPONS } from '../../config/weapons';
import type { WeaponDef } from '../../config/weapons';
import { addS, clone, distance, normalize, sub, vec } from '../../core/math';
import { Flag } from '../../world/brush';
import type { Sim } from '../sim';
import type { Actor, Device, Projectile } from '../types';
import type { RoundDamage } from './damage';
import { rayActor, raySphere } from './hitbox';

export function falloff(def: WeaponDef, dist: number): number {
  if (dist <= def.falloffStart) return 1;
  if (dist >= def.falloffEnd) return def.falloffMin;
  return 1 + (def.falloffMin - 1) * ((dist - def.falloffStart) / (def.falloffEnd - def.falloffStart));
}

export const DEVICE_RADIUS: Record<Device['kind'], number> = { spindle: 0.45, sensor: 0.22, thread: 0.18, gust: 0 };

function stepProjectile(sim: Sim, p: Projectile): boolean {
  const def = WEAPONS[p.weapon];
  p.vel.y -= 9.81 * def.gravity * DT;
  const from = clone(p.pos);
  const to = vec(from.x + p.vel.x * DT, from.y + p.vel.y * DT, from.z + p.vel.z * DT);
  p.prev = from;
  const len = distance(from, to);
  const dir = normalize(sub(to, from));
  const wall = sim.world.ray(from, to, Flag.Shot);
  let reach = wall.fraction * len;
  let victim: Actor | null = null;
  let part: 'head' | 'body' = 'body';
  for (const a of sim.actors) {
    if (a.id === p.owner || a.life === 'out') continue;
    if (a.squad === p.squad && !sim.options.friendlyFire) continue;
    const h = rayActor(from, dir, reach, a, sim.world);
    if (h && h.t <= reach) {
      reach = h.t;
      victim = a;
      part = h.part;
    }
  }
  let device: Device | null = null;
  for (const d of sim.devices) {
    if (d.squad === p.squad || DEVICE_RADIUS[d.kind] === 0) continue;
    const anchors = d.kind === 'thread' && d.end ? [d.pos, d.end] : [d.pos];
    for (const c of anchors) {
      const t = raySphere(from, dir, c.x, c.y, c.z, DEVICE_RADIUS[d.kind]);
      if (t <= reach) {
        reach = t;
        victim = null;
        device = d;
      }
    }
  }
  const point = addS(from, dir, reach);
  if (device) {
    device.hp -= def.damage;
    sim.emit({ t: 'device', device: device.id, kind: device.kind, phase: device.hp <= 0 ? 'destroyed' : 'hit', pos: point, squad: device.squad });
    return false;
  }
  if (victim) {
    const dist = p.travelled + reach;
    const amount = def.damage * falloff(def, dist) * (part === 'head' ? def.headMultiplier : 1);
    const owner = sim.actor(p.owner);
    if (owner) {
      owner.stats.hits++;
      if (part === 'head') owner.stats.headshots++;
    }
    const round: RoundDamage = { victim: victim.id, attacker: p.owner, amount, source: p.weapon, part, pos: point, from: owner ? clone(owner.pos) : from, shotId: p.shotId };
    sim.damage(round);
    sim.emit({ t: 'impact', pos: point, normal: vec(-dir.x, -dir.y, -dir.z), mat: 'body' });
    return false;
  }
  if (wall.fraction < 1) {
    sim.emit({ t: 'impact', pos: wall.point, normal: wall.normal, mat: wall.brush?.mat ?? 'steel' });
    return false;
  }
  p.pos = to;
  p.travelled += len;
  p.age += DT;
  return p.travelled < def.range && p.age < 3;
}

export function updateProjectiles(sim: Sim): void {
  if (!sim.projectiles.length) return;
  sim.projectiles = sim.projectiles.filter((p) => stepProjectile(sim, p));
}

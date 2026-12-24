/** Damage application: shields, health, downs, finishes, assists. */
import { SQUAD, VITALS } from '../../config/tuning';
import { clone, flatForward, hdir, hlength } from '../../core/math';
import type { Sim } from '../sim';
import type { Actor, DamageRequest, DamageSource, DownState } from '../types';

/** Damage from a round also says which trigger pull it came from. */
export type RoundDamage = DamageRequest & { shotId?: number };
/** Remembers the pull that caused a down: its leftover pellets must not go on to finish the player. */
type ShotDown = DownState & { shotId?: number };

export function inGuardArc(a: Actor, from: { x: number; y: number; z: number }): boolean {
  const d = hdir(a.pos, from);
  if (hlength(d) === 0) return false;
  const f = flatForward(a.yaw);
  return d.x * f.x + d.z * f.z >= Math.cos(SQUAD.guardArc);
}

function noteContact(sim: Sim): void {
  const m = sim.metrics;
  m.firstFightAt ??= sim.time;
  if (m.lastContactAt > 0) m.longestLull = Math.max(m.longestLull, sim.time - m.lastContactAt);
  m.lastContactAt = sim.time;
}

export function applyDamage(sim: Sim, d: DamageRequest): void {
  const v = sim.actor(d.victim);
  // Riders and divers (the Trios drop) cannot be hurt: landing is always safe.
  if (!v || v.life === 'out' || v.dive || d.amount <= 0) return;
  const shotId = (d as RoundDamage).shotId;
  if (v.life === 'downed' && shotId !== undefined && (v.down as ShotDown).shotId === shotId) return;
  const attacker = d.attacker !== null ? sim.actor(d.attacker) ?? null : null;
  const hostile = attacker !== null && attacker.squad !== v.squad;
  v.lastHurtAt = sim.time;
  v.lastHurtFrom = d.from ? clone(d.from) : null;
  if (hostile) noteContact(sim);
  let amount = d.amount;

  if (v.life === 'downed') {
    const down = v.down!;
    if (down.guardUp && down.guard > 0 && d.from && inGuardArc(v, d.from)) {
      const absorbed = Math.min(down.guard, amount);
      down.guard -= absorbed;
      amount -= absorbed;
      sim.emit({ t: 'guardHit', attacker: d.attacker, victim: v.id, amount: absorbed, pos: d.pos });
      if (amount <= 0) return;
    }
    const taken = Math.min(down.health, amount);
    down.health -= amount;
    v.stats.damageTaken += taken;
    if (hostile) attacker.stats.damage += taken;
    sim.emit({ t: 'hit', attacker: d.attacker ?? -1, victim: v.id, amount: taken, part: d.part, shield: 0, health: taken, pos: d.pos, source: d.source });
    if (down.health <= 1e-6) eliminate(sim, v, d.attacker ?? down.downedBy, d.source);
    return;
  }

  // The salt front and recovery penalties bite straight into health.
  const bypass = d.source === 'zone' || d.source === 'bounds';
  const sd = bypass ? 0 : Math.min(v.shield, amount);
  v.shield -= sd;
  const hd = Math.min(v.health, amount - sd);
  v.health -= hd;
  const total = sd + hd;
  if (total <= 0) return;
  v.stats.damageTaken += total;
  if (hostile) {
    attacker.stats.damage += total;
    v.damageLog.push({ from: attacker.id, time: sim.time, amount: total });
    if (v.damageLog.length > 24) v.damageLog.shift();
  }
  sim.emit({ t: 'hit', attacker: d.attacker ?? -1, victim: v.id, amount: total, part: d.part, shield: sd, health: hd, pos: d.pos, source: d.source });
  if (sd > 0 && v.shield <= 1e-6) {
    v.shield = 0;
    sim.emit({ t: 'shieldBreak', attacker: d.attacker, victim: v.id, pos: d.pos });
  }
  if (v.health <= 1e-6) downActor(sim, v, d.attacker, d.source, shotId);
}

function clearActions(v: Actor): void {
  v.reload = null;
  v.heal = null;
  v.melee = null;
  v.throwState = null;
  v.ability.preview = null;
  v.interaction = null;
  v.ads = 0;
  const m = v.move;
  m.sliding = false;
  m.sprinting = false;
  m.mantle = null;
  m.cable = null;
  m.forced = null;
  m.boost = null;
}

export function downActor(sim: Sim, v: Actor, attackerId: number | null, source: DamageSource, shotId?: number): void {
  if (v.life !== 'alive') return;
  if (v.interaction?.kind === 'revive') {
    const t = sim.actor(v.interaction.targetId);
    if (t && t.revivedBy === v.id) t.revivedBy = null;
  }
  clearActions(v);
  v.life = 'downed';
  v.health = 0;
  v.shield = 0;
  v.move.crouched = true;
  const attacker = attackerId !== null ? sim.actor(attackerId) ?? null : null;
  const credit = attacker && attacker.squad !== v.squad ? attacker : null;
  const down: ShotDown = {
    bleed: SQUAD.bleedTime, guard: SQUAD.guardPool, health: SQUAD.downedHealth, guardUp: false,
    downedBy: credit ? credit.id : null, downedAt: sim.time, shotId,
  };
  v.down = down;
  if (credit) {
    credit.stats.downs++;
    const helpers = new Set<number>();
    for (const e of v.damageLog) {
      if (e.from !== credit.id && sim.time - e.time <= SQUAD.assistWindow) helpers.add(e.from);
    }
    for (const id of helpers) {
      const h = sim.actor(id);
      if (h && h.squad === credit.squad) {
        h.stats.assists++;
        sim.emit({ t: 'assist', actor: id, victim: v.id });
      }
    }
  }
  sim.emit({ t: 'down', victim: v.id, attacker: credit ? credit.id : null, source, pos: clone(v.pos) });
  sim.rules.onDown?.(sim, v, credit ? credit.id : null);
}

export function eliminate(sim: Sim, v: Actor, attackerId: number | null, source: DamageSource): void {
  if (v.life === 'out') return;
  if (v.revivedBy !== null) v.revivedBy = null;
  clearActions(v);
  const downedBy = v.down?.downedBy ?? null;
  v.life = 'out';
  v.outAt = sim.time;
  v.health = 0;
  v.shield = 0;
  v.down = null;
  v.vel.x = v.vel.y = v.vel.z = 0;
  const killerId = attackerId ?? downedBy;
  const killer = killerId !== null ? sim.actor(killerId) ?? null : null;
  const credit = killer && killer.squad !== v.squad ? killer : null;
  if (credit) credit.stats.elims++;
  if (source === 'zone') sim.metrics.zoneDeaths++;
  sim.emit({ t: 'elim', victim: v.id, attacker: credit ? credit.id : null, source, pos: clone(v.pos) });
  sim.rules.onElim?.(sim, v, credit ? credit.id : null);
}

export const fullHealth = (a: Actor): boolean => a.health >= VITALS.health && a.shield >= a.maxShield;

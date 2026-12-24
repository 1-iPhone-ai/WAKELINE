/**
 * Flight logs and launch stations: what an eliminated player leaves behind, how a squadmate
 * carries it, and the one return each player gets per match.
 */
import { MOVE, SQUAD, TRIOS, VITALS } from '../../config/tuning';
import { clone, copy, hdistance, set, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import { Flag } from '../../world/brush';
import type { Station } from '../../world/map';
import { eyePos, newWeapon } from '../actor';
import { emptyInventory } from '../items/loot';
import { roomToStand } from '../dive';
import type { Sim } from '../sim';
import type { Actor, FlightLog, InteractCandidate, Interaction } from '../types';
import type { Drop } from './trios-drop';
import { lookScore } from './trios-loot';

/** Full start kit: a Dart, a little ammunition and a small shield pool. */
export function giveStartKit(a: Actor, shield: number): void {
  emptyInventory(a);
  a.weapons = [newWeapon('dart'), null];
  a.active = 0;
  a.holstered = false;
  a.ammo.light = TRIOS.kit.reserve;
  a.maxShield = TRIOS.kit.shield;
  a.shield = shield;
}

const groundBelow = (sim: Sim, a: Actor): Vec3 => {
  const g = sim.world.groundAt(a.pos.x, a.pos.y + 0.6, a.pos.z, 60);
  return g ? vec(a.pos.x, g.y, a.pos.z) : clone(a.move.lastSafePos);
};

export function atStation(sim: Sim, a: Actor, s: Station): boolean {
  if (hdistance(a.pos, s.pos) > TRIOS.station.reach || Math.abs(a.pos.y - s.pos.y) > 1.6) return false;
  // The station's own console may be in the way; anything else is a wall.
  const hit = sim.world.ray(eyePos(a), vec(s.pos.x, s.pos.y + 1.2, s.pos.z), Flag.Shot);
  return hit.fraction >= 1 || hdistance(hit.point, s.pos) < 0.8;
}

function inLogReach(sim: Sim, a: Actor, pos: Vec3): boolean {
  if (hdistance(a.pos, pos) > SQUAD.logReach || Math.abs(a.pos.y - pos.y) > 1.5) return false;
  return sim.world.lineClear(eyePos(a), vec(pos.x, pos.y + 0.25, pos.z));
}

/** A clear point to launch from above a station, and the floor under it. */
function launchPoint(sim: Sim, s: Station): { from: Vec3; floor: Vec3 } {
  const half = MOVE.standHeight / 2;
  let best = { from: vec(s.pos.x, s.pos.y + TRIOS.station.launchHeight, s.pos.z), floor: clone(s.pos), clear: -1 };
  for (const r of [0, 1.6, 2.6]) {
    for (let i = 0; i < (r === 0 ? 1 : 8); i++) {
      const x = s.pos.x + Math.cos((i / 8) * Math.PI * 2) * r;
      const z = s.pos.z + Math.sin((i / 8) * Math.PI * 2) * r;
      const g = sim.world.groundAt(x, s.pos.y + 2.2, z, 6);
      const floor = vec(x, (g ? g.y : s.pos.y) + 0.02, z);
      if (!g || !roomToStand(sim, floor)) continue;
      // Stay below whatever roofs the station.
      const low = vec(x, floor.y + half, z);
      const rise = sim.world.trace(low, vec(x, low.y + TRIOS.station.launchHeight, z), MOVE.radius, half, Flag.Solid);
      const clear = rise.fraction * TRIOS.station.launchHeight;
      if (clear > best.clear + 0.5) best = { from: vec(x, floor.y + clear * 0.98, z), floor, clear };
    }
  }
  return best;
}

export class Returns {
  /** Station channels announced to the world: caller id to station id. */
  private readonly signalling = new Map<number, number>();

  constructor(private readonly drop: Drop) {}

  reset(): void {
    this.signalling.clear();
  }

  /** Carried logs fall with their carrier; the fallen leave one if anyone can still use it. */
  onElim(sim: Sim, victim: Actor): void {
    const at = groundBelow(sim, victim);
    for (const log of sim.logs) {
      if (log.holder !== victim.id) continue;
      log.holder = null;
      log.pos = clone(at);
      log.expiresAt = sim.time + TRIOS.droppedLogTime;
    }
    if (victim.returned || !sim.actors.some((o) => o !== victim && o.squad === victim.squad && o.life === 'alive')) return;
    sim.logs.push({ id: sim.id(), actor: victim.id, squad: victim.squad, pos: at, expiresAt: sim.time + SQUAD.flightLogTime, holder: null });
  }

  onSquadOut(sim: Sim, squad: number): void {
    sim.logs = sim.logs.filter((l) => l.squad !== squad);
  }

  update(sim: Sim): void {
    sim.logs = sim.logs.filter((l) => {
      if (sim.actor(l.actor)?.life !== 'out' || sim.outSquads.has(l.squad)) return false;
      if (l.holder === null) return l.expiresAt > sim.time;
      const holder = sim.actor(l.holder);
      if (holder) copy(l.pos, holder.pos);
      return true;
    });
    for (const [id, station] of this.signalling) {
      const a = sim.actor(id)!;
      if (a.interaction?.kind !== 'station' || a.interaction.targetId !== station) this.stopSignal(sim, a);
    }
    for (const a of sim.actors) {
      const it = a.interaction;
      if (it?.kind !== 'station' || this.signalling.has(a.id)) continue;
      this.signalling.set(a.id, it.targetId);
      this.emitStation(sim, a, it.targetId, 'start');
    }
  }

  candidates(sim: Sim, a: Actor): InteractCandidate[] {
    const list: InteractCandidate[] = [];
    for (const l of sim.logs) {
      if (l.squad !== a.squad || l.holder !== null || l.actor === a.id || !inLogReach(sim, a, l.pos)) continue;
      const look = lookScore(a, vec(l.pos.x, l.pos.y + 0.2, l.pos.z));
      list.push({
        kind: 'log', targetId: l.id, duration: 0, label: `Recover ${sim.actor(l.actor)!.name}'s flight log`,
        priority: look > 0 ? TRIOS.priority.log + look * 5 : TRIOS.priority.log - 8,
      });
    }
    const target = this.carried(sim, a)?.target;
    if (!target) return list;
    for (const s of sim.map.stations) {
      if (!atStation(sim, a, s) || this.busy(sim, s.id, a)) continue;
      const near = hdistance(a.pos, s.pos) < 1.2 || lookScore(a, vec(s.pos.x, s.pos.y + 1.2, s.pos.z)) > 0;
      list.push({
        kind: 'station', targetId: s.id, duration: SQUAD.stationChannel, label: `Bring back ${target.name}`,
        priority: near ? TRIOS.priority.station : TRIOS.priority.near + 1,
      });
    }
    return list;
  }

  takeLog(sim: Sim, a: Actor, id: number): void {
    const log = sim.logs.find((l) => l.id === id);
    if (a.life !== 'alive' || !log || log.holder !== null || log.squad !== a.squad || log.actor === a.id) return;
    if (!inLogReach(sim, a, log.pos)) return;
    log.holder = a.id;
    sim.emit({ t: 'logTaken', actor: a.id, target: log.actor });
  }

  /** A finished station channel. Anything that breaks the rules is refused and counted. */
  complete(sim: Sim, caller: Actor, it: Interaction): void {
    this.signalling.delete(caller.id);
    const station = sim.map.stations.find((s) => s.id === it.targetId);
    const found = this.carried(sim, caller);
    if (!station || !found || caller.life !== 'alive' || sim.outSquads.has(caller.squad) || !atStation(sim, caller, station)) {
      sim.metrics.illegalReturns++;
      this.emitStation(sim, caller, it.targetId, 'cancel');
      return;
    }
    const a = found.target;
    this.revive(sim, a, station);
    sim.logs = sim.logs.filter((l) => l.actor !== a.id);
    sim.metrics.returns++;
    caller.stats.returns++;
    this.emitStation(sim, caller, station.id, 'done');
    sim.emit({ t: 'returned', actor: a.id, by: caller.id, pos: clone(a.pos) });
  }

  cancel(sim: Sim, a: Actor): void {
    if (this.signalling.has(a.id)) this.stopSignal(sim, a);
  }

  /** The first log in the caller's hands that may still be redeemed. */
  private carried(sim: Sim, a: Actor): { log: FlightLog; target: Actor } | null {
    for (const log of sim.logs) {
      if (log.holder !== a.id) continue;
      const target = sim.actor(log.actor);
      if (target && target.life === 'out' && !target.returned && target.squad === a.squad) return { log, target };
    }
    return null;
  }

  private busy(sim: Sim, station: number, except: Actor): boolean {
    return sim.actors.some((o) => o !== except && o.interaction?.kind === 'station' && o.interaction.targetId === station);
  }

  private stopSignal(sim: Sim, a: Actor): void {
    const station = this.signalling.get(a.id)!;
    this.signalling.delete(a.id);
    this.emitStation(sim, a, station, 'cancel');
  }

  private emitStation(sim: Sim, a: Actor, station: number, phase: 'start' | 'cancel' | 'done'): void {
    const s = sim.map.stations.find((x) => x.id === station);
    sim.emit({ t: 'station', actor: a.id, station, phase, pos: clone(s ? s.pos : a.pos) });
  }

  private revive(sim: Sim, a: Actor, station: Station): void {
    giveStartKit(a, 0);
    a.life = 'alive';
    a.health = VITALS.health;
    a.returned = true;
    a.outAt = null;
    a.down = null;
    a.revivedBy = null;
    a.interaction = null;
    a.interactCycle = 0;
    a.melee = null;
    a.throwState = null;
    a.ability.preview = null;
    a.damageLog = [];
    a.lastHurtFrom = null;
    a.fireLatch = true;
    a.readyAt = sim.time;
    set(a.vel, 0, 0, 0);
    const { from, floor } = launchPoint(sim, station);
    this.drop.launch(sim, a, from, a.human ? null : floor);
    sim.emit({ t: 'sound', actor: a.id, kind: 'jump', pos: clone(from), loud: 30 });
  }
}

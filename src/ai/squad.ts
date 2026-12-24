/**
 * Squad coordination: delayed, imperfect shared sightings; jobs that change with the fight; one
 * rescuer and one cover for a downed ally; and orders from the player's pings. Only what members
 * observed or were told flows through here.
 */
import { SQUAD } from '../config/tuning';
import type { Vec3 } from '../core/math';
import { clone, hdir, hdistance, vec } from '../core/math';
import type { Rng } from '../core/rng';
import type { Command } from '../sim/commands';
import type { Sim } from '../sim/sim';
import type { Actor, PingMark, PingMarkKind } from '../sim/types';
import type { Contact, Perception } from './perception';

export type Role = 'mover' | 'cover' | 'flanker';

/** A call from a human squadmate. */
export interface Order {
  ping: number;
  kind: PingMarkKind;
  pos: Vec3;
  target: number | null;
  author: number;
  until: number;
  /** Bots that turned it down. */
  rejected: Set<number>;
}

export interface Rescue {
  target: number;
  rescuer: number;
  cover: number | null;
}

export interface Member {
  readonly id: number;
  readonly senses: Perception;
}

interface Report {
  due: number;
  at: number;
  from: number;
  id: number;
  pos: Vec3;
  downed: boolean;
  error: number;
}

const ORDER_SECONDS: Partial<Record<PingMarkKind, number>> = {
  route: 12, door: 10, regroup: 12, hold: 18, defend: 18, push: 10, danger: 8,
};
const JOBS: Role[] = ['mover', 'cover', 'flanker'];

function roleScore(role: Role, a: Actor, threat: Vec3): number {
  const d = hdistance(a.pos, threat);
  const hp = (a.health + a.shield) / (100 + a.maxShield);
  const gun = a.weapons[a.active]?.id;
  if (role === 'mover') return -d / 12 + hp * 2.5 + (gun === 'bellows' || gun === 'bristle' ? 1 : 0);
  if (role === 'cover') return (gun === 'latch' || gun === 'sounder' || gun === 'kiln' ? 1 : 0) + (1 - hp) * 3 + d / 40;
  return hp;
}

export class Squad {
  readonly roles = new Map<number, Role>();
  rescue: Rescue | null = null;
  order: Order | null = null;
  /** Acknowledgements bots still owe the player's latest call. */
  readonly acks: { bot: number; at: number; order: Order }[] = [];
  hasHuman = false;
  lastCalloutAt = -100;
  lastPingAt = -100;
  private objective: Vec3 | null = null;
  private objectiveStep = 0;
  private objectiveUntil = 0;
  private reports: Report[] = [];
  private readonly shared = new Map<number, number>();

  constructor(readonly id: number, readonly home: Vec3, private readonly rng: Rng) {}

  /** A member spotted someone: the rest hear about it after a short delay. */
  share(sim: Sim, from: number, c: Contact, delay: number): void {
    const key = c.id * 1024 + from;
    if (sim.time - (this.shared.get(key) ?? -100) < 1.2) return;
    this.shared.set(key, sim.time);
    this.reports.push({ due: sim.time + delay, at: sim.time, from, id: c.id, pos: clone(c.pos), downed: c.downed, error: 1.5 });
  }

  /** Information from a device or a ping rather than one member's eyes. */
  report(sim: Sim, id: number, pos: Vec3, delay: number, error: number): void {
    this.reports.push({ due: sim.time + delay, at: sim.time, from: -1, id, pos: clone(pos), downed: sim.actor(id)?.life === 'downed', error });
  }

  deliver(sim: Sim, members: readonly Member[]): void {
    if (!this.reports.length) return;
    this.reports = this.reports.filter((r) => {
      if (r.due > sim.time) return true;
      for (const m of members) if (m.id !== r.from) m.senses.told(sim, r.id, r.pos, r.downed, r.at, r.error);
      return false;
    });
  }

  /** The freshest hostile position any member holds. */
  threat(members: readonly Member[]): Vec3 | null {
    let best: Vec3 | null = null;
    let at = -Infinity;
    for (const m of members) {
      for (const c of m.senses.contacts.values()) {
        if (!c.downed && c.updatedAt > at) {
          at = c.updatedAt;
          best = c.pos;
        }
      }
    }
    return best;
  }

  /** Mover, cover and flanker, re-dealt as positions and health change (with some stickiness). */
  assignRoles(sim: Sim, members: readonly Member[]): void {
    const free = members.map((m) => sim.actor(m.id)!).filter((a) => a.life === 'alive').sort((a, b) => a.id - b.id);
    const threat = this.threat(members);
    if (!threat) {
      free.forEach((a, i) => this.roles.set(a.id, JOBS[Math.min(i, 2)]!));
      return;
    }
    // When the player is closest to the fight, they are the mover.
    const human = sim.actors.find((a) => a.squad === this.id && a.human && a.life === 'alive');
    const leads = !!human && free.every((a) => hdistance(human.pos, threat) < hdistance(a.pos, threat) + 3);
    const wanted: Role[] = leads ? ['cover', 'flanker', 'cover'] : JOBS;
    for (let i = 0; free.length; i++) {
      const role = wanted[i] ?? 'cover';
      let best = 0;
      let bestScore = -Infinity;
      free.forEach((a, j) => {
        const s = roleScore(role, a, threat) + (this.roles.get(a.id) === role ? 1 : 0);
        if (s > bestScore) {
          bestScore = s;
          best = j;
        }
      });
      this.roles.set(free[best]!.id, role);
      free.splice(best, 1);
    }
  }

  /** Reserve one rescuer and one cover for the most urgent downed ally that can still be saved. */
  assignRescue(sim: Sim, members: readonly Member[]): void {
    const downed = sim.actors.filter((a) => a.squad === this.id && a.life === 'downed' && a.down);
    const able = members.map((m) => sim.actor(m.id)!).filter((a) => a.life === 'alive');
    if (!downed.length || !able.length) {
      this.rescue = null;
      return;
    }
    const threat = this.threat(members);
    const coverFor = (rescuer: number): number | null => {
      let best: Actor | null = null;
      for (const a of able) {
        if (a.id === rescuer) continue;
        if (!best || (threat && hdistance(a.pos, threat) < hdistance(best.pos, threat))) best = a;
      }
      return best?.id ?? null;
    };
    for (const t of downed) {
      if (t.revivedBy !== null) {
        this.rescue = { target: t.id, rescuer: t.revivedBy, cover: coverFor(t.revivedBy) };
        return;
      }
    }
    downed.sort((a, b) => Number(b.human) - Number(a.human) || a.down!.bleed - b.down!.bleed);
    for (const t of downed) {
      let best: Actor | null = null;
      let bestCost = Infinity;
      for (const a of able) {
        const d = hdistance(a.pos, t.pos) + Math.abs(a.pos.y - t.pos.y) * 2;
        const held = this.rescue?.rescuer === a.id && this.rescue.target === t.id;
        const cost = d + (a.health + a.shield < 60 ? 10 : 0) - (held ? 6 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = a;
        }
      }
      // Too far to arrive and finish a revive before the timer: keep fighting instead.
      if (best && t.down!.bleed > hdistance(best.pos, t.pos) / 8.4 + SQUAD.reviveTime * 0.9) {
        this.rescue = { target: t.id, rescuer: best.id, cover: coverFor(best.id) };
        return;
      }
    }
    this.rescue = null;
  }

  /** A ping from a squadmate: contact info is shared, and a human's call becomes an order. */
  hearPing(sim: Sim, p: PingMark, members: readonly Member[]): void {
    const author = sim.actor(p.author);
    if (!author) return;
    if (p.kind === 'enemy' && p.target !== null) this.report(sim, p.target, p.pos, 0.35, 1.5);
    if (p.kind === 'danger') {
      for (const m of members) {
        if (m.id === p.author) continue;
        m.senses.noise = clone(p.pos);
        m.senses.noiseAt = sim.time;
      }
    }
    if (!author.human) return;
    const seconds = ORDER_SECONDS[p.kind];
    const order: Order = {
      ping: p.id, kind: p.kind, pos: clone(p.pos), target: p.target, author: p.author,
      until: sim.time + (seconds ?? 8), rejected: new Set(),
    };
    if (seconds !== undefined) this.order = order;
    this.acks.length = 0;
    const repliers = members
      .filter((m) => m.id !== p.author && sim.actor(m.id)?.life !== 'out')
      .sort((a, b) => hdistance(sim.actor(a.id)!.pos, p.pos) - hdistance(sim.actor(b.id)!.pos, p.pos) || a.id - b.id);
    repliers.forEach((m, i) => this.acks.push({ bot: m.id, at: sim.time + 0.35 + i * 0.5 + this.rng.next() * 0.3, order }));
  }

  /** A short callout for the player, rate limited per squad. */
  callout(sim: Sim, cmd: Command, text: string): void {
    if (!this.hasHuman || sim.time - this.lastCalloutAt < 3.5) return;
    this.lastCalloutAt = sim.time;
    cmd.actions.push({ type: 'say', text, ping: null });
  }

  /** With nothing to react to: the closing zone, else the middle, the far side, then landmarks. */
  objectiveFor(sim: Sim, at: Vec3): Vec3 {
    const z = sim.zone;
    if (z?.active && z.shrinkStart !== Infinity) return vec(z.next.x, at.y, z.next.z);
    if (this.objective && hdistance(at, this.objective) > 4 && sim.time < this.objectiveUntil) return this.objective;
    const b = sim.map.bounds;
    const center = vec((b.min.x + b.max.x) / 2, this.home.y, (b.min.z + b.max.z) / 2);
    const toFar = hdir(this.home, center);
    const reach = hdistance(this.home, center) * 1.8;
    const far = vec(this.home.x + toFar.x * reach, this.home.y, this.home.z + toFar.z * reach);
    const stops = [center, far, ...sim.map.areas.map((a) => a.center)];
    if (this.objective) this.objectiveStep = this.objectiveStep < 1 ? 1 : 2 + this.rng.int(Math.max(1, stops.length - 2));
    this.objective = stops[this.objectiveStep % stops.length]!;
    this.objectiveUntil = sim.time + 24;
    return this.objective;
  }
}

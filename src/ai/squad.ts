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
import type { Actor, Circle, PingMark, PingMarkKind } from '../sim/types';
import { buildNav } from './nav';
import type { Contact, Perception } from './perception';
import * as T from './tactics';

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

const squadsIn = (sim: Sim): number => new Set(sim.actors.map((a) => a.squad)).size;
const standing = (sim: Sim): number => squadsIn(sim) - sim.outSquads.size;
/** Trios: from this salt-front phase, with this few squads left, bot squads close on the circle. */
const HUNT = { phase: 3, squads: 3 };
/**
 * Trios: while every squad is still in, a squad leader now and then moves to a neighbouring district,
 * so that the first fights do not all wait for the salt front. After a squad is out, one that has seen
 * and heard nobody for `quiet` seconds goes on doing so while there are more squads than the hunt
 * waits for, so that the survivors of an early wipe do not all sit still.
 */
const ROAM = { chance: 0.6, every: [60, 110] as const, choices: 3, quiet: 45 };

/**
 * Breakwater: at the middle with nothing seen or heard for `quiet` seconds (counted from `after` at
 * the earliest, time to get there), a squad goes on toward where the other side came in: waiting on
 * only leaves the round to the salt.
 */
const PRESS = { after: 8, quiet: 14 };
/**
 * Breakwater, the player's squad: a player who stays within `still` metres of a spot for `wait`
 * seconds while all has been quiet for `quiet` is not waited for. The squad goes ahead until they
 * take the lead again: past the front of it, or more than `left` metres off some other way.
 */
const AHEAD = { wait: 10, quiet: 8, still: 5, left: 15 };
const ORDER_SECONDS: Partial<Record<PingMarkKind, number>> = {
  route: 12, door: 10, regroup: 12, hold: 18, defend: 18, push: 10, danger: 8, ammo: 10,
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

/** Calls that send the squad somewhere (or to watch somewhere) rather than to the casualty. */
const SENDS_AWAY: ReadonlySet<PingMarkKind> = new Set(['route', 'door', 'hold', 'defend']);
/** A mark further than this from a casualty is no place to cover them from. */
const COVER_REACH = 45;
/**
 * A human who took a pickup on has to be coming: falling `away` metres back from their best
 * approach, or not having walked `headway` metres closer after `dawdle` seconds, hands it back.
 * Within `there` metres it stays theirs until a bot would have no time left to step in.
 */
const HAND_BACK = { away: 4, headway: 4, dawdle: 9, there: 6 };

/** Seconds a member needs to get to a downed ally and finish a revive. */
const pickupTime = (a: Actor, t: Actor): number => (hdistance(a.pos, t.pos) + Math.abs(a.pos.y - t.pos.y) * 2) / 7 + SQUAD.reviveTime;

export class Squad {
  readonly roles = new Map<number, Role>();
  rescue: Rescue | null = null;
  /** A human who called the rescuer elsewhere has taken that pickup on themselves. */
  handOff: { target: number; by: number; ping: number; since: number; from: Vec3; closest: number } | null = null;
  /** A pickup the player did not come for, which a bot has yet to say it is taking back. */
  reclaimed: number | null = null;
  order: Order | null = null;
  /** Acknowledgements bots still owe the player's latest call. */
  readonly acks: { bot: number; at: number; order: Order }[] = [];
  hasHuman = false;
  /** Trios: until then, after breaking off a fight, the squad goes looking for no new one. */
  resetUntil = 0;
  lastCalloutAt = -100;
  lastPingAt = -100;
  /** When any of the squad last had a sight or a sound of somebody outside it. */
  signAt = -100;
  private objective: Vec3 | null = null;
  private roam: Sim['map']['areas'][number] | null = null;
  private moveOnAt = 0;
  private objectiveStep = 0;
  private objectiveUntil = 0;
  private reports: Report[] = [];
  private readonly shared = new Map<number, number>();
  /** Trios: who is going for which item, so two members do not race for one. */
  private readonly claims = new Map<string, { by: number; until: number }>();
  /** Trios: who is fetching which flight log. */
  recovery: { log: number; bot: number } | null = null;
  /** Trios: the launch station a member is taking a log to; the leader heads there too. */
  errand: { pos: Vec3; until: number } | null = null;
  /** Trios: the salt-front phase in which the player has been told the squad can wait no longer. */
  saltWarned = -1;
  /** Breakwater: gone on ahead of a player who is waiting, rather than following them. */
  ahead = false;
  /** Set on going ahead, until somebody has told the player. */
  movingUp = false;
  private waiting: { at: Vec3; since: number } | null = null;

  constructor(readonly id: number, readonly home: Vec3, private readonly rng: Rng) {}

  claimed(key: string, me: number, now: number): boolean {
    const c = this.claims.get(key);
    return !!c && c.by !== me && c.until > now;
  }

  claim(key: string, me: number, until: number): void {
    this.claims.set(key, { by: me, until });
  }

  /** Send whoever can reach it in time for each unheld log of ours, the player's first. */
  assignRecovery(sim: Sim, members: readonly Member[]): void {
    const logs = sim.logs.filter((l) => l.squad === this.id && l.holder === null);
    const human = (id: number): number => Number(!!sim.actor(id)?.human);
    logs.sort((a, b) => human(b.actor) - human(a.actor) || a.expiresAt - b.expiresAt);
    const able = members.map((m) => sim.actor(m.id)!).filter((a) => a.life === 'alive' && !a.dive);
    for (const log of logs) {
      let best: Actor | null = null;
      let bestCost = Infinity;
      for (const a of able) {
        const held = this.recovery?.bot === a.id && this.recovery.log === log.id;
        const cost = hdistance(a.pos, log.pos) + Math.abs(a.pos.y - log.pos.y) * 2 + (this.rescue?.rescuer === a.id ? 40 : 0) - (held ? 8 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = a;
        }
      }
      if (best && hdistance(best.pos, log.pos) / 5 + 2 < log.expiresAt - sim.time) {
        this.recovery = { log: log.id, bot: best.id };
        return;
      }
    }
    this.recovery = null;
  }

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
      this.rescue = this.handOff = null;
      this.reclaimed = null;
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
    const theirs = this.stillTheirs(sim, able);
    for (const t of downed) {
      if (t.id === theirs?.target) continue;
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
    this.rescue = theirs ? { target: theirs.target, rescuer: theirs.by, cover: coverFor(theirs.by) } : null;
  }

  /** The pickup a human took on, while they are up and a bot could still step in behind them. */
  private stillTheirs(sim: Sim, able: readonly Actor[]): Squad['handOff'] {
    const h = this.handOff;
    if (!h) return null;
    const t = sim.actor(h.target);
    const by = sim.actor(h.by);
    if (t?.down && t.life === 'downed' && by?.life === 'alive' && able.some((a) => t.down!.bleed > pickupTime(a, t) + 3)) {
      const d = hdistance(by.pos, t.pos);
      h.closest = Math.min(h.closest, d);
      // What their own walking has gained: a casualty crawling over to them does not count.
      const stuck = sim.time - h.since > HAND_BACK.dawdle && hdistance(h.from, t.pos) - d < HAND_BACK.headway;
      if (t.revivedBy !== null || d < HAND_BACK.there || (d <= h.closest + HAND_BACK.away && !stuck)) return h;
    }
    if (t?.life === 'downed' && by?.life === 'alive') this.reclaimed = h.target;
    this.handOff = null;
    return null;
  }

  /**
   * A human calling the squad somewhere else while a bot is on its way to a casualty takes the
   * pickup on, if they can still make it: the bot is then free to cover.
   */
  private takeOver(sim: Sim, p: PingMark, author: Actor, members: readonly Member[]): void {
    const r = this.rescue;
    if (!r || author.life !== 'alive' || author.id === r.target) return;
    const t = sim.actor(r.target);
    if (!t?.down || t.life !== 'downed' || t.revivedBy !== null) return;
    // A mark beside the casualty is a call to them, not away, and one far off is a call to move on.
    // One in the salt will be refused.
    const gap = hdistance(p.pos, t.pos);
    if (gap < 5 || gap > COVER_REACH || T.outside(T.safeCircle(sim, 5), p.pos, 0) || t.down.bleed < pickupTime(author, t) + 2) return;
    this.handOff = { target: t.id, by: author.id, ping: p.id, since: sim.time, from: clone(author.pos), closest: hdistance(author.pos, t.pos) };
    this.reclaimed = null;
    this.assignRescue(sim, members);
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
    // Only Trios has supplies to carry over; elsewhere a request for ammunition is just answered.
    const seconds = p.kind === 'ammo' && sim.rules.id !== 'trios' ? undefined : ORDER_SECONDS[p.kind];
    const order: Order = {
      ping: p.id, kind: p.kind, pos: clone(p.pos), target: p.target, author: p.author,
      until: sim.time + (seconds ?? 8), rejected: new Set(),
    };
    if (seconds !== undefined) this.order = order;
    if (p.kind === 'revive') {
      // Asking for help gives a pickup back.
      this.handOff = null;
      this.assignRescue(sim, members);
    } else if (SENDS_AWAY.has(p.kind)) this.takeOver(sim, p, author, members);
    // Replies owed to the standing call are kept: a mark that does not replace it must not leave bots
    // following it unanswered. Anything else still pending is superseded.
    for (let i = this.acks.length - 1; i >= 0; i--) if (this.acks[i]!.order !== this.order) this.acks.splice(i, 1);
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

  /**
   * Trios: a log being taken to a station; else somewhere new in the district the squad is in,
   * kept inside the coming circle. Squads mostly hold their ground: early on they sometimes move
   * over to a neighbouring district, and the last ones left close on the middle.
   */
  private triosObjective(sim: Sim, at: Vec3): Vec3 {
    if (this.errand && this.errand.until > sim.time) return this.errand.pos;
    const z = sim.zone;
    const circle = z?.active ? (z.shrinkStart === Infinity ? z.current : z.next) : null;
    const held = this.objective;
    if (held && hdistance(at, held) > 5 && sim.time < this.objectiveUntil && !T.outside(circle, held, 0)) return held;
    let area: { center: Vec3; radius: number } | undefined = sim.map.areas[0];
    for (const a of sim.map.areas) if (hdistance(a.center, at) < hdistance(area!.center, at)) area = a;
    if (!area) return at;
    if (sim.time >= this.moveOnAt) {
      const settled = this.moveOnAt > 0;
      this.moveOnAt = sim.time + this.rng.range(ROAM.every[0], ROAM.every[1]);
      const restless = standing(sim) >= squadsIn(sim) || (standing(sim) > HUNT.squads && sim.time - this.signAt > ROAM.quiet);
      const moving = settled && restless && this.rng.chance(ROAM.chance);
      const near = sim.map.areas.filter((a) => a !== area).sort((a, b) => hdistance(a.center, at) - hdistance(b.center, at));
      this.roam = moving ? near[this.rng.int(ROAM.choices)] ?? null : null;
    }
    if (this.roam) area = this.roam;
    // A district the salt is leaving is no place to patrol (every point of it would come out on the
    // rim): move to the nearest one the circle still holds, else into the circle itself.
    if (circle) {
      const margin = Math.min(20, circle.r * 0.4);
      if (T.outside(circle, area!.center, margin)) {
        const held = sim.map.areas.filter((a) => !T.outside(circle, a.center, margin));
        held.sort((a, b) => hdistance(a.center, at) - hdistance(b.center, at));
        area = held[0] ?? { center: vec(circle.x, at.y, circle.z), radius: circle.r };
      }
    }
    // Late on, with the count of squads public, a district search finds nobody: close on the middle of the circle.
    if (circle && z!.phase >= HUNT.phase && standing(sim) <= HUNT.squads) {
      area = { center: vec(circle.x, at.y, circle.z), radius: Math.max(20, circle.r * 0.5) };
    }
    this.objective = this.patrolPoint(sim, at, area, circle);
    this.objectiveUntil = sim.time + 25;
    return this.objective;
  }

  /** A random point of the district that the leader can actually walk, climb or ride to. */
  private patrolPoint(sim: Sim, at: Vec3, area: { center: Vec3; radius: number }, circle: Circle | null): Vec3 {
    const nav = buildNav(sim.map);
    for (let tries = 0; tries < 4; tries++) {
      const angle = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(4, area.radius * 0.6);
      let p = vec(area.center.x + Math.cos(angle) * r, area.center.y, area.center.z + Math.sin(angle) * r);
      if (circle) p = T.into(circle, p, Math.min(20, circle.r * 0.4));
      for (const y of [area.center.y, at.y]) {
        const q = nav.nearest(vec(p.x, y, p.z));
        if (q && nav.reachable(at, q)) return q;
      }
    }
    return circle ? vec(circle.x, at.y, circle.z) : at;
  }

  /**
   * Breakwater: whether the squad follows its player or goes on without them. `player` is the one it
   * would follow (null when down or out), `first` the bot that would lead instead.
   */
  followOrLead(sim: Sim, player: Actor | null, first: Actor): void {
    const w = this.waiting;
    const o = this.order;
    if (!player) {
      this.ahead = false;
      this.waiting = null;
    } else if (o && o.author === player.id && o.until > sim.time) {
      // A call of theirs in hand is being directed, not left: the wait starts once it has run out.
      this.ahead = false;
      this.waiting = { at: clone(player.pos), since: sim.time };
    } else if (!w || hdistance(player.pos, w.at) > AHEAD.still) {
      // Coming along behind is not leading: only past the front of the squad, or away from it, is.
      if (w && this.ahead) {
        const goal = this.objectiveFor(sim, first.pos);
        const gap = hdistance(player.pos, first.pos);
        if (hdistance(player.pos, goal) + 3 < hdistance(first.pos, goal) || (gap > AHEAD.left && gap > hdistance(w.at, first.pos))) this.ahead = false;
      }
      this.waiting = { at: clone(player.pos), since: sim.time };
    } else if (!this.ahead && sim.time - w.since >= AHEAD.wait && sim.time - this.signAt >= AHEAD.quiet) {
      this.ahead = this.movingUp = true;
    }
  }

  /** Where the other side came in, more or less: home mirrored through the middle of the map. */
  private farSide(sim: Sim): { center: Vec3; far: Vec3 } {
    const b = sim.map.bounds;
    const center = vec((b.min.x + b.max.x) / 2, this.home.y, (b.min.z + b.max.z) / 2);
    const toFar = hdir(this.home, center);
    const reach = hdistance(this.home, center) * 1.8;
    return { center, far: vec(this.home.x + toFar.x * reach, this.home.y, this.home.z + toFar.z * reach) };
  }

  /** With nothing to react to: the closing zone, else the middle, the far side, then landmarks. */
  objectiveFor(sim: Sim, at: Vec3): Vec3 {
    if (sim.rules.id === 'trios') return this.triosObjective(sim, at);
    const z = sim.zone;
    if (z?.active && z.shrinkStart !== Infinity) {
      const quiet = sim.time - Math.max(this.signAt, PRESS.after) >= PRESS.quiet;
      if (!sim.rules.mirrored || !quiet) return vec(z.next.x, at.y, z.next.z);
      // Never out ahead of the front to do it: the two would pull a bot to and fro at its edge.
      const inside = T.safeCircle(sim, 9)!;
      return T.into(inside, this.farSide(sim).far, Math.min(4, inside.r * 0.5));
    }
    if (this.objective && hdistance(at, this.objective) > 4 && sim.time < this.objectiveUntil) return this.objective;
    const { center, far } = this.farSide(sim);
    const stops = [center, far, ...sim.map.areas.map((a) => a.center)];
    if (this.objective) this.objectiveStep = this.objectiveStep < 1 ? 1 : 2 + this.rng.int(Math.max(1, stops.length - 2));
    this.objective = stops[this.objectiveStep % stops.length]!;
    this.objectiveUntil = sim.time + 24;
    return this.objective;
  }
}

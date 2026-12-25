/**
 * What to do next. Each behavior reads only what the bot knows (its memory, its squad's shared
 * picture and the public rules such as the salt front), scores the situation, and the winner
 * proposes a plan. Later modes can add looting or returns as further entries.
 */
import { CLOUD, MOVE, VITALS, WAKE } from '../config/tuning';
import { WEAPONS } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { clone, closestSegmentT, distance, flatForward, flatRight, hdir, hdistance, lerp, vec } from '../core/math';
import type { Rng } from '../core/rng';
import { eyePos } from '../sim/actor';
import { chestPos } from '../sim/combat/hitbox';
import { sightClear } from '../sim/combat/vision';
import { bestConsumable } from '../sim/combat/weapons';
import type { Sim } from '../sim/sim';
import { inReviveReach } from '../sim/squad/interact';
import type { Actor, Circle, Device, Wake, Zone } from '../sim/types';
import { atMark, EFFECTIVE_RANGE, PREFERRED_RANGE } from './combat';
import { canPlace, chokeAnchors, groundToward, ready, throwSolution, towPlan } from './kit';
import type { CastKind } from './kit';
import { viewArc } from './perception';
import type { Contact, Perception, SeenWake } from './perception';
import type { Profile } from './profile';
import type { Role, Squad } from './squad';
import * as T from './tactics';
import { gift } from './trios/gear';
import type { Stash } from './trios/stash';
import type { Use } from './trios/use';

export interface CastRequest {
  kind: CastKind;
  points: Vec3[];
  reason: string;
}

export interface Plan {
  goal: string;
  why: string;
  dest: Vec3 | null;
  stop: number;
  sprint: boolean;
  /** Stay low once there. */
  crouch: boolean;
  /** Where to watch when nothing is in view. */
  look: Vec3 | null;
  /** A marked place this plan is about: enemies there come first. */
  focus: Vec3 | null;
  fire: boolean;
  /** Sidestep while fighting from the destination. */
  strafe: boolean;
  heal: boolean;
  revive: number | null;
  /** Downed guard raised. */
  guard: boolean;
  holster: boolean;
  /** May slide-jump a wake for the squad on the way. */
  launch: boolean;
  /** A hostile wake being ridden after whoever laid it: taken even into their midst. */
  chase: number | null;
  cast: CastRequest | null;
  /** Trios: something to take or work once in reach. */
  use: Use | null;
  /** Fight from half cover: up to shoot, down again. */
  peek: boolean;
  /** Running for cover: only somebody close is worth stopping to shoot. */
  toCover: boolean;
}

export interface Memory {
  /** Last position chosen for a goal, and the threat it was chosen against. */
  spot: Vec3 | null;
  spotGoal: string;
  spotAt: number;
  spotThreat: Vec3;
  /** Which way this bot flanks. */
  side: number;
  screenedAt: number;
  /** Downed ally whose shooter is being cleared first, and since when. */
  clearFor: number;
  clearSince: number;
  /** Last time a revive was abandoned to fight. */
  brokeOffAt: number;
  /** Breakwater: last time an enemy close by kept this bot from patching up. */
  closeAt: number;
  /** Trios: the salt-front phase this bot has set off inward for. It does not go back out in it. */
  rotating: number;
  /** The phase in which it found it could not leave going any later, and the one it got inside for. */
  urgent: number;
  arrived: number;
  /** Trios: until then, going in carries on, however far inside it has already got. */
  pullUntil: number;
  /** Trios: a fight being broken off: where they were, and until when to keep going regardless. */
  breaking: { from: Vec3; until: number } | null;
  /** A squadmate's wake being followed to a downed ally: its two ends, and until when to bother. */
  follow: { target: number; from: Vec3; to: Vec3; creator: number; until: number } | null;
  /** The last wake this bot chose not to take, and why (shown with its reason). */
  passed: { at: number; why: string } | null;
}

export interface Ctx {
  sim: Sim;
  me: Actor;
  profile: Profile;
  rng: Rng;
  senses: Perception;
  squad: Squad;
  memory: Memory;
  /** Squadmates still in the round (standing or downed), not me. */
  allies: Actor[];
  /** Where squadmates are or are going. */
  crowd: Vec3[];
  /** Hostiles believed on their feet, most pressing first. */
  threats: Contact[];
  /** Remembered eye positions of those threats. */
  eyes: Vec3[];
  zone: Circle | null;
  /** Shared per-tick allowance for position searches. */
  spend(): boolean;
  /** Trios: supplies this bot knows of. */
  stash: Stash;
  /** No progress toward the last destination for a few seconds. */
  stalled: boolean;
  /** Could a walk from here ever arrive? */
  reachable(p: Vec3): boolean;
  /** How far that walk would be, or Infinity. */
  walk(p: Vec3): number;
  /** The wake the plan in hand is chasing down, if it is a chase. */
  chasing: number | null;
  /** The goal of the plan in hand: a choice already made is given up a little less readily than taken. */
  goal: string | null;
}

export interface Behavior {
  goal: string;
  score(c: Ctx): number;
  plan(c: Ctx): Plan;
}

export const plan = (goal: string, why: string, p: Partial<Plan> = {}): Plan => ({
  goal, why, dest: null, stop: 0.6, sprint: false, crouch: false, look: null, fire: true, strafe: false,
  heal: false, revive: null, guard: false, holster: false, launch: false, chase: null, cast: null, use: null, focus: null, peek: false, toCover: false, ...p,
});

const hp = (a: Actor): number => a.health + a.shield;
/**
 * Breakwater, the front all but closed: there is no ground left to trade from, and waiting for the
 * other side to show only leaves it to the salt.
 */
const lastStand = (c: Ctx): boolean => !!c.sim.rules.mirrored && !!c.zone && c.zone.r < 10;
/** Trios is played over a big map with loot: a few judgements differ from the arena modes. */
const trios = (c: Ctx): boolean => c.sim.rules.id === 'trios';
/** The mirrored squad fight on Breakwater, where cover, shields and patience decide it. */
const mirrored = (c: Ctx): boolean => !!c.sim.rules.mirrored;
const head = (p: Vec3): Vec3 => T.up(p, 1.4);
const opts = (c: Ctx): T.SpotOptions => ({
  others: c.crowd, zone: c.zone, rng: c.rng, lanes: enemyLanes(c).map((g) => [g.pos, g.end!] as const),
});

/** Enemy Crosswind lanes this bot knows of and that have a little while left. */
const enemyLanes = (c: Ctx): Device[] =>
  c.sim.devices.filter((d) => d.kind === 'gust' && d.end !== null && d.squad !== c.me.squad && d.until - c.sim.time > 1 && c.senses.lanes.has(d.id));
const gunRange = (a: Actor): number => {
  const w = a.weapons[a.active];
  return w ? PREFERRED_RANGE[w.id] : 12;
};

function underThreat(c: Ctx): boolean {
  if (c.sim.time - c.senses.hurtAt < 2) return true;
  return c.threats.some((t) => t.visible || c.sim.time - t.updatedAt < 2.5);
}

function nearest(list: readonly Actor[], p: Vec3): Actor | null {
  let best: Actor | null = null;
  for (const a of list) if (!best || hdistance(a.pos, p) < hdistance(best.pos, p)) best = a;
  return best;
}

/** Reuse the last position chosen for this goal until it goes stale. */
function spot(c: Ctx, goal: string, threat: Vec3, maxAge: number, find: () => Vec3 | null): Vec3 | null {
  const m = c.memory;
  if (m.spot && m.spotGoal === goal && c.sim.time - m.spotAt < maxAge && hdistance(m.spotThreat, threat) < 4) return m.spot;
  if (!c.spend()) return m.spotGoal === goal ? m.spot : null;
  m.spot = find();
  m.spotGoal = goal;
  m.spotAt = c.sim.time;
  m.spotThreat = clone(threat);
  return m.spot;
}

const downed: Behavior = {
  goal: 'downed',
  score: (c) => (c.me.life === 'downed' ? 1000 : 0),
  plan(c) {
    const { me, sim } = c;
    const threat = c.threats[0]?.pos ?? c.senses.hurtFrom ?? c.senses.noise;
    const guard = !!threat && (sim.time - c.senses.hurtAt < 3 || c.threats.some((t) => t.visible || sim.time - t.updatedAt < 4));
    const look = threat ? T.up(threat, 1.1) : null;
    if (me.revivedBy !== null) return plan('downed', 'being revived: guard toward the threat', { look, guard, fire: false });
    let dest: Vec3 | null = null;
    let why = 'down: holding still with guard toward the threat';
    if (c.eyes.length && T.exposed(sim, c.eyes, T.up(me.pos, 0.6))) {
      dest = spot(c, 'downed', c.eyes[0]!, 3, () => T.findCover(sim, me.pos, c.eyes, opts(c)));
      why = 'down: crawling out of the line of fire';
    }
    if (!dest) {
      const helper = nearest(c.allies.filter((a) => a.life === 'alive'), me.pos);
      if (helper && hdistance(helper.pos, me.pos) > 1.5) {
        dest = clone(helper.pos);
        why = `down: crawling toward ${helper.name}`;
      }
    }
    return plan('downed', why, { dest, stop: 1.4, look, guard, fire: false });
  },
};

const evade: Behavior = {
  goal: 'evade',
  score: (c) => (c.me.life === 'alive' && liveFrag(c) ? 950 : 0),
  plan(c) {
    const frag = liveFrag(c)!;
    const d = hdir(frag, c.me.pos);
    const away = d.x || d.z ? d : vec(1, 0, 0);
    const dest = T.standPoint(c.sim, c.me.pos.x + away.x * 7, c.me.pos.y, c.me.pos.z + away.z * 7)
      ?? T.findCover(c.sim, c.me.pos, [T.up(frag, 0.2)], opts(c));
    return plan('evade', 'frag: getting clear', { dest, sprint: true, look: c.threats[0] ? head(c.threats[0].pos) : null });
  },
};

/** A frag this bot can see (or that landed at its feet). */
function liveFrag(c: Ctx): Vec3 | null {
  const { me, sim } = c;
  for (const t of sim.throwables) {
    if (t.kind !== 'frag' || distance(t.pos, me.pos) > 6) continue;
    if (distance(t.pos, me.pos) < 2.5) return t.pos;
    const eye = eyePos(me);
    const at = T.up(t.pos, 0.1);
    if (viewArc(eye, me.yaw, me.pitch, at) && sightClear(sim, eye, at)) return t.pos;
  }
  return null;
}

/** The circle being closed on is the final one, which has no inside. */
const lastCircle = (z: Zone): boolean => z.next.r <= 1;
/** In the last circle, how near the point counts as being there. */
const lastReach = (z: Zone): number => Math.max(4, z.current.r * 0.35);
/** The ground to stay on once set off: inside the coming circle, or near the last one's point. */
export const coming = (z: Zone): Circle => (lastCircle(z) ? { x: z.next.x, z: z.next.z, r: lastReach(z) } : z.next);

/**
 * Trios: the player is still outside the coming circle and there is time to get there after them, so
 * the squad stays with them instead of setting off for the edge on its own. Once this bot could not
 * leave any later (its `urgent` phase) it goes, player or not.
 */
function holdingWithPlayer(c: Ctx): boolean {
  const z = c.sim.zone;
  if (!trios(c) || !z?.active || z.shrinkStart === Infinity || c.memory.urgent === z.phase) return false;
  const lead = anchor(c);
  return lead.human && T.outside(coming(z), lead.pos, 0);
}

/**
 * Trios: no time left for an errand that leads out again: going in could not be left any later, and
 * `p` lies outside the ground to be on. Elsewhere no bot ever sets off like that (`urgent` stays at
 * its starting value, which would read as the first phase), so never.
 */
export function outOfTime(c: Pick<Ctx, 'sim' | 'memory'>, p: Vec3): boolean {
  const z = c.sim.zone;
  return c.sim.rules.id === 'trios' && !!z?.active && z.shrinkStart !== Infinity && c.memory.urgent === z.phase
    && T.outside(coming(z), p, 0);
}

const zone: Behavior = {
  goal: 'zone',
  score(c) {
    const z = c.sim.zone;
    if (!z?.active || c.me.life !== 'alive') return 0;
    if (T.outside(z.current, c.me.pos, 0.5)) return 900;
    // Breakwater: move only as the front comes on, a few seconds ahead of it and a step to spare.
    if (mirrored(c)) return T.outside(c.zone, c.me.pos, c.goal === 'zone' ? 3 : 1) ? 650 : 0;
    // The last circle closes to a point, so nothing is ever inside the next one. What counts then is
    // being near the middle, and from there the other behaviours fight. Otherwise, once properly
    // inside, only stepping out again counts: a path brushing the edge is no reason to turn round.
    const arrived = c.memory.arrived === z.phase;
    const inside = lastCircle(z)
      ? Math.hypot(c.me.pos.x - z.next.x, c.me.pos.z - z.next.z) <= lastReach(z) * (arrived ? 1.3 : 1)
      : !T.outside(z.next, c.me.pos, arrived ? 0 : 1.5);
    if (z.shrinkStart === Infinity) {
      c.memory.rotating = 0;
      return 0;
    }
    if (inside) {
      c.memory.arrived = z.phase;
      if (!trios(c) || c.sim.time >= c.memory.pullUntil) return 0;
    }
    const over = Math.hypot(c.me.pos.x - z.next.x, c.me.pos.z - z.next.z) - z.next.r;
    const left = z.shrinkStart - c.sim.time;
    if (!trios(c)) return left < over / 5.5 + 7 ? 650 : 0;
    // A long way round streets and channels: leave in good time, and drift early while it is quiet.
    const travel = (over * 1.3 + 10) / 5.5;
    // Once set off, carry on to the circle and stay in it (the loot choice goes by this too): turning
    // back for supplies would only repeat the trip, or have the bot pacing to and fro at its edge.
    // And what has become urgent stays so, though each step in shortens the way still to go.
    if (left < travel + 12) c.memory.urgent = z.phase;
    const urgent = c.memory.urgent === z.phase;
    if (holdingWithPlayer(c)) return 0;
    if (urgent || travel > 8) c.memory.rotating = z.phase;
    const score = urgent ? 650 : c.memory.rotating === z.phase ? 340 : 0;
    // Released right at the edge, the next errand's first steps would as often as not cross it again.
    if (score && !inside) c.memory.pullUntil = c.sim.time + 3;
    return score;
  },
  plan(c) {
    const z = c.sim.zone!;
    if (mirrored(c)) {
      const inner = T.safeCircle(c.sim, 9)!;
      // In the last few metres, someone known to be there and out of sight is walked down.
      const foe = lastStand(c) ? c.threats.find((t) => !t.visible && c.sim.time - t.updatedAt < 6) : undefined;
      const q = foe ? T.into(inner, foe.pos, 0.5) : T.into(inner, c.me.pos, Math.min(4, inner.r * 0.5));
      const dest = T.footingIn(c.sim, inner, q, [foe?.pos.y ?? c.me.pos.y, c.me.pos.y, c.squad.home.y]) ?? q;
      const why = T.outside(z.current, c.me.pos, 0.5) ? 'outside the salt front: moving in' : 'keeping ahead of the front';
      return plan('zone', why, { dest, stop: 1, sprint: true, look: c.threats[0] ? head(c.threats[0].pos) : null, launch: true });
    }
    const last = lastCircle(z);
    const circle = last ? z.current : z.next;
    // In the last circle make for the point itself, a squad spread round it for as long as there is room.
    const bearing = c.me.id * 2.4;
    const spread = Math.min(3, z.current.r * 0.3);
    let p = last
      ? vec(z.next.x + Math.cos(bearing) * spread, c.me.pos.y, z.next.z + Math.sin(bearing) * spread)
      : T.into(circle, c.me.pos, Math.min(trios(c) ? 25 : 4, circle.r * 0.4));
    // Stuck on the way: aim for a different part of the circle.
    if (c.stalled) p = T.into(circle, vec(circle.x + (p.z - circle.z), p.y, circle.z - (p.x - circle.x)), 2);
    const dest = T.footingIn(c.sim, circle, p, trios(c) ? [c.me.pos.y, 0.5, 3] : [c.me.pos.y, c.squad.home.y]) ?? p;
    const why = T.outside(z.current, c.me.pos, 0.5) ? 'outside the salt front: moving in' : 'rotating before the front closes';
    return plan('zone', why, { dest, stop: 1, sprint: true, look: c.threats[0] ? head(c.threats[0].pos) : null, launch: true });
  },
};

/** Walk to the downed ally's side and hold the revive. */
function approach(c: Ctx, t: Actor, why: string): Plan {
  const { me, sim } = c;
  const watch = c.threats[0] ? head(c.threats[0].pos) : null;
  if (inReviveReach(sim, me, t) && hdistance(me.pos, t.pos) <= 1.75) {
    return plan('revive', `reviving ${t.name}`, { revive: t.id, fire: false, look: watch ?? T.up(t.pos, 0.5) });
  }
  const side = spot(c, 'revive', t.pos, 1, () => {
    const mates = sim.actors.filter((a) => a.squad === me.squad && a.id !== me.id && a.id !== t.id && a.life !== 'out');
    return T.reviveSpot(sim, me.pos, t.pos, c.eyes, mates.map((a) => a.pos))?.pos ?? null;
  });
  const far = hdistance(me.pos, t.pos);
  // Arrived beside them but still out of reach (a wall or ledge between): close right in.
  const dest = side && hdistance(me.pos, side) > 0.6 ? side : t.pos;
  return plan('revive', why, { dest: clone(dest), stop: dest === t.pos ? 1 : 0.3, sprint: far > 5, look: far < 6 ? watch : null });
}

/**
 * Where to burst a rescue screen between the casualty and the shooter. A rigger with a tow to
 * throw must still see them, so the cloud goes beyond them and, if it can, hides the rigger too.
 */
function screenPoint(c: Ctx, t: Actor, shooter: Vec3): Vec3 {
  const { me, sim } = c;
  const toward = (from: Vec3, d: number): Vec3 => lerp(from, shooter, Math.min(0.9, d / hdistance(from, shooter)));
  if (me.specialist !== 'spool' || !ready(sim, me, 'tow')) return lerp(t.pos, shooter, Math.min(0.5, 3 / hdistance(t.pos, shooter)));
  const eye = T.up(shooter, T.STAND_EYE);
  const chest = chestPos(t);
  const mine = eyePos(me);
  // The cloud bursts about a metre above where the grenade comes to rest.
  const blocks = (p: Vec3, a: Vec3, b: Vec3, margin: number): boolean => T.chord(T.up(p, 1), CLOUD.radius, a, b) > CLOUD.opaqueDepth + margin;
  let fallback: Vec3 | null = null;
  for (const p of [...[3, 4.6, 6, 8, 10].map((d) => toward(t.pos, d)), ...[4.6, 6, 8].map((d) => toward(me.pos, d))]) {
    if (!blocks(p, eye, chest, 0.8) || blocks(p, mine, chest, -0.4)) continue;
    if (blocks(p, eye, T.up(me.pos, 1.2), 0.8)) return p;
    fallback ??= p;
  }
  return fallback ?? toward(t.pos, CLOUD.radius + 0.4);
}

const revive: Behavior = {
  goal: 'revive',
  score(c) {
    const r = c.squad.rescue;
    if (!r || r.rescuer !== c.me.id || c.me.life !== 'alive') return 0;
    const t = c.sim.actor(r.target);
    if (!t || t.life !== 'downed' || !t.down) return 0;
    if (c.me.interaction?.kind === 'revive') return 820;
    const spare = t.down.bleed - hdistance(c.me.pos, t.pos) / 6;
    // Having just broken off to fight, or hurt and under fire with time in hand, look after yourself first.
    if (spare > 7 && (c.sim.time - c.memory.brokeOffAt < 2.5 || (c.sim.time - c.senses.hurtAt < 1.5 && hp(c.me) < 90))) return 400;
    return t.down.bleed < 10 ? 740 : 700;
  },
  plan(c) {
    const { me, sim } = c;
    const t = sim.actor(c.squad.rescue!.target)!;
    const recent = c.threats.filter((th) => sim.time - th.updatedAt < 6);
    const bleed = t.down!.bleed;
    if (me.interaction?.kind === 'revive') {
      const close = recent.find((th) => th.visible && hdistance(me.pos, th.pos) < 8);
      const heavy = sim.time - c.senses.hurtAt < 0.4 && hp(me) < 50;
      if ((close && me.interaction.progress < 2.5) || (heavy && bleed > 8)) {
        c.memory.brokeOffAt = sim.time;
        return plan('revive', `breaking off ${t.name}'s revive to fight back`, { look: recent[0] ? head(recent[0].pos) : null });
      }
      return plan('revive', `reviving ${t.name}`, { revive: t.id, fire: false, look: recent[0] ? head(recent[0].pos) : T.up(t.pos, 0.5) });
    }
    const travel = hdistance(me.pos, t.pos) / 6;
    if (bleed < travel + 6.5) return approach(c, t, `${t.name} is bleeding out: going straight in`);
    const body = T.up(t.pos, 0.56);
    const watchers = recent.filter((th) => hdistance(th.pos, t.pos) < 9 || T.canShoot(sim, T.up(th.pos, T.STAND_EYE), body));
    const w = watchers[0];
    if (!w) return approach(c, t, `no one has a shot: going to revive ${t.name}`);

    const eyes = recent.map((th) => T.up(th.pos, T.STAND_EYE));
    if (ready(sim, me, 'tow')) {
      // The cast is quick: being in view only holds it back while the rigger is actually taking fire.
      if (!T.exposed(sim, eyes, T.up(me.pos, 1.2)) || sim.time - c.senses.hurtAt > 2) {
        const tow = towPlan(sim, me, t);
        if (tow.valid && tow.dest && !T.exposed(sim, eyes, T.up(tow.dest, 0.56))) {
          return plan('revive', `towing ${t.name} out of their sightline`, {
            fire: false, look: chestPos(t), cast: { kind: 'tow', points: [chestPos(t)], reason: 'rescue tow' },
          });
        }
      }
      const from = spot(c, 'tow', t.pos, 3, () => T.towSpot(sim, me.pos, t.pos, eyes));
      if (from && bleed > travel + 9 && hdistance(me.pos, from) > 0.5 && hdistance(me.pos, from) < 14) {
        return plan('revive', `finding cover to tow ${t.name} from`, { dest: from, stop: 0.3, sprint: true, look: chestPos(t) });
      }
    }
    const screened = sim.time - c.memory.screenedAt < 9;
    const far = watchers.find((th) => hdistance(th.pos, t.pos) > 6);
    if (!screened && far && ready(sim, me, 'cloud')) {
      const at = screenPoint(c, t, far.pos);
      if (hdistance(me.pos, at) < 17 && throwSolution(sim, me, at, 'cloud')) {
        return plan('revive', `screening ${t.name} with a cloud first`, {
          look: head(far.pos), cast: { kind: 'cloud', points: [at], reason: 'rescue screen' },
        });
      }
    }
    // Still time: take a shooter off the angle from cover before kneeling down in front of them.
    const m = c.memory;
    if (m.clearFor !== t.id) {
      m.clearFor = t.id;
      m.clearSince = sim.time;
    }
    const outgunned = watchers.length > 1 && hp(me) < 120;
    if (!screened && bleed > travel + 9 && (outgunned || (sim.time - m.clearSince < 5 && hp(me) > 70))) {
      const range = Math.max(10, Math.min(24, hdistance(me.pos, w.pos)));
      const pos = spot(c, 'clear', w.pos, 3, () => T.firingSpot(sim, lerp(me.pos, t.pos, 0.3), me.pos, w.pos, range, opts(c)));
      return plan('revive', `clearing the angle on ${t.name} first`, { dest: pos ?? clone(me.pos), look: head(w.pos), strafe: true });
    }
    return approach(c, t, `slipping in on the hidden side of ${t.name}`);
  },
};

/**
 * A squadmate's wake that leads to a downed ally: one perceived now that can still be caught, or
 * the one already being followed. Null with anyone known to be waiting at the far end.
 */
function wakeTo(c: Ctx, t: Actor): { from: Vec3; to: Vec3; creator: number } | null {
  const { me, sim, senses, memory } = c;
  let found = memory.follow && memory.follow.target === t.id && memory.follow.until > sim.time ? memory.follow : null;
  for (const w of sim.wakes) {
    if (w.squad !== me.squad || w.creator === me.id || !senses.wakes.has(w.id) || w.until - sim.time < 1) continue;
    const from = w.points[0]!;
    const to = w.points[w.points.length - 1]!;
    // Laid toward them, ending near them, still ahead of us and near enough to get onto.
    if (hdistance(to, t.pos) > 12 || hdistance(to, t.pos) > hdistance(from, t.pos) - 3) continue;
    if (hdistance(me.pos, t.pos) < hdistance(to, t.pos) + 4) continue;
    if (w.points.every((p) => hdistance(me.pos, p) > (w.until - sim.time) * 7)) continue;
    found = { target: t.id, from, to, creator: w.creator, until: sim.time + 6 };
  }
  if (!found || hdistance(me.pos, found.to) < 2.5) return null;
  const { to } = found;
  if (!c.threats.some((th) => sim.time - th.updatedAt < 5 && hdistance(th.pos, to) < 10)) return found;
  pass(c, found.creator, ` to ${t.name}`, 'someone is waiting at the far end');
  return null;
}

/** Note a wake this bot could have taken and will not. */
function pass(c: Ctx, creator: number, where: string, why: string): void {
  const whose = c.sim.actor(creator)?.human ? 'your' : 'the';
  c.memory.passed = { at: c.sim.time, why: `not taking ${whose} wake${where}: ${why}` };
}

const follow: Behavior = {
  goal: 'follow',
  score(c) {
    const r = c.squad.rescue;
    if (!r || c.me.life !== 'alive' || c.me.interaction || (r.rescuer !== c.me.id && r.cover !== c.me.id)) return 0;
    const t = c.sim.actor(r.target);
    const w = t && t.life === 'downed' ? wakeTo(c, t) : null;
    if (!t || !w) return 0;
    const o = c.squad.order;
    // Told to hold or defend somewhere: that stands, wake or no wake.
    if (o && (o.kind === 'hold' || o.kind === 'defend') && o.until > c.sim.time && !o.rejected.has(c.me.id)) {
      pass(c, w.creator, ` to ${t.name}`, `${o.kind === 'hold' ? 'holding' : 'defending'} where told`);
      return 0;
    }
    // The rescuer goes this way rather than any other, short of a fight right beside it or going
    // straight in for someone bleeding out. Whoever covers them does not even stop for that fight:
    // the ribbon is gone in seconds, so it gets on and shoots what it can as it goes. Badly hurt, or
    // with the salt pressing, it looks after itself first.
    if (r.rescuer === c.me.id) return 735;
    return hp(c.me) < 45 || zone.score(c) >= 650 ? 600 : 770;
  },
  plan(c) {
    const { me, sim, memory } = c;
    const t = sim.actor(c.squad.rescue!.target)!;
    const w = wakeTo(c, t)!;
    const held = memory.follow;
    memory.follow = {
      target: t.id, from: clone(w.from), to: clone(w.to), creator: w.creator,
      // The deadline runs from when this wake was first taken up.
      until: held && held.target === t.id && hdistance(held.from, w.from) < 1 ? held.until : sim.time + 6,
    };
    // Get onto the near end of the ribbon first, then run its length: that is where the boost is.
    const ahead = (me.pos.x - w.from.x) * (w.to.x - w.from.x) + (me.pos.z - w.from.z) * (w.to.z - w.from.z) > 0;
    const dest = ahead || hdistance(me.pos, w.from) < 1.2 ? w.to : w.from;
    const th = c.threats[0];
    // Whatever position was held before is behind us now.
    memory.spotGoal = '';
    return plan('follow', `taking ${sim.actor(w.creator)?.human ? 'your' : 'the'} wake to ${t.name}`, {
      dest: clone(dest), stop: 0.8, sprint: true, look: th ? head(th.pos) : null,
    });
  },
};

/** Closer than this a quarry is simply fought; farther than this their wake does not reach. */
const CHASE_NEAR = 8;
const CHASE_FAR = 45;
/** On the way down a ribbon, anyone but whoever laid it has to be all but touching to be turned on. */
const CHASE_TURN = 3;
/** Metres of ribbon that must lie ahead of the point of joining for the ride to be worth the trip. */
const CHASE_RUN = 4;

interface Chase {
  wake: Wake;
  quarry: Contact;
  /** Where to get onto the ribbon. */
  entry: Vec3;
  /** As far along it as this bot has seen. */
  end: Vec3;
}

/**
 * The nearest point of the seen part of a ribbon, on this level, that still has a worthwhile length
 * of it ahead, and how much of it lies beyond that point.
 */
function entryTo(w: Wake, seen: SeenWake, p: Vec3): { at: Vec3; left: number } | null {
  let ahead = 0;
  let best: { at: Vec3; left: number } | null = null;
  for (let i = seen.head - 1; i >= 0; i--) {
    const a = w.points[i]!;
    const b = w.points[i + 1]!;
    const length = hdistance(a, b);
    // Not past the last place from which enough of it is left to ride.
    const t = Math.min(closestSegmentT(a, b, p), length > 0 ? (ahead + length - CHASE_RUN) / length : 0);
    ahead += length;
    // Only a stretch that has itself been in view can be made for.
    if (t < 0 || !seen.points.has(i) || !seen.points.has(i + 1)) continue;
    const at = lerp(a, b, t);
    if (Math.abs(at.y - p.y) <= 1.2 && (!best || hdistance(at, p) < hdistance(best.at, p))) best = { at, left: ahead - t * length };
  }
  return best;
}

/**
 * How near an enemy in view has to be before they are dealt with there and then. A bot chasing down
 * a wake (`chase`, its id) stays after whoever laid it, and runs past anyone else it can.
 */
export function atOnceWithin(sim: Sim, chase: number | null, who: number): number {
  const wake = chase === null ? undefined : sim.wakes.find((w) => w.id === chase);
  return wake && wake.creator !== who ? CHASE_TURN : CHASE_NEAR;
}

/**
 * A hostile wake this bot has seen, that runs after whoever laid it and can be got onto before it
 * fades. All that is judged is the seen part: the rest of the ribbon, and where it is going, is not
 * known. Taking it is a choice: see `holdBack`.
 */
function chaseOf(c: Ctx): Chase | null {
  const { me, sim, senses } = c;
  if (me.life !== 'alive' || me.interaction || !sim.wakes.length) return null;
  // Whoever is fetching or covering a downed squadmate does not go running off.
  const r = c.squad.rescue;
  if (r && (r.rescuer === me.id || r.cover === me.id)) return null;
  const lead = anchor(c);
  for (const w of sim.wakes) {
    const seen = w.squad === me.squad ? undefined : senses.ribbons.get(w.id);
    if (!seen) continue;
    const quarry = senses.contacts.get(w.creator);
    // There is nobody to go after unless something has been heard or seen of them since.
    if (!quarry || quarry.downed || quarry.updatedAt < w.born - 0.5) continue;
    // Once on it, ride it out.
    const to = w.points[seen.head]!;
    if (me.move.boost?.sourceId === w.id) return { wake: w, quarry, entry: to, end: to };
    // Out of sight, they are taken to be at least as far along as the ribbon has been seen to run.
    const mark = quarry.visible ? quarry.pos : to;
    const far = hdistance(me.pos, mark);
    if (far < CHASE_NEAR || far > CHASE_FAR || hdistance(to, mark) > far - 4) continue;
    // Trios: the same restraint as for any fight nobody started.
    if (trios(c) && !provoked(sim, me, c.allies) && far > Math.min(pickFight(c), longest(me))) continue;
    // The player's squad does not chase away from them.
    if (lead.human && hdistance(lead.pos, to) > 30) continue;
    const entry = entryTo(w, seen, me.pos);
    if (!entry) continue;
    // On it before it fades, the long way round if the straight one is walled off.
    const spare = (w.until - sim.time - 0.2) * MOVE.sprintSpeed;
    let run = hdistance(me.pos, entry.at);
    if (run > spare) continue;
    if (run > 2 && !T.walkable(sim, me.pos, entry.at)) run = c.walk(entry.at);
    // And only if getting on and riding is not much longer than just walking there: the speed it
    // gives makes up a few metres out of the way.
    if (run > spare || (run > 3 && run + entry.left / WAKE.boostMultiplier > c.walk(to) + 4)) continue;
    const no = holdBack(c, w, seen);
    if (no) pass(c, w.creator, '', no);
    else return { wake: w, quarry, entry: entry.at, end: to };
  }
  return null;
}

/** Why not to go down a wake that could otherwise be taken after them. */
function holdBack(c: Ctx, w: Wake, seen: SeenWake): string | null {
  const { me, sim } = c;
  if (hp(me) < 60) return 'too hurt to chase';
  if (!me.weapons.some((g) => g && g.ammo > 0)) return 'nothing loaded';
  const end = w.points[seen.head]!;
  if (T.outside(T.safeCircle(sim, 5), end, 0)) return 'it runs out into the salt';
  // Heads are counted before setting off; once after them, it does not think better of it half way.
  if (c.chasing === w.id) return null;
  // Those at or beyond its far end; anyone coming up behind is not waiting there.
  const along = hdir(w.points[seen.tail]!, end);
  const waiting = c.threats.filter((t) => sim.time - t.updatedAt < 6 && hdistance(t.pos, end) < 12
    && (t.pos.x - end.x) * along.x + (t.pos.z - end.z) * along.z > -4).length;
  const backing = c.allies.filter((a) => a.life === 'alive' && hdistance(a.pos, me.pos) < 15).length;
  return waiting >= 2 && waiting > backing ? `${waiting} of them wait where it ends` : null;
}

/** A rival's ribbon is a way after them. */
const pursue: Behavior = {
  goal: 'pursue',
  // Above a fight at range, and once set off (with the bonus for carrying on) above breaking off
  // for a graze; below anyone on top of us, being badly hurt and the squad's own needs.
  score(c) {
    const o = c.squad.order;
    if (o && o.until > c.sim.time && !o.rejected.has(c.me.id) && o.author !== c.me.id) return 0;
    return chaseOf(c) ? 545 : 0;
  },
  plan(c) {
    const { me, sim } = c;
    const { wake, quarry, entry, end: to } = chaseOf(c)!;
    // Get onto the ribbon first, then run its length.
    const on = me.move.boost?.sourceId === wake.id || hdistance(me.pos, entry) < 1.5;
    const laid = sim.actor(wake.creator);
    // Whatever position was held before is behind us now.
    c.memory.spotGoal = '';
    return plan('pursue', `chasing ${laid?.human ? 'you along your' : `${laid?.name} along their`} wake`, {
      dest: clone(on ? to : entry), stop: 0.8, sprint: true, look: head(quarry.pos), chase: wake.id,
    });
  },
};

const coverRescue: Behavior = {
  goal: 'cover-rescue',
  score(c) {
    const r = c.squad.rescue;
    const t = r && r.cover === c.me.id && c.me.life === 'alive' ? c.sim.actor(r.target) : undefined;
    if (!t || t.life !== 'downed') return 0;
    // With the pickup happening (or about to), staying by it matters more than a distant fight.
    const rescuer = c.sim.actor(r!.rescuer);
    return t.revivedBy !== null || (rescuer && hdistance(rescuer.pos, t.pos) < 8) ? 500 : 420;
  },
  plan(c) {
    const { me, sim } = c;
    const t = sim.actor(c.squad.rescue!.target)!;
    const th = c.threats[0];
    if (th && sim.time - th.updatedAt < 6) {
      const mid = lerp(t.pos, th.pos, Math.min(0.5, 6 / Math.max(1, hdistance(t.pos, th.pos))));
      const p = spot(c, 'cover-rescue', th.pos, 3, () => T.firingSpot(sim, mid, me.pos, th.pos, gunRange(me), opts(c)));
      return plan('cover-rescue', `covering the rescue of ${t.name}`, { dest: p, look: head(th.pos), strafe: true });
    }
    const d = hdir(t.pos, me.pos);
    const away = d.x || d.z ? d : vec(1, 0, 0);
    const p = spot(c, 'cover-rescue', t.pos, 4, () => T.standPoint(sim, t.pos.x + away.x * 3.5, t.pos.y, t.pos.z + away.z * 3.5));
    const outward = c.senses.noise ?? vec(t.pos.x + away.x * 12, t.pos.y, t.pos.z + away.z * 12);
    return plan('cover-rescue', `keeping watch over ${t.name}`, { dest: p, stop: 1, look: head(outward) });
  },
};

/** The nearest way out of an enemy lane that is close enough to matter. */
function laneExit(c: Ctx): Vec3 | null {
  let best: Vec3 | null = null;
  for (const g of enemyLanes(c)) if (hdistance(c.me.pos, g.end!) < 35 && (!best || hdistance(c.me.pos, g.end!) < hdistance(c.me.pos, best))) best = g.end;
  return best;
}

/** A Crosswind lane carries its riders to a known place: whoever is covering holds it. */
const watchLane: Behavior = {
  goal: 'watch-lane',
  score(c) {
    if (c.me.life !== 'alive' || c.squad.roles.get(c.me.id) !== 'cover') return 0;
    const r = c.squad.rescue;
    if (r && (r.rescuer === c.me.id || r.cover === c.me.id)) return 0;
    return laneExit(c) ? 450 : 0;
  },
  plan(c) {
    const exit = laneExit(c)!;
    const from = spot(c, 'watch-lane', exit, 4, () => T.firingSpot(c.sim, c.me.pos, c.me.pos, exit, gunRange(c.me), opts(c)));
    return plan('watch-lane', 'covering the way out of their lane', { dest: from, stop: 0.8, look: head(exit) });
  },
};

/**
 * Trios: squads that are only bots do not fight every fight to the end. The player's squad does as
 * the player does, so none of this applies to it.
 */
const careful = (c: Ctx): boolean => trios(c) && !c.squad.hasHuman;
/** Beyond this, without an edge, a fight is held at range rather than walked into. */
const HOLD_RANGE = 30;
/** Without an edge, a lost sighting is followed up only this close. */
const PUSH_WITHIN = 12;

/** An edge in this fight: one of them is known to have gone down near there a moment ago. */
function edge(c: Ctx, at: Vec3): boolean {
  for (const k of c.senses.contacts.values()) {
    if (k.downed && c.sim.time - k.updatedAt < 8 && hdistance(k.pos, at) < 30) return true;
  }
  return false;
}

/**
 * Disengaging: who counts, how near is too near to turn away from, how far to get, and for how many
 * seconds a break once begun is carried through (a threat hovering at the edge of being counted
 * would otherwise turn a bot to and fro on the spot).
 */
const BREAK = { from: 55, within: 8, run: 35, room: 35, reset: 20, commit: 5 };

/**
 * The enemies a fight is being lost to, or null if it is worth staying in. Judged on what this bot
 * knows: its own health, who it has seen or heard, and its squadmates on the squad panel.
 */
function losingTo(c: Ctx): Contact[] | null {
  const { me, sim, senses } = c;
  if (!careful(c) || me.life !== 'alive' || me.interaction) return null;
  if (!provoked(sim, me, c.allies) && sim.time - senses.hurtAt > 6) return null;
  // With the circle this small there is nowhere to run to.
  if (sim.zone?.active && sim.zone.current.r < BREAK.room) return null;
  const foes = c.threats.filter((t) => sim.time - t.updatedAt < 6 && hdistance(t.pos, me.pos) < BREAK.from);
  if (!foes.length || foes.some((t) => t.visible && hdistance(t.pos, me.pos) < BREAK.within)) return null;
  const standing = 1 + c.allies.filter((a) => a.life === 'alive').length;
  const short = standing < 1 + c.allies.length || c.allies.length < 2;
  const h = hp(me);
  const r = c.squad.rescue;
  // A revive under way is worth staying for.
  if (r && r.cover === me.id && h >= 60 && sim.actor(r.target)?.revivedBy !== null) return null;
  return h < (VITALS.health + me.maxShield) * c.profile.caution || foes.length > standing || (short && !edge(c, foes[0]!.pos)) ? foes : null;
}

/** A break under way that is still to be carried through: nobody has got on top of us meanwhile. */
function stillBreaking(c: Ctx): Vec3 | null {
  const b = c.memory.breaking;
  if (!b || c.sim.time >= b.until || !careful(c) || c.me.life !== 'alive' || c.me.interaction) return null;
  return c.threats.some((t) => t.visible && hdistance(t.pos, c.me.pos) < BREAK.within) ? null : b.from;
}

/** Somewhere to make for: away from them, toward the circle if outside its middle, out of sight if possible. */
function retreatPoint(c: Ctx, from: Vec3): Vec3 | null {
  const { me, sim } = c;
  const z = sim.zone;
  let away = hdir(from, me.pos);
  if (z?.active && Math.hypot(me.pos.x - z.next.x, me.pos.z - z.next.z) > z.next.r * 0.6) {
    const inward = hdir(me.pos, vec(z.next.x, me.pos.y, z.next.z));
    away = hdir(vec(), vec(away.x + inward.x * 0.7, 0, away.z + inward.z * 0.7));
  }
  if (!away.x && !away.z) away = vec(1, 0, 0);
  // Running out of the circle to come would only mean running back.
  const keep = z?.active && z.shrinkStart !== Infinity ? coming(z) : null;
  let open: Vec3 | null = null;
  let beyond: Vec3 | null = null;
  for (const angle of [0, 0.5, -0.5, 1.1, -1.1, 1.7, -1.7]) {
    const dir = T.turned(away, angle);
    const x = me.pos.x + dir.x * BREAK.run;
    const z1 = me.pos.z + dir.z * BREAK.run;
    const p = T.standPoint(sim, x, me.pos.y, z1) ?? T.standPoint(sim, x, 0.5, z1);
    if (!p || T.outside(c.zone, p, 2) || !c.reachable(p)) continue;
    if (T.outside(keep, p, 2)) beyond ??= p;
    else if (!T.exposed(sim, c.eyes, T.up(p, 1.2))) return p;
    else open ??= p;
  }
  // Out past it only for a bot already out there.
  return open ?? (T.outside(keep, me.pos, 1.5) ? beyond : null);
}

/** A fight going badly is broken off, to patch up and come back with whoever is left. */
const disengage: Behavior = {
  goal: 'disengage',
  // Above a fight at range and a hurt bot's nearby cover, below a revive, being badly hurt, the
  // salt and anyone on top of us.
  score: (c) => (losingTo(c) || stillBreaking(c) ? 565 : 0),
  plan(c) {
    const { me, sim } = c;
    const foes = losingTo(c);
    let from = c.memory.breaking?.from;
    if (foes) {
      c.squad.resetUntil = sim.time + BREAK.reset;
      from = vec(foes.reduce((n, t) => n + t.pos.x, 0) / foes.length, me.pos.y, foes.reduce((n, t) => n + t.pos.z, 0) / foes.length);
      c.memory.breaking = { from, until: sim.time + BREAK.commit };
    }
    const away = from!;
    const dest = spot(c, 'disengage', away, 3, () => retreatPoint(c, away));
    const clear = c.threats.every((t) => sim.time - t.updatedAt >= 6 || (!t.visible && hdistance(me.pos, t.pos) > 30));
    const hurt = me.health < 75 || me.shield < me.maxShield - 30;
    return plan('disengage', 'losing this one: breaking contact', {
      dest: dest ? clone(dest) : null, stop: 2, sprint: !!dest, look: head(foes ? foes[0]!.pos : away),
      heal: clear && hurt && sim.time - c.senses.hurtAt > 2, launch: true,
    });
  },
};

/** Two or more extra hostiles close by: a third party has walked in, or the squad is down to one. */
function outnumbered(c: Ctx): boolean {
  const foes = c.threats.filter((t) => c.sim.time - t.updatedAt < 4 && hdistance(c.me.pos, t.pos) < 40).length;
  const friends = 1 + c.allies.filter((a) => a.life === 'alive' && hdistance(c.me.pos, a.pos) < 30).length;
  return foes >= friends + 2;
}

/**
 * Breakwater: what counts as a broken fighter, and how much shield is enough to go back with. An
 * enemy within `near` metres is fought instead; a bot already patching up lets them get to `onTop`,
 * and one that has just fought them does not turn away again for `settle` seconds, or one of them
 * stepping to and fro at that distance would have it doing the same.
 */
const RECHARGE = { shield: 25, health: 55, until: 60, near: 9, onTop: 6, settle: 1 };

const patchable = (a: Actor): boolean =>
  (a.shield < a.maxShield - 5 && a.items.cell + a.items.pack > 0) || (a.health < 70 && a.items.dressing > 0);

/** Breakwater: too hurt to go anywhere before patching up, so an answer to a call says so. */
export const hurtFirst = (sim: Sim, me: Actor): boolean => !!sim.rules.mirrored && me.health < RECHARGE.health && patchable(me);

/**
 * Carrying out a call from the player, and fit enough to: going where it sends comes before patching
 * up, or "Pushing up" would mean ducking out to recharge first. A danger mark sends nobody anywhere.
 */
function onOrder(c: Ctx): boolean {
  const o = c.squad.order;
  return !!o && o.kind !== 'danger' && o.author !== c.me.id && o.until > c.sim.time && !o.rejected.has(c.me.id)
    && c.me.health >= RECHARGE.health;
}

/** Breakwater: a broken shield is a reason to get out of sight and put it back before going on. */
const recharge: Behavior = {
  goal: 'recharge',
  score(c) {
    const { me } = c;
    if (!mirrored(c) || me.life !== 'alive' || me.interaction || !patchable(me) || onOrder(c)) return 0;
    const low = me.shield <= RECHARGE.shield || me.health < RECHARGE.health;
    const patching = c.goal === 'recharge';
    if (!low && !(patching && (me.heal !== null || me.shield < RECHARGE.until))) return 0;
    // Somebody right on top is fought, not ignored.
    const reach = patching ? RECHARGE.onTop : RECHARGE.near;
    if (c.threats.some((t) => (t.visible || c.sim.time - t.seenAt < 1) && hdistance(t.pos, me.pos) < reach)) {
      c.memory.closeAt = c.sim.time;
      return 0;
    }
    return !patching && c.sim.time - c.memory.closeAt < RECHARGE.settle ? 0 : 620;
  },
  plan(c) {
    const { me, sim } = c;
    const th = c.threats[0];
    const hidden = !th || !T.exposed(sim, c.eyes, T.up(me.pos, me.move.crouched ? 0.8 : 1.4));
    const dest = hidden || !th ? null : spot(c, 'recharge', th.pos, 2.5, () =>
      T.findCover(sim, me.pos, c.eyes, opts(c)) ?? T.findCover(sim, me.pos, c.eyes.slice(0, 1), opts(c)));
    // Down behind it on arrival (half cover hides nobody who stays standing), then start patching.
    return plan('recharge', hidden ? 'recharging behind cover' : 'shield down: getting out of sight', {
      dest, stop: 0.4, crouch: true, sprint: !hidden, toCover: true, heal: hidden || !dest, look: th ? head(th.pos) : null,
    });
  },
};

const survive: Behavior = {
  goal: 'survive',
  score(c) {
    if (c.me.life !== 'alive' || !underThreat(c)) return 0;
    const h = hp(c.me);
    // Trios and Breakwater: with nothing to patch up with and nobody actually on us, hiding achieves
    // nothing. Someone seen a moment ago is still on us: ducking out of their sight must not call it off.
    if ((trios(c) || mirrored(c)) && !bestConsumable(c.me) && c.sim.time - c.me.lastHurtAt > 6
      && !c.threats.some((t) => t.visible || c.sim.time - t.seenAt < 3)) return 0;
    if (h < 45) return 640;
    // Breakwater: whoever just said they would go, goes (they were fit enough to say so).
    if (mirrored(c) && h >= 70 && onOrder(c)) return 0;
    if (trios(c) && h < 130 && outnumbered(c)) return 540;
    if (h < 85 && bestConsumable(c.me)) return 560;
    return c.me.weapons.every((w) => !w || w.ammo === 0) ? 520 : 0;
  },
  plan(c) {
    const { me, sim } = c;
    const th = c.threats[0];
    const hidden = !T.exposed(sim, c.eyes, T.up(me.pos, me.move.crouched ? 0.8 : 1.5));
    // Cover from everyone if there is any, else from the worst of them, else just give ground.
    const p = th ? spot(c, 'survive', th.pos, 2.5, () => {
      const all = T.findCover(sim, me.pos, c.eyes, opts(c));
      if (all || !c.eyes.length) return all;
      const back = hdir(th.pos, me.pos);
      return T.findCover(sim, me.pos, c.eyes.slice(0, 1), opts(c))
        ?? T.standPoint(sim, me.pos.x + back.x * 8, me.pos.y, me.pos.z + back.z * 8);
    }) : null;
    const near = th ? hdistance(me.pos, th.pos) : 99;
    let cast: CastRequest | null = null;
    const screen = th ? lerp(me.pos, th.pos, Math.min(0.5, 4 / near)) : null;
    if (!hidden && !p && screen && near > 8 && ready(sim, me, 'cloud') && throwSolution(sim, me, screen, 'cloud')) {
      cast = { kind: 'cloud', points: [screen], reason: 'blocking their view' };
    } else if (p && ready(sim, me, 'bank') && sim.time - c.senses.hurtAt < 0.6 && Math.hypot(me.vel.x, me.vel.z) > 4) {
      cast = { kind: 'bank', points: [T.up(p, 1.2)], reason: 'bank turn out of the line of fire' };
    }
    return plan('survive', hidden ? 'hurt: patching up behind cover' : 'hurt: falling back to cover', {
      dest: p, stop: 0.5, crouch: true, sprint: !hidden && near > 8, look: th ? head(th.pos) : null,
      heal: (hidden && near > 5) || near > 22, strafe: !p, cast,
    });
  },
};

/** Breakwater: where the call sent it and with nobody in view, so patch up there. */
function patchThere(c: Ctx, p: Plan): Plan {
  const there = !p.dest || hdistance(c.me.pos, p.dest) <= p.stop + 0.5;
  return mirrored(c) && there && patchable(c.me) && !c.threats.some((t) => t.visible) ? { ...p, heal: true } : p;
}

const order: Behavior = {
  goal: 'order',
  score(c) {
    const o = c.squad.order;
    if (!o || c.me.life !== 'alive' || o.until <= c.sim.time || o.rejected.has(c.me.id) || o.author === c.me.id) return 0;
    if (o.kind === 'ammo') {
      // Only worth walking over with something to hand them.
      const asker = c.sim.actor(o.author);
      return asker?.life === 'alive' && gift(c.me, asker) !== null ? 560 : 0;
    }
    return 560;
  },
  plan(c) {
    const { me, sim } = c;
    const o = c.squad.order!;
    const th = c.threats[0] && sim.time - c.threats[0].updatedAt < 6 ? c.threats[0] : null;
    const watch = th ? head(th.pos) : null;
    const why = `your call: ${o.kind}`;
    // Calling the squad away from a casualty means the caller makes that pickup: a mark near it is
    // to be covered from here, not walked out to.
    const casualty = c.squad.handOff?.ping === o.ping && c.squad.rescue?.cover === me.id ? sim.actor(c.squad.handOff.target) : undefined;
    if (casualty) {
      const flank = c.eyes.filter((e) => !atMark(T.up(e, -T.STAND_EYE), o.pos));
      const from = spot(c, 'order', o.pos, 4, () => {
        const range = hdistance(me.pos, o.pos);
        const where = { ...opts(c), hide: flank };
        // Nowhere close by with a view of it: work toward the mark until there is.
        return T.firingSpot(sim, me.pos, me.pos, o.pos, range, where)
          ?? T.firingSpot(sim, lerp(me.pos, o.pos, 0.4), me.pos, o.pos, range * 0.6, where) ?? clone(o.pos);
      });
      // Cover means the marked place: its people first, and eyes on it rather than on a sighting elsewhere.
      return plan('order', `your call: covering while you get ${casualty.name}`, {
        dest: from ?? clone(me.pos), stop: 1.2, look: th && atMark(th.pos, o.pos) ? head(th.pos) : head(o.pos), strafe: !!th,
        focus: o.pos,
      });
    }
    switch (o.kind) {
      case 'push': {
        const p = th ? spot(c, 'order', th.pos, 2.5, () => T.firingSpot(sim, o.pos, me.pos, th.pos, 10, opts(c))) : null;
        return plan('order', why, { dest: p ?? o.pos, stop: 2, sprint: true, look: watch, strafe: true, launch: true });
      }
      case 'hold':
      case 'defend': {
        const p = th
          ? spot(c, 'order', th.pos, 4, () => T.firingSpot(sim, o.pos, me.pos, th.pos, gunRange(me), opts(c)))
          : spot(c, 'order', o.pos, 8, () => T.standPoint(sim, o.pos.x + c.rng.range(-3, 3), o.pos.y, o.pos.z + c.rng.range(-3, 3)));
        return patchThere(c, plan('order', why, { dest: p ?? o.pos, stop: 1.2, sprint: hdistance(me.pos, o.pos) > 10, crouch: !th, look: watch, strafe: !!th, focus: o.pos }));
      }
      case 'ammo':
      case 'regroup': {
        const author = sim.actor(o.author);
        const at = author && author.life !== 'out' ? author.pos : o.pos;
        const what = o.kind === 'ammo' ? 'your call: bringing you supplies' : 'your call: regrouping on you';
        return patchThere(c, plan('order', what, { dest: clone(at), stop: o.kind === 'ammo' ? 1.8 : 3, sprint: true, look: watch }));
      }
      case 'danger': {
        // Keep a respectful distance and watch the spot.
        let dest: Vec3 | null = null;
        if (hdistance(me.pos, o.pos) < 9) {
          const d = hdir(o.pos, me.pos);
          dest = T.standPoint(sim, o.pos.x + d.x * 10, me.pos.y, o.pos.z + d.z * 10);
        }
        return plan('order', 'your call: watching the danger mark', { dest, stop: 1, look: head(o.pos), focus: o.pos });
      }
      default:
        return patchThere(c, plan('order', why, { dest: o.pos, stop: 1.5, sprint: hdistance(me.pos, o.pos) > 8, look: watch, launch: true }));
    }
  },
};

/** Occasionally spend a gadget on a fight the bot can reason about. */
function gadget(c: Ctx, t: Contact, role: Role): CastRequest | null {
  const { me, sim, rng } = c;
  if (!rng.chance(c.profile.gadgets * 0.14)) return null;
  const d = hdistance(me.pos, t.pos);
  const age = sim.time - t.updatedAt;
  const clearOfAllies = (p: Vec3, r: number): boolean => c.allies.every((a) => hdistance(a.pos, p) > r) && hdistance(me.pos, p) > r;
  if (!t.visible && age > 0.6 && age < 4 && d > 9 && d < 24 && ready(sim, me, 'frag') && clearOfAllies(t.pos, 7)) {
    const at = T.up(t.pos, 0.2);
    if (throwSolution(sim, me, at, 'frag')) return { kind: 'frag', points: [at], reason: 'flushing them out of cover' };
  }
  if (ready(sim, me, 'yard') && !t.visible && age < 4 && d < 13.5 && clearOfAllies(t.pos, 4)) {
    const at = T.up(t.pos, 0.05);
    if (canPlace(sim, me, 'yard', at)) return { kind: 'yard', points: [at], reason: 'dropping an echo yard on their last position' };
  }
  if (ready(sim, me, 'thread') && role === 'cover' && d > 9 && d < 30) {
    const anchors = chokeAnchors(sim, me, t.pos);
    if (anchors) return { kind: 'thread', points: anchors, reason: 'stringing a thread across their approach' };
  }
  if (ready(sim, me, 'spindle') && (!t.visible || d > 14)) {
    const low = [me, ...c.allies].find((a) => a.life === 'alive' && hdistance(a.pos, me.pos) < 8 && a.shield < 35);
    if (low) {
      const at = groundToward(sim, me, low === me ? t.pos : low.pos, 2.5);
      if (canPlace(sim, me, 'spindle', at)) return { kind: 'spindle', points: [at], reason: 'setting a dry dock for shields' };
    }
  }
  if (ready(sim, me, 'gust') && role === 'mover' && d > 16 && d < 50 && canPlace(sim, me, 'gust', head(t.pos))) {
    return { kind: 'gust', points: [head(t.pos)], reason: 'laying a gust lane toward them' };
  }
  return null;
}

/** The longest range any loaded gun in hand is good for. */
const longest = (a: Actor): number =>
  Math.max(0, ...a.weapons.map((w) => (w && w.ammo + a.ammo[WEAPONS[w.id].ammo] > 0 ? EFFECTIVE_RANGE[w.id] : 0)));

/** Trios: someone is shooting at us or ours, so the fight is already on. */
export const provoked = (sim: Sim, me: Actor, allies: readonly Actor[]): boolean =>
  sim.time - me.lastHurtAt < 5 || allies.some((a) => a.life === 'downed' || sim.time - a.lastHurtAt < 4);

/** How near an enemy has to be before a fight nobody started is worth picking. */
const PICK_FIGHT = 32;
/** A squad that has just broken off a fight takes on only what is right on top of it. */
const pickFight = (c: Ctx): number => (c.sim.time < c.squad.resetUntil ? PICK_FIGHT / 2 : PICK_FIGHT);

/** Who there is to fight. */
function opponent(c: Ctx): Contact | undefined {
  const fresh = (t: Contact): boolean => t.visible || c.sim.time - t.updatedAt <= 7;
  if (!trios(c)) {
    const t = c.threats[0];
    return t && fresh(t) ? t : undefined;
  }
  // With five other squads about, fights on the doorstep are taken; the rest are left alone. One too
  // far off to bother with does not hide a nearer one, even where it is the greater concern.
  const calm = !provoked(c.sim, c.me, c.allies);
  const near = Math.min(pickFight(c), longest(c.me));
  const on = c.goal === 'engage';
  return c.threats.find((t) => {
    const reach = calm ? near : t.visible || on ? 90 : 60;
    // A fight taken on is kept a few metres past where one would be started, and through a lost glimpse.
    return fresh(t) && hdistance(c.me.pos, t.pos) <= (on && reach > 0 ? reach + 8 : reach);
  });
}

/**
 * Breakwater: something worth pressing on. This bot has just broken the shield of the one it is
 * after, or more of its squad is standing than of theirs, going by the eliminations announced to
 * everyone and the downs it knows of. With nothing of the sort a squad holds its ground.
 */
function advantage(c: Ctx, t: Contact): boolean {
  if (c.sim.time - t.crackedAt < 5) return true;
  const squad = c.sim.actor(t.id)?.squad;
  const ours = 1 + c.allies.filter((a) => a.life === 'alive').length;
  let theirs = c.sim.actors.filter((a) => a.squad === squad && a.life !== 'out').length;
  for (const k of c.senses.contacts.values()) {
    const a = k.downed && c.sim.time - k.updatedAt < 10 ? c.sim.actor(k.id) : undefined;
    // Gone since it was last heard of: already left out of the count above.
    if (a && a.squad === squad && a.life !== 'out') theirs--;
  }
  return ours > theirs;
}

/** The same spot, or the nearest footing well inside what the salt front is about to leave. */
function clearOfFront(c: Ctx, p: Vec3): Vec3 {
  if (!c.zone || !T.outside(c.zone, p, 4)) return p;
  const q = T.into(c.zone, p, 4);
  return T.footingIn(c.sim, c.zone, q, [p.y, c.me.pos.y, c.squad.home.y]) ?? q;
}

/** How far from a committed player a squadmate may fight before it comes to them. */
const SUPPORT_WITHIN = 12;

/**
 * Breakwater: the player, when they are in the thick of it (shooting, being hit, or with one of the
 * other side known to be close by them). Their squadmates then fight beside them, not from afar.
 */
function committed(c: Ctx): Actor | null {
  if (!mirrored(c)) return null;
  const p = c.allies.find((a) => a.human && a.life === 'alive');
  if (!p) return null;
  const busy = c.sim.time - Math.max(p.lastShotAt, p.lastHurtAt) < 3;
  return busy || c.threats.some((t) => c.sim.time - t.updatedAt < 3 && hdistance(t.pos, p.pos) < 22) ? p : null;
}

const engage: Behavior = {
  goal: 'engage',
  score(c) {
    const t = c.me.life === 'alive' ? opponent(c) : undefined;
    if (!t) return 0;
    // Someone right on top is answered at once, and in Trios and Breakwater not forgotten the instant
    // they duck. Behind half cover a moment's loss of sight is the bot's own doing: nothing idle may
    // take over from the fight for it, or the two would swap with every duck.
    const lately = (s: number): boolean => c.goal === 'engage' && c.sim.time - t.seenAt < s;
    const there = t.visible || ((trios(c) || mirrored(c)) && lately(1));
    if (there && hdistance(c.me.pos, t.pos) < atOnceWithin(c.sim, c.chasing, t.id)) return 760;
    return t.visible || (mirrored(c) && lately(1.5)) ? 480 : 400;
  },
  plan(c) {
    const { me, sim, memory } = c;
    const t = opponent(c)!;
    const role = c.squad.roles.get(me.id) ?? 'mover';
    const prefer = Math.max(7, Math.min(24, gunRange(me)));
    const from = hdir(t.pos, me.pos);
    const at = (d: number): Vec3 => vec(t.pos.x + from.x * d, t.pos.y, t.pos.z + from.z * d);
    const range = hdistance(me.pos, t.pos);
    const wary = careful(c) && !edge(c, t.pos);
    const resetting = careful(c) && sim.time < c.squad.resetUntil && !provoked(sim, me, c.allies);
    // Breakwater: without an edge nobody walks in on them. Trade from cover, at a distance.
    const edgeless = mirrored(c) && !advantage(c, t);
    const held = (wary && range > HOLD_RANGE) || (edgeless && range > 12);
    const lead = committed(c);
    const find = (): Vec3 | null => {
      // With the player committed, no further out than they are (the gun's reach allowing). Strayed
      // from them, to a few metres off one side and a little behind; close enough already, from
      // hereabouts (not tracking every step).
      if (lead) {
        const out = Math.max(prefer, Math.min(hdistance(lead.pos, t.pos) + 3, c.profile.tradeRange));
        if (hdistance(me.pos, lead.pos) <= SUPPORT_WITHIN) return T.firingSpot(sim, me.pos, me.pos, t.pos, out, opts(c));
        const back = hdir(t.pos, lead.pos);
        const off = me.id % 2 ? 4 : -4;
        const beside = vec(lead.pos.x - back.z * off + back.x * 2, lead.pos.y, lead.pos.z + back.x * off + back.z * 2);
        return T.firingSpot(sim, beside, me.pos, t.pos, out, opts(c)) ?? T.standPoint(sim, beside.x, beside.y, beside.z) ?? clone(lead.pos);
      }
      // Trade from here, from the best nearby cover with a line to them. Breakwater: from much
      // further out, work up to where shots count first.
      if (held) {
        const out = edgeless ? c.profile.tradeRange : 26;
        const near = edgeless && range > out + 6 ? at(out) : me.pos;
        return T.firingSpot(sim, near, me.pos, t.pos, Math.max(prefer, Math.min(range, out)), opts(c));
      }
      if (role === 'mover') return T.firingSpot(sim, at(prefer), me.pos, t.pos, prefer, opts(c));
      if (role === 'cover') {
        const far = Math.max(18, Math.min(30, prefer + 8));
        return T.firingSpot(sim, hdistance(me.pos, t.pos) < far + 6 ? me.pos : at(far), me.pos, t.pos, far, opts(c));
      }
      const centre = c.allies.length ? c.allies[0]!.pos : c.squad.home;
      const p = T.flankPoint(sim, t.pos, centre, memory.side, Math.max(10, Math.min(18, prefer + 4)));
      return p ? T.firingSpot(sim, p, me.pos, t.pos, prefer, opts(c)) ?? p : T.firingSpot(sim, at(prefer), me.pos, t.pos, prefer, opts(c));
    };
    // Stay in place while the current spot still works; otherwise look again every few seconds (the
    // player moves, so sooner when keeping with them).
    let p = lead ? spot(c, `engage-${role}-close`, t.pos, 1.5, find) : spot(c, `engage-${role}`, t.pos, t.visible ? 4.5 : 3, find);
    let why = lead ? `${role}: covering you` : held ? `${role}: trading from range`
      : `${role}: ${role === 'flanker' ? 'working around their side' : role === 'cover' ? 'holding an angle' : 'pressing forward'}`;
    // Nobody holds an empty angle for long (hearing them does not count): movers go first.
    const patience = lastStand(c) ? 1.5 : edgeless ? (role === 'mover' ? 8 : 14) : role === 'mover' ? 3 : 7;
    const push = !lead && !t.visible && sim.time - t.seenAt > patience && !(wary && range > PUSH_WITHIN) && !resetting;
    if (push) {
      p = clone(t.pos);
      why = `${role}: closing on their last known position`;
    }
    // Breakwater: nobody walks out into the front to get at them.
    if (p && mirrored(c)) p = clearOfFront(c, p);
    const far = p ? hdistance(me.pos, p) : 0;
    return plan('engage', why, {
      dest: p, stop: push ? 2 : 0.6, look: head(t.pos), strafe: true, peek: mirrored(c) && !push,
      sprint: lead ? far > 9 : !t.visible && far > 10, launch: role !== 'cover' && !t.visible && far > 14, cast: gadget(c, t, role),
    });
  },
};

const recover: Behavior = {
  goal: 'recover',
  score(c) {
    const { me } = c;
    if (me.life !== 'alive' || underThreat(c)) return 0;
    if (me.heal) return 320;
    const low = trios(c) ? Math.max(50, me.maxShield - 30) : 50;
    return (me.shield < low || me.health < 75) && bestConsumable(me) ? 300 : 0;
  },
  plan(c) {
    const { me, sim } = c;
    const th = c.threats[0];
    let dest: Vec3 | null = null;
    if (th && T.exposed(sim, c.eyes, T.up(me.pos, 1.2))) {
      dest = spot(c, 'recover', th.pos, 5, () => T.findCover(sim, me.pos, c.eyes, opts(c)));
    }
    return plan('recover', 'quiet moment: patching up', { dest, crouch: true, heal: true, look: th ? head(th.pos) : null });
  },
};

/**
 * Who is worth going to look for: in Trios the first of those near enough to be worth starting on.
 * A search already under way carries on a few metres further, or a path that doubles back round an
 * obstacle would call it off with one step and on again with the next.
 */
function sought(c: Ctx): Contact | undefined {
  if (!trios(c)) return c.threats[0];
  const reach = (provoked(c.sim, c.me, c.allies) ? 60 : PICK_FIGHT) + (c.goal === 'search' ? 8 : 0);
  return c.threats.find((t) => hdistance(c.me.pos, t.pos) <= reach);
}

const search: Behavior = {
  goal: 'search',
  score(c) {
    if (c.me.life !== 'alive') return 0;
    if (sought(c)) return 200;
    // The same margin for a noise: shots come from all over a fight, either side of any one line.
    const reach = trios(c) && c.goal === 'search' ? 60 : 45;
    return c.senses.noise && c.sim.time - c.senses.noiseAt < 5 && hdistance(c.me.pos, c.senses.noise) < reach ? 180 : 0;
  },
  plan(c) {
    const t = sought(c) ?? c.threats[0];
    const at = t ? t.pos : c.senses.noise!;
    const why = t ? `checking where ${c.sim.actor(t.id)?.name ?? 'they'} was last ${t.source === 'sight' ? 'seen' : 'reported'}` : 'investigating a noise';
    return plan('search', why, { dest: clone(at), stop: 3, look: head(at), launch: true });
  },
};

/** The player if standing and not gone on ahead of, else the steadiest bot: where stragglers return to. */
export function anchor(c: Ctx): Actor {
  const human = c.allies.find((a) => a.human && a.life === 'alive');
  if (human && !c.squad.ahead) return human;
  let lead = c.me;
  for (const a of c.allies) if (a.life === 'alive' && !a.human && a.id < lead.id) lead = a;
  return lead;
}

/**
 * Where to go for a squadmate at `p`. Trios: a bot that has set off for the coming circle does not
 * walk back out to one still outside it, only to be turned round again: it waits inside the edge
 * (null: here will do). The player it goes back to for as long as there is time.
 */
function keptIn(c: Ctx, p: Vec3): Vec3 | null {
  const z = c.sim.zone;
  if (!trios(c) || !z?.active || z.shrinkStart === Infinity || holdingWithPlayer(c)) return p;
  if (c.memory.rotating !== z.phase && c.memory.arrived !== z.phase) return p;
  const ground = coming(z);
  const margin = Math.min(6, ground.r * 0.3);
  if (!T.outside(ground, p, margin)) return p;
  const q = T.into(ground, p, margin);
  const spot = T.standPoint(c.sim, q.x, c.me.pos.y, q.z);
  return spot && hdistance(spot, c.me.pos) > 5 && c.reachable(spot) ? spot : null;
}

const regroup: Behavior = {
  goal: 'regroup',
  score(c) {
    if (c.me.life !== 'alive') return 0;
    const lead = anchor(c);
    if (lead === c.me) return 0;
    const d = hdistance(c.me.pos, lead.pos);
    // In Trios the squad does not fight its own war while the player walks off.
    if (trios(c) && lead.human) {
      if (d > 60 && c.threats.every((t) => hdistance(c.me.pos, t.pos) > 25)) return 500;
      // With nothing pressing, close up rather than linger over old sightings or patching up.
      if (d > 30 && !underThreat(c) && c.threats.every((t) => hdistance(c.me.pos, t.pos) > 15 || c.sim.time - t.updatedAt > 4)) return 450;
    }
    // Once turned back it comes well in, or a step either side of one line would send it off again.
    return d > (trios(c) && c.goal === 'regroup' ? 20 : 28) ? 220 : 0;
  },
  plan(c) {
    const lead = anchor(c);
    const holster = c.sim.time > 12 && !c.senses.contacts.size;
    const dest = keptIn(c, lead.pos);
    return plan('regroup', `rejoining ${lead.human ? 'you' : lead.name}`, { dest: dest && clone(dest), stop: 5, sprint: true, holster, launch: true });
  },
};

const advance: Behavior = {
  goal: 'advance',
  score: (c) => (c.me.life === 'alive' ? 100 : 0),
  plan(c) {
    const { me, sim } = c;
    const lead = anchor(c);
    const quiet = sim.time > 12 && !c.senses.contacts.size && sim.time - c.senses.noiseAt > 8;
    if (lead === me) {
      const dest = c.squad.objectiveFor(sim, me.pos);
      return plan('advance', 'leading the squad forward', { dest: clone(dest), stop: 3, holster: quiet && hdistance(me.pos, dest) > 40, launch: true });
    }
    // Stagger behind the leader, left and right, so nobody stacks in a doorway.
    const rank = c.allies.filter((a) => a.id < me.id && a !== lead && !a.human).length;
    const f = flatForward(lead.yaw);
    const r = flatRight(lead.yaw);
    const side = rank % 2 ? 2.2 : -2.2;
    const back = 3 + rank * 1.2;
    const p = vec(lead.pos.x - f.x * back + r.x * side, lead.pos.y, lead.pos.z - f.z * back + r.z * side);
    const dest = hdistance(me.pos, p) < 2.5 ? null : keptIn(c, T.standPoint(sim, p.x, p.y, p.z) ?? clone(lead.pos));
    const far = hdistance(me.pos, lead.pos);
    const look = dest ? null : vec(me.pos.x + f.x * 10, me.pos.y + 1.5, me.pos.z + f.z * 10);
    return plan('advance', `following ${lead.human ? 'you' : lead.name}`, { dest, stop: 1.5, sprint: far > 9, look, holster: quiet && far > 35, launch: far > 9 });
  },
};

export const BEHAVIORS: readonly Behavior[] = [
  downed, evade, zone, revive, follow, pursue, coverRescue, recharge, disengage, survive, order, engage, watchLane, recover, search, regroup, advance,
];

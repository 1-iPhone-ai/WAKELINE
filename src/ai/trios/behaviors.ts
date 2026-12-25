/**
 * The things only Trios asks for: gear up from what has been seen, fetch a squadmate's flight log,
 * carry it to a launch station and bring them back, and watch over whoever is doing that.
 */
import type { Vec3 } from '../../core/math';
import { hdir, hdistance, vec } from '../../core/math';
import { itemName } from '../../sim/items/inventory';
import type { Actor, FlightLog } from '../../sim/types';
import type { Station } from '../../world/map';
import { anchor, outOfTime, plan } from '../behaviors';
import type { Behavior, Ctx } from '../behaviors';
import * as T from '../tactics';
import { armed, want } from './gear';
import { chooseStation } from './station';
import { useLook, useReach } from './use';
import type { Use } from './use';

/** Hurt a moment ago, or an enemy in view this close. */
const threatened = (c: Ctx, range = 30): boolean =>
  c.sim.time - c.senses.hurtAt < 1.5 || c.threats.some((t) => t.visible && hdistance(c.me.pos, t.pos) < range);

const head = (p: Vec3): Vec3 => T.up(p, 1.4);

// ---------------------------------------------------------------- gearing up

interface Pick {
  key: string;
  what: string;
  dest: Vec3;
  use: Use | null;
  value: number;
}

const picks = new WeakMap<Ctx, Pick | null>();
/** Close enough to be scooped up in passing. */
const AT_HAND = 3;

/** The most worthwhile thing to go for: value against distance, one member per thing. */
function pick(c: Ctx): Pick | null {
  let p = picks.get(c);
  if (p === undefined) picks.set(c, (p = choose(c)));
  return p;
}

function choose(c: Ctx): Pick | null {
  const { sim, me, stash, squad } = c;
  const unarmed = !armed(me);
  const lead = anchor(c);
  const human = c.allies.find((a) => a.human && a.life === 'alive');
  // Followers stay within supporting distance; without a gun they may stray further.
  let leash = lead === me ? Infinity : unarmed ? 48 : 32;
  let range = unarmed ? 90 : 45;
  let best: Pick | null = null;
  let score = 0;
  // A circle has been marked: nothing far outside it is worth a trip that the salt will cut short.
  const next = sim.zone && sim.zone.shrinkStart !== Infinity ? sim.zone.next : null;
  // Set off for it already: only what lies inside will do, or the two errands undo one another.
  // (The last circle has no inside, so there the margin stays.)
  const beyond = next && next.r > 1 && c.memory.rotating === sim.zone!.phase ? 2 : -20;
  const open = (key: string, pos: Vec3): boolean =>
    hdistance(pos, lead.pos) <= leash && !T.outside(c.zone, pos, 0) && !T.outside(next, pos, beyond) && !stash.avoided(key, sim.time)
    && !squad.claimed(key, me.id, sim.time);
  const consider = (key: string, value: number, pos: Vec3, what: string, use: Use | null): void => {
    const d = hdistance(me.pos, pos) + Math.abs(pos.y - me.pos.y) * 3;
    // Stick with the errand in hand unless something is clearly better, or two would be walked in turns.
    const current = stash.chasing?.key === key;
    const s = (value / (1 + d / 12)) * (current ? 1.5 : 1);
    if ((d > range && !current) || s <= score || !open(key, pos)) return;
    if (!c.reachable(pos)) return stash.avoid(key, sim.time + 60);
    score = s;
    best = { key, what, dest: pos, use, value };
  };
  const empty = c.allies.filter((a) => a.life === 'alive' && !armed(a));
  for (const [id, seen] of stash.items) {
    const w = want(me, seen.item);
    // What lies at the player's feet is theirs if they can use it.
    if (!w || (human && hdistance(human.pos, seen.pos) < 3.5 && want(human, seen.item))) continue;
    // With only the dart, a gun comes first: anything else is taken only if it is right here (and, once
    // set out for, a little further, so that a step round an obstacle does not call the errand off).
    if (unarmed && seen.item.type !== 'weapon' && hdistance(me.pos, seen.pos) > (stash.chasing?.key === `i${id}` ? AT_HAND + 2.5 : AT_HAND)) continue;
    // A gun beside a squadmate who has none is left for them.
    if (!unarmed && seen.item.type === 'weapon' && empty.some((a) => hdistance(a.pos, seen.pos) < 8)) continue;
    consider(`i${id}`, w.value, seen.pos, `picking up ${itemName(seen.item)}`, { kind: 'item', id, pos: seen.pos, slot: w.slot, drop: w.drop });
  }
  for (const [id, crate] of stash.crates) {
    if (!crate.opened) consider(`c${id}`, unarmed ? 9 : 4.5, crate.pos, 'opening a crate', { kind: 'crate', id, pos: crate.pos });
  }
  const search = (): void => {
    const loot = sim.map.lootSpots.length;
    for (let i = 0; i < loot + sim.map.crateSpots.length; i++) {
      if (stash.searched.has(i)) continue;
      const pos = i < loot ? sim.map.lootSpots[i]!.pos : sim.map.crateSpots[i - loot]!.pos;
      consider(`s${i}`, unarmed ? 2.5 : 1, pos, 'searching a supply spot', null);
    }
  };
  if (!best && (unarmed || me.weapons.includes(null))) search();
  // Still nothing to fight with and nothing near the squad: go a bit further for it.
  if (!best && unarmed && leash < Infinity) {
    leash = 80;
    range = 100;
    search();
  }
  return best;
}

/** Give up on something chased far too long. */
function persist(c: Ctx, key: string): void {
  const s = c.stash;
  if (s.chasing?.key !== key) s.chasing = { key, since: c.sim.time };
  else if (c.sim.time - s.chasing.since > 25 || c.stalled) {
    s.avoid(key, c.sim.time + 45);
    // A supply spot that cannot be got to is not worth another visit.
    if (key.startsWith('s')) s.searched.add(Number(key.slice(1)));
    s.chasing = null;
  }
}

const loot: Behavior = {
  goal: 'loot',
  score(c) {
    if (c.me.life !== 'alive') return 0;
    const unarmed = !armed(c.me);
    if (!unarmed && threatened(c)) return 0;
    const p = pick(c);
    if (!p) return 0;
    // A real gun a few steps away beats duelling with the pistol, or running from the duel (even one
    // already under way, which keeps its place against anything a little more pressing).
    // Already on the way, a thing counts as close a little longer, so that a detour or a step back
    // does not hand it to and fro.
    const near = (d: number): boolean => hdistance(c.me.pos, p.dest) < (c.goal === 'loot' ? d + 6 : d);
    if (unarmed) return near(15) && p.value >= 4 ? 600 : threatened(c) ? 420 : 500;
    if (p.value >= 3) return 260;
    return near(14) ? 230 : 130;
  },
  plan(c) {
    const p = pick(c)!;
    c.squad.claim(p.key, c.me.id, c.sim.time + 2);
    persist(c, p.key);
    const d = hdistance(c.me.pos, p.dest);
    // Close, but something is in the way of the hand: walk right up to it, and give up if that fails.
    const blocked = !!p.use && d < 1.3 && !useReach(c.sim, c.me, p.use);
    if (!blocked) c.stash.blockedSince = null;
    else if (c.stash.blockedSince === null) c.stash.blockedSince = c.sim.time;
    else if (c.sim.time - c.stash.blockedSince > 4) c.stash.avoid(p.key, c.sim.time + 45);
    return plan('loot', p.what, {
      dest: p.dest, stop: blocked ? 0.2 : p.use?.kind === 'item' ? 0.9 : 1.2, sprint: d > 7, use: p.use,
      look: p.use && d < 8 ? useLook(p.use) : null,
    });
  },
};

// ---------------------------------------------------------------- returns

/** The unheld log this bot was asked to fetch. */
function assigned(c: Ctx): FlightLog | null {
  const r = c.squad.recovery;
  if (r?.bot !== c.me.id) return null;
  return c.sim.logs.find((l) => l.id === r.log && l.holder === null) ?? null;
}

/** The first log in this bot's hands that can still be redeemed, and for whom. */
function carried(c: Ctx): Actor | null {
  for (const log of c.sim.logs) {
    if (log.holder !== c.me.id) continue;
    const t = c.sim.actor(log.actor);
    if (t && t.life === 'out' && !t.returned) return t;
  }
  return null;
}

const retrieve: Behavior = {
  goal: 'retrieve',
  score(c) {
    const log = c.me.life === 'alive' ? assigned(c) : null;
    if (!log || outOfTime(c, log.pos)) return 0;
    // Someone seen by the log a moment ago is still there: losing sight of them for a step must not send it back in.
    const hot = threatened(c, 20) || c.threats.some((t) => (t.visible || c.sim.time - t.seenAt < 3) && hdistance(t.pos, log.pos) < 25);
    // About to fade: worth a dash unless someone is right on top of us.
    if (hot && (log.expiresAt - c.sim.time > 15 || threatened(c, 8))) return 0;
    return c.sim.actor(log.actor)?.human ? 630 : 600;
  },
  plan(c) {
    const log = assigned(c)!;
    const d = hdistance(c.me.pos, log.pos);
    const use: Use = { kind: 'log', id: log.id, pos: log.pos };
    return plan('retrieve', `fetching ${c.sim.actor(log.actor)!.name}'s flight log`, {
      dest: log.pos, stop: 0.9, sprint: d > 4, use, look: d < 8 ? useLook(use) : null,
    });
  },
};

/** Keep heading for one station unless it stops working out. */
function destination(c: Ctx): Station | null {
  const s = c.stash;
  const held = s.station && c.sim.time - s.station.at < 6 && !s.avoided(`t${s.station.id}`, c.sim.time) ? s.station : null;
  if (held) return c.sim.map.stations[held.id] ?? null;
  const next = chooseStation(c);
  s.station = next ? { id: next.id, at: c.sim.time } : null;
  return next;
}

const deliver: Behavior = {
  goal: 'deliver',
  score(c) {
    if (c.me.life !== 'alive' || !carried(c)) return 0;
    // Attacked: let go and deal with it. The log stays in hand.
    if (c.sim.time - c.senses.hurtAt < 1.2) return 0;
    const channeling = c.me.interaction?.kind === 'station';
    if (threatened(c)) return channeling ? 0 : 350;
    if (channeling) return 850;
    const s = destination(c);
    if (s && outOfTime(c, s.pos)) return 0;
    return c.squad.order && c.squad.order.until > c.sim.time ? 540 : 590;
  },
  plan(c) {
    const { me, sim, stash } = c;
    const who = carried(c)!;
    const channeling = me.interaction?.kind === 'station';
    const s = channeling ? sim.map.stations[me.interaction!.targetId]! : destination(c);
    if (!s) return plan('deliver', `keeping ${who.name}'s log safe`, {});
    c.squad.errand = { pos: s.pos, until: sim.time + 4 };
    const use: Use = { kind: 'station', id: s.id, pos: s.pos };
    // A station that is in reach but will not take the call (busy or walled off) is dropped.
    if (!channeling && useReach(sim, me, use)) {
      if (stash.waitingSince === null) stash.waitingSince = sim.time;
      else if (sim.time - stash.waitingSince > 4) {
        stash.avoid(`t${s.id}`, sim.time + 20);
        stash.waitingSince = null;
      }
    } else stash.waitingSince = null;
    const d = hdistance(me.pos, s.pos);
    const side = hdir(s.pos, me.pos);
    const stand = T.standPoint(sim, s.pos.x + side.x * 1.4, s.pos.y, s.pos.z + side.z * 1.4) ?? s.pos;
    return plan('deliver', channeling ? `bringing ${who.name} back` : `taking ${who.name}'s log to a launch station`, {
      dest: stand, stop: 0.5, sprint: d > 6, use, look: d < 10 ? useLook(use) : null, fire: !channeling,
      launch: d > 30,
    });
  },
};

/** A squadmate on a station is exposed and everyone nearby can hear it: stand watch. */
function calling(c: Ctx): Actor | null {
  return c.allies.find((a) => a.interaction?.kind === 'station' && hdistance(a.pos, c.me.pos) < 60) ?? null;
}

const escort: Behavior = {
  goal: 'escort',
  score: (c) => (c.me.life === 'alive' && calling(c) ? 440 : 0),
  plan(c) {
    const { me, sim } = c;
    const t = calling(c)!;
    const from = c.threats[0]?.pos ?? c.senses.noise ?? vec(t.pos.x + (t.pos.x - me.pos.x), t.pos.y, t.pos.z + (t.pos.z - me.pos.z));
    const d = hdir(t.pos, from);
    const side = me.id % 2 ? 1 : -1;
    const dest = T.standPoint(sim, t.pos.x + d.x * 4 - d.z * side * 3, t.pos.y, t.pos.z + d.z * 4 + d.x * side * 3) ?? t.pos;
    return plan('escort', `covering ${t.human ? 'your' : `${t.name}'s`} call`, {
      dest, stop: 1.2, sprint: hdistance(me.pos, dest) > 8, look: head(from),
    });
  },
};

export const TRIOS_BEHAVIORS: readonly Behavior[] = [loot, retrieve, deliver, escort];

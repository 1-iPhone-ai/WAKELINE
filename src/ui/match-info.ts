/** Facts about a match that the HUD, map and screens share, worked out from the sim. No DOM. */
import { squadStyle } from '../config/teams';
import type { SquadStyle } from '../config/teams';
import { TRIOS } from '../config/tuning';
import { closestSegmentT, hdistance, lerp, vec } from '../core/math';
import type { Vec3 } from '../core/math';
import { glideReach } from '../sim/dive';
import type { Sim } from '../sim/sim';
import { squadPlace } from '../sim/squad/resolve';
import type { Actor, FlightLog, Zone } from '../sim/types';
import type { Station } from '../world/map';
import { clock } from './dom';

/** A launch station in use is signalled to anyone this close. */
export const SIGNAL_RANGE = TRIOS.station.signalRange;

export interface ZoneStatus {
  label: string;
  /** Countdown to the next change, or null when nothing is scheduled. */
  seconds: number | null;
  closing: boolean;
  /** Damage per second outside the line. */
  dps: number;
}

export function zoneStatus(z: Zone | null, time: number): ZoneStatus | null {
  // Nothing to say before the first circle has been announced.
  if (!z?.active || (!Number.isFinite(z.shrinkStart) && !z.final)) return null;
  const dps = z.dps;
  if (Number.isFinite(z.shrinkStart) && time < z.shrinkStart) return { label: 'Salt front closes in', seconds: z.shrinkStart - time, closing: false, dps };
  if (Number.isFinite(z.shrinkEnd) && time >= z.shrinkStart && time < z.shrinkEnd) return { label: 'Salt front closing', seconds: z.shrinkEnd - time, closing: true, dps };
  return { label: z.final ? 'Final circle' : 'Salt front holding', seconds: null, closing: false, dps };
}

/** "Salt front closing 0:23 · 6/s outside" */
export function zoneLine(s: ZoneStatus): string {
  const time = s.seconds === null ? '' : ` ${clock(s.seconds)}`;
  return `${s.label}${time}${s.dps > 0 ? ` · ${Math.round(s.dps)}/s outside` : ''}`;
}

export function squadsAlive(sim: Sim): number {
  return new Set(sim.actors.filter((a) => a.life !== 'out').map((a) => a.squad)).size;
}

/** Where a squad stands, out of how many. */
export function placement(sim: Sim, squad: number): { place: number; of: number } {
  return { place: squadPlace(sim, squad), of: new Set(sim.actors.map((a) => a.squad)).size };
}

/**
 * A squad's colour, pattern and name. There are eight enemy names, so in a match of ten squads or
 * more they come round again; the next squad to wear one is told apart by a number ("Amber 2").
 */
export function namedSquad(squad: number, viewerSquad: number): SquadStyle {
  const style = squadStyle(squad, viewerSquad);
  if (squad === viewerSquad) return style;
  let turn = 1;
  for (let other = 0; other < squad; other++) {
    if (other !== viewerSquad && squadStyle(other, viewerSquad).name === style.name) turn++;
  }
  return turn > 1 ? { ...style, name: `${style.name} ${turn}` } : style;
}

/** How long (s) a watched player who has just fallen stays on screen before the view moves on. */
export const SPECTATE_LINGER = 1;

/**
 * Who to watch `delta` places on from `current`, in id order: squadmates while any of them is still
 * in (downed counts), everyone else only once the whole squad is gone.
 */
export function spectateTarget(sim: Sim, meId: number | null, current: number | null, delta: number): number | null {
  const me = meId === null ? undefined : sim.actor(meId);
  const living = sim.actors.filter((a) => a.life !== 'out' && a.id !== meId);
  const mates = living.filter((a) => a.squad === me?.squad);
  const list = (mates.length ? mates : living).sort((a, b) => a.id - b.id);
  if (!list.length) return current;
  const i = list.findIndex((a) => a.id === current);
  // Nobody yet, or the one watched has just fallen: start at the top of the list.
  if (i < 0) return list[0]!.id;
  return list[(i + delta + list.length) % list.length]!.id;
}

/** Who an eliminated player watches now: `current` until a moment after they fall, then the next. */
export function followTarget(sim: Sim, meId: number | null, current: number | null): number | null {
  const watched = current === null ? undefined : sim.actor(current);
  if (watched && (watched.life !== 'out' || sim.time - (watched.outAt ?? -Infinity) < SPECTATE_LINGER)) return current;
  return spectateTarget(sim, meId, current, 1);
}

/** Someone the bot director plays: not you, and not a range target. */
export const isBot = (a: Actor): boolean => !a.human && a.appearance !== 'target';

/**
 * The developer view's next stop `delta` places on from `current`. The cycle is your own view (null)
 * and then every bot still in the match, friend or foe, in id order.
 */
export function botViewTarget(sim: Sim, current: number | null, delta: number): number | null {
  const stops = [null, ...sim.actors.filter(isBot).sort((a, b) => a.id - b.id)];
  const from = Math.max(0, stops.findIndex((a) => a?.id === current));
  const step = delta < 0 ? -1 : 1;
  for (let n = 1; n <= stops.length; n++) {
    const a = stops[(from + step * n + stops.length * n) % stops.length];
    if (!a) return null;
    if (a.life !== 'out') return a.id;
  }
  return null;
}

/**
 * The developer view stays on its bot, moving on a moment after that bot is out. It goes to another
 * bot, round to the first after the last: your own eyes only come back when none is left to watch.
 */
export function followBot(sim: Sim, current: number | null): number | null {
  if (current === null) return null;
  const a = sim.actor(current);
  if (a && (a.life !== 'out' || sim.time - (a.outAt ?? -Infinity) < SPECTATE_LINGER)) return current;
  return botViewTarget(sim, current, 1) ?? botViewTarget(sim, null, 1);
}

/**
 * The squad the squad panel lists while you see through `watched`'s eyes. It is yours until you
 * spectate another one, which is then drawn in its own colour so it cannot pass for your own.
 */
export function panelSquad(sim: Sim, watched: Actor): { mine: boolean; style: SquadStyle } {
  const home = sim.actors.find((a) => a.human)?.squad ?? watched.squad;
  return { mine: watched.squad === home, style: namedSquad(watched.squad, home) };
}

// ---------------------------------------------------------------- flight logs and stations

export interface LogStatus {
  log: FlightLog;
  owner: Actor | undefined;
  holder: Actor | undefined;
  /** With whoever carries it, or where it lies. */
  pos: Vec3;
  /** Seconds until an uncarried log is lost. */
  left: number;
}

export function squadLogs(sim: Sim, squad: number): LogStatus[] {
  return sim.logs
    .filter((l) => l.squad === squad)
    .map((log) => {
      const holder = log.holder === null ? undefined : sim.actor(log.holder);
      return { log, owner: sim.actor(log.actor), holder, pos: holder?.pos ?? log.pos, left: Math.max(0, log.expiresAt - sim.time) };
    });
}

export const carriesLog = (sim: Sim, a: Actor): boolean => sim.logs.some((l) => l.holder === a.id);

export interface CallBack {
  by: Actor;
  /** The teammate being brought back: the first log the caller holds. */
  target: Actor;
  station: Station | undefined;
  progress: number;
  remaining: number;
}

/** Station channels in progress. */
export function callBacks(sim: Sim): CallBack[] {
  const out: CallBack[] = [];
  for (const by of sim.actors) {
    const it = by.interaction;
    if (it?.kind !== 'station') continue;
    const log = sim.logs.find((l) => l.holder === by.id);
    const target = log ? sim.actor(log.actor) : undefined;
    if (!target) continue;
    out.push({
      by, target, station: sim.map.stations.find((s) => s.id === it.targetId),
      progress: Math.min(1, it.progress / Math.max(0.01, it.duration)), remaining: Math.max(0, it.duration - it.progress),
    });
  }
  return out;
}

/** Calls this viewer can see signalled: their own squad's anywhere, others' when close. */
export function signalledCalls(sim: Sim, viewer: Actor): CallBack[] {
  return callBacks(sim).filter((c) => c.station && (c.by.squad === viewer.squad || hdistance(viewer.pos, c.station.pos) <= SIGNAL_RANGE));
}

export function nearestStation(sim: Sim, pos: Vec3): Station | undefined {
  let best: Station | undefined;
  for (const s of sim.map.stations) if (!best || hdistance(pos, s.pos) < hdistance(pos, best.pos)) best = s;
  return best;
}

export interface Objective {
  key: string;
  kind: 'log' | 'station' | 'signal' | 'landing';
  pos: Vec3;
  /** A few words for under the world marker. */
  note: string;
}

/**
 * Places worth pointing at for this viewer: their landing mark, their squad's dropped flight logs,
 * stations in use, and the nearest station while they carry a log.
 */
export function objectives(sim: Sim, me: Actor): Objective[] {
  const out: Objective[] = [];
  if (me.dive?.target) out.push({ key: 'land', kind: 'landing', pos: me.dive.target, note: 'Landing' });
  for (const l of squadLogs(sim, me.squad)) {
    if (!l.holder) out.push({ key: `log${l.log.id}`, kind: 'log', pos: l.pos, note: `${l.owner?.name ?? 'Flight log'} · ${clock(l.left)}` });
  }
  const calls = signalledCalls(sim, me);
  for (const c of calls) {
    const note = c.by.squad === me.squad ? `Calling back ${c.target.name}` : 'Enemy call-back';
    out.push({ key: `call${c.station!.id}`, kind: 'signal', pos: c.station!.pos, note });
  }
  if (carriesLog(sim, me) && me.interaction?.kind !== 'station') {
    const st = nearestStation(sim, me.pos);
    if (st && !calls.some((c) => c.station!.id === st.id)) out.push({ key: `station${st.id}`, kind: 'station', pos: st.pos, note: 'Launch station' });
  }
  return out;
}

export interface ReturnStatus {
  text: string;
  /** 0..1 while a squadmate is calling you back. */
  progress: number | null;
  tone: 'calling' | 'waiting' | 'lost';
}

/** What an eliminated player can still hope for; null where nobody can bring them back. */
export function returnStatus(sim: Sim, me: Actor): ReturnStatus | null {
  if (!sim.rules.allowReturns || sim.outSquads.has(me.squad)) return null;
  const log = sim.logs.find((l) => l.actor === me.id);
  if (!log) {
    const text = me.returned ? 'You have already come back once. There is no second return.' : 'Your flight log is lost. Your squad goes on without you.';
    return { text, progress: null, tone: 'lost' };
  }
  const calls = callBacks(sim);
  const mine = calls.find((c) => c.target.id === me.id);
  if (mine) return { text: `${mine.by.name} is calling you back · ${mine.remaining.toFixed(1)} s`, progress: mine.progress, tone: 'calling' };
  const holder = log.holder === null ? undefined : sim.actor(log.holder);
  if (holder) {
    const other = calls.find((c) => c.by.id === holder.id);
    const text = other ? `${holder.name} is calling back ${other.target.name}. You are next.` : `${holder.name} has your flight log and needs a launch station`;
    return { text, progress: null, tone: 'waiting' };
  }
  return { text: `Your flight log is on the ground · ${clock(log.expiresAt - sim.time)} for your squad to pick it up`, progress: null, tone: 'waiting' };
}

// ---------------------------------------------------------------- the drop

export interface DropStatus {
  phase: 'rail' | 'fall';
  follow: boolean;
  /** Dropping in again after being called back: there is no squad formation to keep. */
  returning: boolean;
  altitude: number;
  /** Horizontal distance to the landing mark, or null without one. */
  toMark: number | null;
  /** The mark is further off than a level glide can still carry. */
  outOfReach: boolean;
  /** Seconds before the launch rail runs out (on the rail only). */
  railLeft: number | null;
}

/** Where a drop can still be steered to: within `radius` of the stretch from `from` to `to`. */
export interface GlideArea {
  from: Vec3;
  to: Vec3;
  radius: number;
}

/**
 * The ground at height `floor` that a diver can still reach: on the rail, from any point left of it
 * to jump from; in the air, from where they are. Null for anyone not dropping.
 */
export function glideArea(sim: Sim, a: Actor, floor = 0): GlideArea | null {
  const dive = a.dive;
  if (!dive) return null;
  const end = dive.phase === 'rail' && sim.rail ? sim.rail.b : a.pos;
  return { from: vec(a.pos.x, floor, a.pos.z), to: vec(end.x, floor, end.z), radius: glideReach(a.pos.y - floor, -a.vel.y) };
}

/** Slack allowed before a place is called out of reach: the estimate is for open, level ground. */
const REACH_SLACK = 4;

export function beyondGlide(sim: Sim, a: Actor, p: Vec3): boolean {
  const area = glideArea(sim, a, p.y);
  if (!area) return false;
  const nearest = lerp(area.from, area.to, closestSegmentT(area.from, area.to, p));
  return hdistance(nearest, p) > area.radius + REACH_SLACK;
}

export function dropStatus(sim: Sim, a: Actor): DropStatus | null {
  const dive = a.dive;
  if (!dive) return null;
  const ground = sim.world.groundAt(a.pos.x, a.pos.y + 0.5, a.pos.z, 1000);
  const rail = sim.rail;
  let railLeft: number | null = null;
  if (dive.phase === 'rail' && rail && rail.speed > 0) {
    const length = Math.hypot(rail.b.x - rail.a.x, rail.b.y - rail.a.y, rail.b.z - rail.a.z);
    railLeft = Math.max(0, length / rail.speed - (sim.time - rail.startTime));
  }
  return {
    phase: dive.phase,
    follow: dive.follow,
    returning: a.returned,
    altitude: Math.max(0, a.pos.y - (ground?.y ?? 0)),
    toMark: dive.target ? hdistance(a.pos, dive.target) : null,
    outOfReach: !!dive.target && beyondGlide(sim, a, dive.target),
    railLeft,
  };
}

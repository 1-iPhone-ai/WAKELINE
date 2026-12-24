/** Trios HUD text: what to do now, what just happened and where the salt front is going. */
import { hdistance, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import { TRIOS } from '../../config/tuning';
import type { ModeHud } from '../mode';
import type { Sim } from '../sim';
import type { Actor } from '../types';
import { outsideZone } from '../zone';
import { districtAt } from './trios-drop';
import type { Front } from './trios-zone';

/** Something that happened recently enough to announce. */
export interface News {
  kind: 'returned' | 'squadOut';
  time: number;
  squad: number;
  actor?: number;
}

const BANNER_TIME = 3.5;
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;

/** Compass direction from a to b (-Z is north). */
export function heading(a: Vec3, b: Vec3): string {
  const turn = Math.atan2(b.x - a.x, a.z - b.z) / (Math.PI / 4);
  return COMPASS[(Math.round(turn) + 8) % 8]!;
}

function zoneLines(sim: Sim, me: Actor, lines: string[]): void {
  const z = sim.zone;
  if (!z || z.phase === 0 || me.life === 'out') return;
  if (z.dps > 0 && outsideZone(z, me.pos.x, me.pos.z) > 0) lines.push(`Outside the salt front: ${Math.round(z.dps)}/s`);
  const next = vec(z.next.x, 0, z.next.z);
  const gap = hdistance(me.pos, next) - z.next.r;
  if (z.next.r > 0.5 && gap > 0) lines.push(`Next circle: ${Math.ceil(gap)} m ${heading(me.pos, next)}`);
  else if (z.next.r <= 0.5) lines.push(`Final point: ${Math.ceil(hdistance(me.pos, next))} m ${heading(me.pos, next)}`);
}

function squadLines(sim: Sim, me: Actor, lines: string[]): void {
  for (const a of sim.actors) {
    if (me.life !== 'alive' || a.squad !== me.squad || a.id === me.id || a.life !== 'downed') continue;
    // Only Spool reads bleed time to the second.
    const left = me.specialist === 'spool' ? ` (${Math.ceil(a.down?.bleed ?? 0)}s)` : '';
    lines.push(`${a.name} is down${left}: hold {interact} beside them`);
  }
  for (const log of sim.logs) {
    if (log.squad !== me.squad || log.actor === me.id) continue;
    const name = sim.actor(log.actor)!.name;
    if (log.holder === null) lines.push(`${name}'s flight log: ${Math.ceil(log.expiresAt - sim.time)}s to recover it`);
    else if (log.holder === me.id) lines.push(`Carrying ${name}'s flight log: take it to a launch station {map}`);
  }
}

function signalLines(sim: Sim, me: Actor, lines: string[]): void {
  for (const by of sim.actors) {
    const it = by.interaction;
    if (it?.kind !== 'station' || by.id === me.id) continue;
    const station = sim.map.stations.find((s) => s.id === it.targetId);
    if (!station) continue;
    const d = hdistance(me.pos, station.pos);
    const left = Math.ceil(it.duration - it.progress);
    if (by.squad === me.squad) lines.push(`${by.name} is at a launch station: ${left}s`);
    else if (me.life !== 'out' && d <= TRIOS.station.signalRange) lines.push(`A launch station is signalling ${Math.ceil(d)} m ${heading(me.pos, station.pos)}`);
  }
}

function banner(sim: Sim, me: Actor, news: readonly News[]): string | undefined {
  const t = sim.time;
  for (let i = news.length - 1; i >= 0; i--) {
    const n = news[i]!;
    if (t - n.time >= BANNER_TIME) break;
    if (n.kind === 'returned' && n.squad === me.squad) return n.actor === me.id ? 'You are back' : `${sim.actor(n.actor!)!.name} is back`;
    if (n.kind === 'squadOut') return n.squad === me.squad ? 'Your squad is out' : 'A squad has been eliminated';
  }
  const z = sim.zone;
  if (z && z.phase > 0) {
    const marked = TRIOS.zone.phases[z.phase - 1]!.announce;
    if (t - marked < BANNER_TIME) return z.final ? 'Final squeeze marked' : `Salt front phase ${z.phase}: new circle marked`;
    if (t >= z.shrinkStart && t - z.shrinkStart < BANNER_TIME) return 'The salt front is closing';
  }
  return t < BANNER_TIME ? 'Three to a squad. Last squad standing wins.' : undefined;
}

export function triosHud(sim: Sim, viewer: number, front: Front, news: readonly News[]): ModeHud {
  const squads = new Set(sim.actors.map((a) => a.squad)).size;
  const squadsLeft = squads - sim.outSquads.size;
  const me = sim.actor(viewer) ?? sim.actors[0]!;
  const lines: string[] = [];
  const timer = front.timer(sim);
  let headline: string | undefined;
  let objective: string;

  if (me.dive) {
    const rail = me.dive.phase === 'rail';
    headline = rail ? 'Launch rail' : 'Diving';
    objective = rail ? 'Mark where to land, then drop' : 'Steer to your landing spot';
    if (rail) lines.push('{jump} drop');
    lines.push('{map} mark a landing spot');
    // A return drop has no formation to join or leave.
    if (!me.returned) lines.push(me.dive.follow ? '{interact} split from your squad' : '{interact} fly with your squad');
  } else {
    headline = districtAt(sim.map, me.pos)?.name;
    if (me.life === 'out') objective = sim.outSquads.has(me.squad) ? 'Your squad is out' : 'Spectating your squad';
    else if (me.life === 'downed') objective = 'Down: crawl to cover while a squadmate reaches you';
    else if (sim.logs.some((l) => l.holder === me.id)) objective = 'Bring your squadmate back at a launch station';
    else objective = 'Be the last squad standing';
    squadLines(sim, me, lines);
    signalLines(sim, me, lines);
    zoneLines(sim, me, lines);
  }

  return { headline, objective, banner: banner(sim, me, news), lines, squadsLeft, timer };
}

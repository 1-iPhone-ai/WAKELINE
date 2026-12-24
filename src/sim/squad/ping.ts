/**
 * Contextual pings. A press marks what you are looking at; contact marks turn into a
 * last-known location once sight breaks. Allowed while downed, rate limited.
 */
import { PING } from '../../config/tuning';
import { addS, clone, DEG, distance, dot, forwardFromAngles, normalize, pitchFromDir, sub, vec, wrapAngle, yawFromDir } from '../../core/math';
import type { Vec3 } from '../../core/math';
import { Flag } from '../../world/brush';
import { eyePos } from '../actor';
import { chestPos } from '../combat/hitbox';
import { sightClear } from '../combat/vision';
import type { PingKind } from '../commands';
import type { Sim } from '../sim';
import type { Actor, PingMark, PingMarkKind } from '../types';

const ANGLE_ENEMY = Math.cos((5 * Math.PI) / 180);
const ANGLE_ALLY = Math.cos((9 * Math.PI) / 180);

/** A contact stays live only while a squadmate is looking: about the widest the camera can show. */
const VIEW_YAW = 62 * DEG;
const VIEW_PITCH = 50 * DEG;
/** Bots also catch what is near their shoulder, as their own perception does. */
const SHOULDER_YAW = 100 * DEG;
const SHOULDER_RANGE = 18;

/** Is `p` in front of this actor's eyes? Cover and cloud are checked separately. */
function looking(m: Actor, p: Vec3): boolean {
  const d = sub(p, eyePos(m));
  const off = Math.abs(wrapAngle(yawFromDir(d) - m.yaw - m.recoilYaw));
  if (off <= VIEW_YAW && Math.abs(pitchFromDir(d) - m.pitch - m.recoilPitch) <= VIEW_PITCH) return true;
  return !m.human && off <= SHOULDER_YAW && Math.hypot(d.x, d.z) <= SHOULDER_RANGE;
}

function rateLimited(sim: Sim, a: Actor): boolean {
  a.pingTimes = a.pingTimes.filter((t) => sim.time - t < PING.burstWindow);
  const last = a.pingTimes[a.pingTimes.length - 1];
  return (last !== undefined && sim.time - last < PING.minInterval) || a.pingTimes.length >= PING.burstLimit;
}

function aimed(eye: Vec3, dir: Vec3, p: Vec3, cos: number): boolean {
  return dot(normalize(sub(p, eye)), dir) >= cos;
}

interface Context {
  kind: PingMarkKind;
  pos: Vec3;
  target: number | null;
}

function contextual(sim: Sim, a: Actor): Context {
  const eye = eyePos(a);
  const dir = forwardFromAngles(a.yaw + a.recoilYaw, a.pitch + a.recoilPitch);
  for (const o of sim.actors) {
    if (o.squad === a.squad || o.life === 'out') continue;
    const c = chestPos(o);
    if (aimed(eye, dir, c, ANGLE_ENEMY) && distance(eye, c) < 140 && sightClear(sim, eye, c)) {
      return { kind: 'enemy', pos: clone(o.pos), target: o.id };
    }
  }
  for (const o of sim.actors) {
    if (o.squad !== a.squad || o.id === a.id || o.life !== 'downed') continue;
    if (aimed(eye, dir, chestPos(o), ANGLE_ALLY)) return { kind: 'revive', pos: clone(o.pos), target: o.id };
  }
  for (const it of sim.items) {
    if (distance(eye, it.pos) < 30 && aimed(eye, dir, it.pos, ANGLE_ENEMY) && sightClear(sim, eye, addS(it.pos, vec(0, 1, 0), 0.3))) {
      return { kind: 'item', pos: clone(it.pos), target: it.id };
    }
  }
  const hit = sim.world.ray(eye, addS(eye, dir, 160), Flag.Shot);
  if (hit.brush?.tag === 'door') {
    const door = sim.map.doors.find((d) => d.brush === hit.brush!.id);
    if (door) return { kind: 'door', pos: clone(door.center), target: door.id };
  }
  const p = hit.fraction < 1 ? hit.point : addS(eye, dir, 60);
  const ground = sim.world.groundAt(p.x - dir.x * 0.2, p.y + 0.5, p.z - dir.z * 0.2, 40);
  return { kind: 'route', pos: vec(p.x, ground ? ground.y : p.y, p.z), target: null };
}

export function handlePing(sim: Sim, a: Actor, kind: PingKind): PingMark | null {
  if (a.life === 'out') return null;
  // A double-tap danger call replaces the mark the first tap just made. Only that upgrade is free.
  const tapped =
    kind === 'danger'
      ? sim.pings.filter((p) => p.author === a.id && p.kind !== 'danger' && sim.time - p.born <= PING.doubleTapWindow + 0.1).pop()
      : undefined;
  if (tapped) sim.pings = sim.pings.filter((p) => p !== tapped);
  else {
    if (rateLimited(sim, a)) return null;
    a.pingTimes.push(sim.time);
  }
  let ctx: Context;
  if (kind === 'auto' || kind === 'danger') {
    ctx = contextual(sim, a);
    if (kind === 'danger') ctx = { ...ctx, kind: 'danger' };
  } else if (kind === 'regroup' || kind === 'ammo') {
    ctx = { kind, pos: clone(a.pos), target: a.id };
  } else if (kind === 'revive') {
    const downed = a.life === 'downed' ? a : sim.actors.find((o) => o.squad === a.squad && o.life === 'downed');
    ctx = { kind: 'revive', pos: clone((downed ?? a).pos), target: (downed ?? a).id };
  } else {
    const c = contextual(sim, a);
    ctx = { kind, pos: c.pos, target: c.target };
  }
  // One movement/command mark per author at a time.
  if (ctx.kind !== 'enemy' && ctx.kind !== 'item') {
    sim.pings = sim.pings.filter((p) => !(p.author === a.id && p.kind !== 'enemy' && p.kind !== 'item'));
  } else {
    sim.pings = sim.pings.filter((p) => !(p.author === a.id && p.target === ctx.target && p.kind === ctx.kind));
  }
  const mark: PingMark = {
    id: sim.id(), squad: a.squad, author: a.id, kind: ctx.kind, pos: ctx.pos, target: ctx.target, born: sim.time,
    until: sim.time + (ctx.kind === 'enemy' ? PING.contactLifetime : PING.lifetime), lastKnown: false, acks: [],
  };
  sim.pings.push(mark);
  sim.emit({ t: 'ping', ping: mark.id, squad: a.squad, author: a.id });
  return mark;
}

export function ackPing(sim: Sim, mark: PingMark, actor: Actor, text: string): void {
  if (mark.acks.some((k) => k.actor === actor.id)) return;
  mark.acks.push({ actor: actor.id, text, at: sim.time });
  sim.emit({ t: 'ack', actor: actor.id, squad: actor.squad, text });
}

/** A callout from a squad member; it attaches to the ping it answers, if that still exists. */
export function handleSay(sim: Sim, a: Actor, text: string, pingId: number | null): void {
  if (a.life === 'out') return;
  const mark = pingId === null ? undefined : sim.pings.find((p) => p.id === pingId && p.squad === a.squad);
  if (mark) ackPing(sim, mark, a, text);
  else sim.emit({ t: 'ack', actor: a.id, squad: a.squad, text });
}

export function updatePings(sim: Sim): void {
  if (!sim.pings.length) return;
  const check = sim.tick % 6 === 0;
  for (const p of sim.pings) {
    if (p.kind === 'enemy' && !p.lastKnown && check) {
      const t = p.target !== null ? sim.actor(p.target) : undefined;
      const seen =
        !!t && t.life !== 'out' &&
        sim.actors.some(
          (m) =>
            m.squad === p.squad && m.life === 'alive' && distance(m.pos, t.pos) < 120 && looking(m, chestPos(t)) &&
            sightClear(sim, eyePos(m), chestPos(t)),
        );
      if (seen) p.pos = clone(t!.pos);
      else p.lastKnown = true;
    }
    if (p.kind === 'revive' && p.target !== null) {
      const t = sim.actor(p.target);
      if (!t || t.life !== 'downed') p.until = Math.min(p.until, sim.time);
      else p.pos = clone(t.pos);
    }
  }
  sim.pings = sim.pings.filter((p) => p.until > sim.time);
}

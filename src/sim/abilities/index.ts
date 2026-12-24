/** Specialist kits: activation (tactical and ultimate buttons) and deployed devices. */
import { ABILITY } from '../../config/abilities';
import { SPECIALISTS } from '../../config/specialists';
import { DT } from '../../config/game';
import { MOVE, WAKE } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { addS, clone, cross, distance, flatForward, hdir, hdistance, hlength, lerp, sub, vec, yawFromDir, wrapAngle } from '../../core/math';
import { Flag } from '../../world/brush';
import { bodyHeight, eyePos } from '../actor';
import { Btn, pressed } from '../commands';
import type { Command } from '../commands';
import { chestPos } from '../combat/hitbox';
import { sightClear } from '../combat/vision';
import { cancelHeal, cancelReload } from '../combat/weapons';
import type { GameEvent } from '../events';
import { canStand } from '../movement';
import type { Sim } from '../sim';
import type { Actor, Device, DeviceKind, PingMark } from '../types';
import { abilityPreview, towSight } from './preview';

export { abilityPreview } from './preview';
export type { AbilityPreview } from './preview';

type Slot = 'tactical' | 'ultimate';

function fail(sim: Sim, a: Actor, reason: string): void {
  sim.emit({ t: 'abilityFail', actor: a.id, reason });
}

function startCooldown(sim: Sim, a: Actor, slot: Slot): void {
  const def = SPECIALISTS[a.specialist][slot];
  if (slot === 'tactical') a.ability.tacticalReadyAt = sim.time + def.cooldown;
  else a.ability.ultimateReadyAt = sim.time + def.cooldown;
  sim.emit({ t: 'ability', actor: a.id, name: def.name, pos: clone(a.pos) });
}

function deploy(sim: Sim, a: Actor, kind: DeviceKind, pos: Vec3, opts: { end?: Vec3; dir?: Vec3; hp: number; life: number }): Device {
  const d: Device = {
    id: sim.id(), kind, owner: a.id, squad: a.squad, pos, end: opts.end ?? null, dir: opts.dir ?? null, hp: opts.hp,
    born: sim.time, until: sim.time + opts.life, footprints: [],
  };
  sim.devices.push(d);
  sim.emit({ t: 'device', device: d.id, kind, phase: 'deploy', pos: clone(pos), squad: a.squad });
  return d;
}

/** Skiff: swing momentum toward the view by up to 65 degrees. Speed is never added. */
function bankTurn(sim: Sim, a: Actor): void {
  const m = a.move;
  const speed = hlength(a.vel);
  if (speed < ABILITY.bankMinSpeed || m.cable || m.mantle) {
    fail(sim, a, 'Needs momentum');
    return;
  }
  const from = yawFromDir(a.vel);
  const turn = wrapAngle(a.yaw - from);
  const applied = Math.max(-ABILITY.bankMaxAngle, Math.min(ABILITY.bankMaxAngle, turn));
  if (Math.abs(applied) < 0.02) {
    fail(sim, a, 'Look where you want to swing');
    return;
  }
  // Only a turn that really happens interrupts what the hands were doing.
  cancelReload(sim, a);
  cancelHeal(sim, a);
  const dir = flatForward(from + applied);
  a.vel.x = dir.x * speed;
  a.vel.z = dir.z * speed;
  startCooldown(sim, a, 'tactical');
}

function press(sim: Sim, a: Actor, slot: Slot): void {
  const def = SPECIALISTS[a.specialist][slot];
  if (a.ability.preview === slot) {
    a.ability.preview = null;
    a.ability.anchor = null;
    return;
  }
  const readyAt = slot === 'tactical' ? a.ability.tacticalReadyAt : a.ability.ultimateReadyAt;
  if (sim.time < readyAt) {
    fail(sim, a, `${def.name} recharging (${Math.ceil(readyAt - sim.time)}s)`);
    return;
  }
  if (a.move.mantle || a.move.cable || a.throwState || a.melee) {
    fail(sim, a, 'Hands are busy');
    return;
  }
  if (a.specialist === 'skiff' && slot === 'tactical') {
    bankTurn(sim, a);
    return;
  }
  cancelReload(sim, a);
  cancelHeal(sim, a);
  a.ability.preview = slot;
  a.ability.anchor = null;
}

function commit(sim: Sim, a: Actor, slot: Slot): void {
  const p = abilityPreview(sim, a);
  a.fireLatch = true;
  a.triggerBuffer = 0;
  if (!p) return;
  if (!p.valid) {
    fail(sim, a, p.reason);
    return;
  }
  switch (p.kind) {
    case 'tow': {
      const ally = sim.actor(p.target!)!;
      ally.move.forced = { from: clone(ally.pos), to: p.points[1]!, t: 0, duration: ABILITY.towTime, source: a.id };
      break;
    }
    case 'gust': {
      const [start, end] = p.points as [Vec3, Vec3];
      deploy(sim, a, 'gust', start, { end, dir: flatForward(a.yaw), hp: 1, life: SPECIALISTS.skiff.ultimate.duration });
      break;
    }
    case 'spindle':
      deploy(sim, a, 'spindle', addS(p.points[0]!, vec(0, 1, 0), 0.5), { hp: ABILITY.spindleHp, life: SPECIALISTS.spool.ultimate.duration });
      break;
    case 'thread': {
      if (!a.ability.anchor) {
        a.ability.anchor = p.points[p.points.length - 1]!;
        return;
      }
      deploy(sim, a, 'thread', a.ability.anchor, { end: p.points[1]!, hp: ABILITY.threadHp, life: SPECIALISTS.gauge.tactical.duration });
      break;
    }
    case 'yard':
      for (const s of p.points) {
        deploy(sim, a, 'sensor', addS(s, vec(0, 1, 0), 0.25), { hp: ABILITY.sensorHp, life: SPECIALISTS.gauge.ultimate.duration });
      }
      break;
  }
  a.ability.preview = null;
  a.ability.anchor = null;
  startCooldown(sim, a, slot);
}

export function updateAbilities(sim: Sim, a: Actor, c: Command): void {
  if (a.life !== 'alive' || a.dive) {
    if (a.ability.preview === 'tactical' || a.ability.preview === 'ultimate') a.ability.preview = null;
    a.ability.anchor = null;
    return;
  }
  if (pressed(c, Btn.Tactical)) press(sim, a, 'tactical');
  if (pressed(c, Btn.Ultimate)) press(sim, a, 'ultimate');
  const slot = a.ability.preview;
  if (slot !== 'tactical' && slot !== 'ultimate') {
    a.ability.anchor = null;
    return;
  }
  if (pressed(c, Btn.Ads)) {
    a.ability.preview = null;
    a.ability.anchor = null;
    a.adsLatch = true;
    return;
  }
  if (pressed(c, Btn.Fire) && !a.fireLatch) commit(sim, a, slot);
}

/** A tow stops when its rigger goes down, loses sight of the ally, or the ally is up again. */
function updateTows(sim: Sim): void {
  for (const t of sim.actors) {
    const f = t.move.forced;
    if (!f) continue;
    const rigger = sim.actor(f.source);
    if (!rigger) continue;
    if (rigger.life !== 'alive' || t.life !== 'downed' || !towSight(sim, rigger, t)) {
      t.move.forced = null;
      t.vel.x = t.vel.y = t.vel.z = 0;
    }
  }
}

function updateSpindles(sim: Sim): void {
  const restored = new Set<number>();
  for (const d of sim.devices) {
    if (d.kind !== 'spindle' || d.hp <= 0) continue;
    const top = vec(d.pos.x, d.pos.y + 0.4, d.pos.z);
    for (const a of sim.actors) {
      if (a.squad !== d.squad || a.life !== 'alive' || restored.has(a.id)) continue;
      if (a.shield >= a.maxShield || sim.time - a.lastHurtAt < ABILITY.spindleDelay) continue;
      if (hdistance(a.pos, d.pos) > ABILITY.spindleRadius || Math.abs(a.pos.y - (d.pos.y - 0.5)) > 2.5) continue;
      // Visible allies: walls and sight clouds cut the repair off, a pane of glass does not.
      if (!sightClear(sim, top, chestPos(a))) continue;
      a.shield = Math.min(a.maxShield, a.shield + ABILITY.spindleRate * DT);
      restored.add(a.id);
    }
  }
}

/** 2D segment intersection: fraction along p0..p1 where it crosses q0..q1, or null. */
function crossing(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3): number | null {
  const r = sub(p1, p0);
  const s = sub(q1, q0);
  const denom = cross(vec(r.x, 0, r.z), vec(s.x, 0, s.z)).y;
  if (Math.abs(denom) < 1e-9) return null;
  const w = sub(q0, p0);
  const t = cross(vec(w.x, 0, w.z), vec(s.x, 0, s.z)).y / denom;
  const u = cross(vec(w.x, 0, w.z), vec(r.x, 0, r.z)).y / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

function updateThreads(sim: Sim): void {
  for (const d of sim.devices) {
    if (d.kind !== 'thread' || d.hp <= 0 || !d.end) continue;
    for (const a of sim.actors) {
      if (a.squad === d.squad || a.life !== 'alive') continue;
      const t = crossing(a.prevPos, a.pos, d.pos, d.end);
      if (t === null) continue;
      const at = lerp(a.prevPos, a.pos, t);
      const y = d.pos.y;
      if (at.y > y - 0.02 || at.y + bodyHeight(a) < y) continue; // Jumped over or passed beneath.
      const dir = hdir(a.prevPos, a.pos);
      sim.emit({ t: 'trip', device: d.id, pos: clone(at), dir, squad: d.squad });
      const mark: PingMark = {
        id: sim.id(), squad: d.squad, author: d.owner, kind: 'danger', pos: clone(at), target: null, born: sim.time,
        until: sim.time + 4, lastKnown: false, acks: [],
      };
      sim.pings.push(mark);
      sim.emit({ t: 'ping', ping: mark.id, squad: d.squad, author: d.owner });
      d.until = sim.time; // One warning, then the filament is spent.
      break;
    }
  }
}

const NOISY = new Set(['jump', 'land', 'slide', 'mantle', 'vault', 'rebound', 'climb']);

function noiseSource(e: GameEvent): number | null {
  if (e.t === 'footstep') return e.loud >= ABILITY.loudStep ? e.actor : null;
  if (e.t === 'sound') return NOISY.has(e.kind) ? e.actor : null;
  if (e.t === 'shot') return e.actor;
  return null;
}

function updateSensors(sim: Sim): void {
  const sensors = sim.devices.filter((d) => d.kind === 'sensor' && d.hp > 0);
  if (!sensors.length) return;
  for (const d of sensors) d.footprints = d.footprints.filter((f) => sim.time - f.at < ABILITY.footprintLife);
  const count = sim.events.length;
  for (let i = 0; i < count; i++) {
    const id = noiseSource(sim.events[i]!);
    if (id === null) continue;
    const a = sim.actor(id);
    if (!a || a.life === 'out') continue;
    for (const d of sensors) {
      if (a.squad === d.squad || distance(a.pos, d.pos) > ABILITY.sensorRadius) continue;
      const last = d.footprints[d.footprints.length - 1];
      if (last && sim.time - last.at < 0.25 && distance(last.pos, a.pos) < 0.8) continue;
      d.footprints.push({ pos: clone(a.pos), at: sim.time });
      if (d.footprints.length > 16) d.footprints.shift();
      sim.emit({ t: 'sensor', device: d.id, pos: clone(a.pos), squad: d.squad });
    }
  }
}

export function updateDevices(sim: Sim): void {
  updateTows(sim);
  if (!sim.devices.length) return;
  updateSpindles(sim);
  updateThreads(sim);
  updateSensors(sim);
  for (const d of sim.devices) {
    if (d.hp > 0 && d.until <= sim.time) sim.emit({ t: 'device', device: d.id, kind: d.kind, phase: 'expired', pos: clone(d.pos), squad: d.squad });
  }
  sim.devices = sim.devices.filter((d) => d.hp > 0 && d.until > sim.time);
}

/**
 * Skiff passive: where a fast body will come down, or null if it will hit a wall first or is not
 * moving fast enough to matter. On the ground this is the jump being lined up: the momentum held
 * now plus a jump pressed now (including the push from a ride).
 */
export function predictLanding(sim: Sim, a: Actor): Vec3 | null {
  const m = a.move;
  if (a.life !== 'alive' || a.dive || m.cable || m.mantle || hlength(a.vel) < 6.5) return null;
  const v = clone(a.vel);
  let height = bodyHeight(a);
  if (m.grounded) {
    // As the jump itself goes: it needs headroom and legs that have shaken off a long fall, and
    // one taken while using a consumable is slowed to a walk.
    if (!canStand(sim, a) || sim.time < m.recoverUntil || a.heal) return null;
    height = MOVE.standHeight;
    v.y = MOVE.jumpSpeed;
    const b = m.boost;
    if (b && !b.jumpUsed && b.until >= sim.time - DT) {
      // The same impulse and cap as applyBoostJump.
      const cap = Math.max(hlength(v), WAKE.jumpImpulseCap);
      v.x += b.dir.x * WAKE.jumpImpulse;
      v.z += b.dir.z * WAKE.jumpImpulse;
      const speed = hlength(v);
      if (speed > cap) {
        v.x *= cap / speed;
        v.z *= cap / speed;
      }
    }
  }
  const half = height / 2;
  let p = vec(a.pos.x, a.pos.y + half, a.pos.z);
  const step = 1 / 30;
  for (let i = 0; i < 60; i++) {
    const next = vec(p.x + v.x * step, p.y + v.y * step - 0.5 * MOVE.gravity * step * step, p.z + v.z * step);
    v.y -= MOVE.gravity * step;
    const hit = sim.world.trace(p, next, MOVE.radius, half, Flag.Solid);
    if (hit.fraction < 1) {
      if (hit.normal.y < 0.6) return null;
      const c = lerp(p, next, hit.fraction);
      return vec(c.x, c.y - half, c.z);
    }
    p = next;
  }
  return null;
}

/**
 * Spool passive: spots around a downed ally with room to kneel that no last-known enemy
 * position can see. Uses only the squad's own pings, never hidden information.
 */
export function safeReviveSpots(sim: Sim, a: Actor, ally: Actor): Vec3[] {
  const known = sim.pings.filter((p) => p.squad === a.squad && (p.kind === 'enemy' || p.kind === 'danger'));
  const spots: Vec3[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const x = ally.pos.x + Math.cos(angle) * 1.3;
    const z = ally.pos.z + Math.sin(angle) * 1.3;
    const g = sim.world.groundAt(x, ally.pos.y + 1, z, 2);
    if (!g || Math.abs(g.y - ally.pos.y) > 0.6) continue;
    const center = vec(x, g.y + MOVE.crouchHeight / 2 + 0.02, z);
    if (sim.world.overlaps(center, MOVE.radius, MOVE.crouchHeight / 2, Flag.Solid)) continue;
    const head = vec(x, g.y + 0.9, z);
    if (known.some((p) => sim.world.lineClear(vec(p.pos.x, p.pos.y + 1.5, p.pos.z), head, Flag.Shot))) continue;
    spots.push(vec(x, g.y, z));
  }
  return spots;
}

export interface WakeReading {
  pos: Vec3;
  /** Whole seconds since it was made. */
  age: number;
  riders: number;
}

/** Gauge passive: approximate age and rider count of nearby wakes that are in sight. */
export function wakeReadings(sim: Sim, a: Actor): WakeReading[] {
  const eye = eyePos(a);
  const out: WakeReading[] = [];
  for (const w of sim.wakes) {
    const mid = w.points[Math.floor(w.points.length / 2)]!;
    const p = vec(mid.x, mid.y + 0.6, mid.z);
    if (distance(eye, p) > ABILITY.readingRange || !sim.world.lineClear(eye, p, Flag.Shot)) continue;
    out.push({ pos: p, age: Math.round(sim.time - w.born), riders: w.riders.length });
  }
  return out;
}

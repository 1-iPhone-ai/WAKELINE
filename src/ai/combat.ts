/**
 * Gunplay: which target, which gun, where to point (with human-like error that settles while
 * tracking), when to squeeze the trigger and when to let go. Targets are visible contacts only.
 */
import { DT } from '../config/game';
import { shotInterval, WEAPONS } from '../config/weapons';
import type { WeaponId } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { clamp, cross, distance, flatRight, forwardFromAngles, hdir, hdistance, pitchFromDir, sub, vec, wrapAngle, yawFromDir } from '../core/math';
import type { Rng } from '../core/rng';
import { eyePos } from '../sim/actor';
import type { Command } from '../sim/commands';
import { chestPos, headPos } from '../sim/combat/hitbox';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import { Flag } from '../world/brush';
import type { Contact } from './perception';
import type { Profile } from './profile';

/** Beyond this a bot holds fire and closes in instead. */
/** Seconds a downed enemy is left alone before anyone turns to them. */
const FINISH_PATIENCE = 6;

export const EFFECTIVE_RANGE: Record<WeaponId, number> = {
  latch: 90, bristle: 45, bellows: 17, sounder: 180, kiln: 100, dart: 45,
};
export const PREFERRED_RANGE: Record<WeaponId, number> = {
  latch: 18, bristle: 11, bellows: 7, sounder: 34, kiln: 24, dart: 14,
};

export interface Aim {
  target: number;
  since: number;
  head: boolean;
  errYaw: number;
  errPitch: number;
  goalYaw: number;
  goalPitch: number;
  nextAt: number;
}

export const newAim = (): Aim => ({ target: -1, since: 0, head: false, errYaw: 0, errPitch: 0, goalYaw: 0, goalPitch: 0, nextAt: 0 });

export interface Trigger {
  left: number;
  pauseUntil: number;
  shots: number;
  semiAt: number;
}

export const newTrigger = (): Trigger => ({ left: 0, pauseUntil: 0, shots: 0, semiAt: 0 });

export function weaponScore(id: WeaponId, d: number): number {
  switch (id) {
    case 'bellows': return d < 7 ? 10 : d < 12 ? 7 : d < 17 ? 2 : 0;
    case 'bristle': return d < 10 ? 9 : d < 22 ? 6.5 : d < 35 ? 3.5 : 2;
    case 'latch': return d < 8 ? 6.5 : d < 45 ? 8 : 6;
    case 'sounder': return d < 10 ? 2 : d < 22 ? 5 : d < 40 ? 8 : 9.5;
    case 'kiln': return d < 8 ? 5 : d < 55 ? 7.5 : 5.5;
    case 'dart': return d < 20 ? 4 : 2;
  }
}

/** The slot worth holding at this range; keeps the current gun unless clearly better. */
export function bestSlot(a: Actor, d: number): number {
  const score = (slot: number): number => {
    const w = a.weapons[slot];
    if (!w) return -Infinity;
    const empty = w.ammo === 0 ? (a.ammo[WEAPONS[w.id].ammo] > 0 ? 3.5 : 100) : 0;
    return weaponScore(w.id, d) - empty;
  };
  const other = 1 - a.active;
  return score(other) > score(a.active) + 1.9 ? other : a.active;
}

/** Part of the same place as a marked spot: what a call to cover or defend it is about. */
export const atMark = (p: Vec3, mark: Vec3): boolean => hdistance(p, mark) < 14 && Math.abs(p.y - mark.y) < 2.5;

/** Pick among enemies in view that have been reacted to. */
export function chooseTarget(
  sim: Sim, me: Actor, contacts: ReadonlyMap<number, Contact>, current: number, dealt: ReadonlyMap<number, number>,
  focus: Vec3 | null = null,
): Contact | null {
  let best: Contact | null = null;
  let bestScore = -Infinity;
  let standing = false;
  for (const c of contacts.values()) if (!c.downed && sim.time - c.updatedAt < 8) standing = true;
  for (const c of contacts.values()) {
    if (!c.visible || sim.time < c.readyAt) continue;
    // Finishing someone off is for a quiet moment: no one left standing to worry about, and not at once.
    if (c.downed && (standing || sim.time - c.downedAt < FINISH_PATIENCE)) continue;
    let s = 10 - hdistance(me.pos, c.pos) * 0.12;
    if (c.id === current) s += 2;
    if (sim.time - c.firedAt < 1) s += 1.5;
    s += Math.min(2, (dealt.get(c.id) ?? 0) / 60);
    if (focus && atMark(c.pos, focus)) s += 4;
    // Someone looking this way is the bigger danger (a visible enemy's facing is plain to see).
    const o = sim.actor(c.id);
    if (o) {
      const to = hdir(o.pos, me.pos);
      const f = forwardFromAngles(o.yaw, 0);
      if (to.x * f.x + to.z * f.z > 0.93) s += 1;
    }
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best;
}

/** Where to point for a visible target, with lead and drop compensation by skill. */
export function aimPoint(me: Actor, o: Actor, c: Contact, head: boolean, lead: number): Vec3 {
  const p = (head ? c.head : !c.chest) ? headPos(o) : chestPos(o);
  const w = me.weapons[me.active];
  if (w) {
    const def = WEAPONS[w.id];
    const t = distance(eyePos(me), p) / def.speed;
    p.x += c.vel.x * t * lead;
    p.z += c.vel.z * t * lead;
    p.y += 4.905 * def.gravity * t * t * lead;
  }
  return p;
}

/** Slowly wandering aim error: larger right after acquiring, while moving or under pressure. */
export function wander(
  aim: Aim, profile: Profile, rng: Rng, now: number, me: Actor, c: Contact, underFire: boolean,
): void {
  if (now >= aim.nextAt) {
    const tracked = now - aim.since;
    let sigma = profile.errorFloor + (profile.errorStart - profile.errorFloor) * Math.exp(-tracked / profile.settle);
    const d = Math.max(3, hdistance(me.pos, c.pos));
    const to = hdir(me.pos, c.pos);
    const across = Math.abs(c.vel.x * to.z - c.vel.z * to.x) / d;
    sigma *= 1 + Math.hypot(me.vel.x, me.vel.z) / 12 + Math.min(1.5, across) + (underFire ? 0.25 : 0) + (me.move.grounded ? 0 : 1);
    aim.goalYaw = rng.gaussian() * sigma;
    aim.goalPitch = rng.gaussian() * sigma * 0.6;
    aim.nextAt = now + rng.range(0.12, 0.3);
  }
  const k = Math.min(1, DT * 12);
  aim.errYaw += (aim.goalYaw - aim.errYaw) * k;
  aim.errPitch += (aim.goalPitch - aim.errPitch) * k;
}

/** Turn the view toward yaw/pitch at a human rate, compensating part of the recoil. */
export function turnToward(me: Actor, yaw: number, pitch: number, profile: Profile, control: number, cmd: Command): void {
  const dy = wrapAngle(yaw - (me.yaw + me.recoilYaw * control));
  const dp = clamp(pitch, -1.5, 1.5) - (me.pitch + me.recoilPitch * control);
  const max = profile.turnRate * DT;
  const k = Math.min(1, profile.turnGain * DT);
  cmd.dYaw = clamp(dy * k, -max, max);
  cmd.dPitch = clamp(dp * k, -max, max);
}

/** Angle between where the next round would go and a yaw/pitch, after this command's turn. */
export function aimOff(me: Actor, cmd: Command, yaw: number, pitch: number): number {
  return Math.hypot(wrapAngle(me.yaw + me.recoilYaw + cmd.dYaw - yaw), me.pitch + me.recoilPitch + cmd.dPitch - pitch);
}

export function lookAngles(me: Actor, p: Vec3): { yaw: number; pitch: number } {
  const d = sub(p, eyePos(me));
  return { yaw: yawFromDir(d), pitch: pitchFromDir(d) };
}

/** The muzzle sits below and beside the eye: check that the round would clear nearby cover. */
export function muzzleClear(sim: Sim, me: Actor, point: Vec3): boolean {
  const eye = eyePos(me);
  const { yaw, pitch } = lookAngles(me, point);
  const f = forwardFromAngles(yaw, pitch);
  const r = flatRight(yaw);
  const u = cross(r, f);
  const side = 0.2 * (1 - me.ads);
  const down = 0.16 - 0.09 * me.ads;
  const m = vec(
    eye.x + f.x * 0.55 + r.x * side - u.x * down,
    eye.y + f.y * 0.55 + r.y * side - u.y * down,
    eye.z + f.z * 0.55 + r.z * side - u.z * down,
  );
  return sim.world.lineClear(eye, m, Flag.Shot) && sim.world.lineClear(m, point, Flag.Shot);
}

/**
 * Burst discipline. Returns true on ticks the trigger should be down: held through a burst for
 * automatics, a fresh press per shot otherwise.
 */
export function pullTrigger(
  sim: Sim, me: Actor, t: Trigger, profile: Profile, rng: Rng, dist: number, want: boolean, held: boolean,
): boolean {
  const w = me.weapons[me.active];
  if (!w) return false;
  const now = sim.time;
  if (me.stats.shots !== t.shots) {
    t.left -= me.stats.shots - t.shots;
    t.shots = me.stats.shots;
    if (t.left <= 0) t.pauseUntil = now + rng.range(profile.pause[0], profile.pause[1]) * (1 + dist / 80);
  }
  if (!want || now < t.pauseUntil) return false;
  const def = WEAPONS[w.id];
  if (t.left <= 0) {
    const rounds = def.pellets > 1 ? 1 : !def.auto ? 3 : dist < 12 ? 14 : dist < 22 ? 9 : dist < 35 ? 5 : 3;
    t.left = Math.max(1, Math.round(rounds * profile.burstScale * rng.range(0.8, 1.25)));
  }
  if (def.auto) return true;
  if (held || now + DT < w.nextShotAt || now < t.semiAt) return false;
  t.semiAt = now + shotInterval(def) + profile.semiDelay * rng.range(0.5, 1.5);
  return true;
}

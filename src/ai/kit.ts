/**
 * Specialist kits and throwables used through the same buttons as the player: arm, aim, check the
 * shared placement preview, then press fire. A cast that cannot be completed is cancelled.
 */
import { CLOUD, FRAG } from '../config/tuning';
import type { Vec3 } from '../core/math';
import { clone, forwardFromAngles, hdir, hdistance, vec, yawFromDir } from '../core/math';
import { eyePos } from '../sim/actor';
import { abilityPreview } from '../sim/abilities';
import { Btn } from '../sim/commands';
import type { Command } from '../sim/commands';
import { chestPos } from '../sim/combat/hitbox';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import { Flag } from '../world/brush';
import { aimOff, lookAngles, turnToward } from './combat';
import type { Profile } from './profile';
import { standPoint } from './tactics';

export type CastKind = 'tow' | 'gust' | 'spindle' | 'thread' | 'yard' | 'bank' | 'frag' | 'cloud';

export interface Cast {
  kind: CastKind;
  /** Aim points in order (a thread has two; throws aim at where they should land). */
  points: Vec3[];
  index: number;
  stage: 'arm' | 'aim' | 'release';
  started: number;
  stageAt: number;
  reason: string;
}

export const newCast = (kind: CastKind, points: Vec3[], now: number, reason: string): Cast => ({
  kind, points: points.map(clone), index: 0, stage: 'arm', started: now, stageAt: now, reason,
});

export const isThrow = (kind: CastKind): kind is 'frag' | 'cloud' => kind === 'frag' || kind === 'cloud';

/** Charges and cooldowns (identical for bots and players). */
export function ready(sim: Sim, me: Actor, kind: CastKind): boolean {
  if (me.life !== 'alive') return false;
  const tactical = sim.time >= me.ability.tacticalReadyAt;
  const ultimate = sim.time >= me.ability.ultimateReadyAt;
  switch (kind) {
    case 'frag': return me.frags > 0;
    case 'cloud': return me.clouds > 0;
    case 'tow': return me.specialist === 'spool' && tactical;
    case 'spindle': return me.specialist === 'spool' && ultimate;
    case 'thread': return me.specialist === 'gauge' && tactical;
    case 'yard': return me.specialist === 'gauge' && ultimate;
    case 'gust': return me.specialist === 'skiff' && ultimate;
    case 'bank': return me.specialist === 'skiff' && tactical;
  }
}

/**
 * Would the sim accept this placement? Asks the shared preview as if the actor were already
 * aiming there, so no cast is started that cannot finish.
 */
export function canPlace(sim: Sim, me: Actor, kind: 'spindle' | 'yard' | 'gust', point: Vec3): boolean {
  const { yaw, pitch } = lookAngles(me, point);
  const probe: Actor = { ...me, yaw, pitch: kind === 'gust' ? 0 : pitch, ability: { ...me.ability, preview: 'ultimate' } };
  return abilityPreview(sim, probe)?.valid === true;
}

/** The tow preview as if this actor looked straight at the ally, without entering aim mode. */
export function towPlan(sim: Sim, me: Actor, ally: Actor): { valid: boolean; dest: Vec3 | null } {
  const { yaw, pitch } = lookAngles(me, chestPos(ally));
  const probe: Actor = { ...me, yaw, pitch, ability: { ...me.ability, preview: 'tactical' } };
  const p = abilityPreview(sim, probe);
  const valid = !!p && p.valid && p.target === ally.id;
  return { valid, dest: valid ? p!.points[1]! : null };
}

/** Ballistic look direction that lands a throwable on `target`, if the arc is open. */
export function throwSolution(sim: Sim, me: Actor, target: Vec3, kind: 'frag' | 'cloud'): { yaw: number; pitch: number } | null {
  const eye = eyePos(me);
  const speed = kind === 'frag' ? FRAG.speed : CLOUD.speed;
  const g = kind === 'frag' ? FRAG.gravity : CLOUD.gravity;
  const bias = kind === 'frag' ? FRAG.upBias : 0.15;
  const flat = hdistance(eye, target);
  const d = Math.max(0.5, flat - 0.45);
  const h = target.y - eye.y;
  const v2 = speed * speed;
  const disc = v2 * v2 - g * (g * d * d + 2 * h * v2);
  if (disc < 0) return null;
  const theta = Math.atan((v2 - Math.sqrt(disc)) / (g * d));
  const dir = hdir(eye, target);
  if (!dir.x && !dir.z) return null;
  // Walk the arc: something in the way early would bounce it back.
  const vx = Math.cos(theta) * speed;
  let vy = Math.sin(theta) * speed;
  let p = vec(eye.x + dir.x * 0.45, eye.y, eye.z + dir.z * 0.45);
  const step = 0.08;
  for (let along = 0.45; along < flat - 1.5; along += vx * step) {
    const next = vec(p.x + dir.x * vx * step, p.y + vy * step - 0.5 * g * step * step, p.z + dir.z * vx * step);
    vy -= g * step;
    if (!sim.world.lineClear(p, next, Flag.Shot)) return null;
    p = next;
  }
  const pitch = theta - bias;
  return pitch > 1.45 ? null : { yaw: yawFromDir(dir), pitch };
}

const slotOf = (kind: CastKind): 'tactical' | 'ultimate' | 'throwable' =>
  isThrow(kind) ? 'throwable' : kind === 'tow' || kind === 'thread' || kind === 'bank' ? 'tactical' : 'ultimate';

/**
 * Advance a cast by one tick, writing look, taps and actions. Returns false once it is finished
 * or abandoned.
 */
export function runCast(sim: Sim, me: Actor, cast: Cast, cmd: Command, profile: Profile, tap: (bits: number) => void): boolean {
  const now = sim.time;
  const slot = slotOf(cast.kind);
  const abandon = (): boolean => {
    if (me.ability.preview) cmd.actions.push({ type: 'cancel' });
    return false;
  };
  if (me.life !== 'alive' || now - cast.started > 3.5) return abandon();

  let yaw: number;
  let pitch: number;
  if (isThrow(cast.kind)) {
    const s = cast.stage === 'release' ? null : throwSolution(sim, me, cast.points[0]!, cast.kind);
    if (!s && cast.stage !== 'release') return abandon();
    yaw = s ? s.yaw : me.yaw;
    pitch = s ? s.pitch : me.pitch;
  } else {
    ({ yaw, pitch } = lookAngles(me, cast.points[cast.index]!));
    if (cast.kind === 'gust' || cast.kind === 'bank') pitch = 0;
  }
  turnToward(me, yaw, pitch, profile, 1, cmd);
  const off = aimOff(me, cmd, yaw, pitch);

  if (cast.kind === 'bank') {
    if (off > 0.2) return now - cast.started < 0.4;
    tap(Btn.Tactical);
    return false;
  }

  if (cast.stage === 'arm') {
    if (me.ability.preview !== slot) {
      // Wait a moment for busy hands to free up.
      if (me.move.mantle || me.move.cable || me.throwState || me.melee) return now - cast.started < 1;
      if (isThrow(cast.kind)) {
        if (me.throwable !== cast.kind) cmd.actions.push({ type: 'throwable', kind: cast.kind });
        tap(Btn.Throw);
      } else tap(slot === 'tactical' ? Btn.Tactical : Btn.Ultimate);
    }
    cast.stage = 'aim';
    cast.stageAt = now;
    return true;
  }
  if (cast.stage === 'aim') {
    // The sim refused to arm it (cooldown or busy hands).
    if (me.ability.preview !== slot) return false;
    const settled = off < 0.05 && !me.fireLatch;
    const valid = settled && (isThrow(cast.kind) || abilityPreview(sim, me)?.valid === true);
    if (!valid) return now - cast.stageAt < 1.4 || abandon();
    tap(Btn.Fire);
    cast.stage = 'release';
    cast.stageAt = now;
    return true;
  }
  if (isThrow(cast.kind)) return me.throwState !== null || now - cast.stageAt < 0.1;
  if (cast.kind === 'thread' && cast.index === 0 && me.ability.anchor) {
    cast.index = 1;
    cast.stage = 'aim';
    cast.stageAt = now;
    return true;
  }
  if (now - cast.stageAt < 0.1) return true;
  // Still previewing after the commit press: the placement was refused.
  return me.ability.preview === slot ? abandon() : false;
}

/** Two facing surfaces across the approach from `toward`, close enough to string a thread. */
export function chokeAnchors(sim: Sim, me: Actor, toward: Vec3): [Vec3, Vec3] | null {
  const f = hdir(me.pos, toward);
  if (!f.x && !f.z) return null;
  const side = vec(-f.z, 0, f.x);
  for (const ahead of [3, 4.5, 6, 2]) {
    const c = standPoint(sim, me.pos.x + f.x * ahead, me.pos.y, me.pos.z + f.z * ahead);
    if (!c) continue;
    const mid = vec(c.x, c.y + 0.5, c.z);
    const left = sim.world.ray(mid, vec(mid.x - side.x * 4, mid.y, mid.z - side.z * 4), Flag.Solid);
    const right = sim.world.ray(mid, vec(mid.x + side.x * 4, mid.y, mid.z + side.z * 4), Flag.Solid);
    if (left.fraction >= 1 || right.fraction >= 1) continue;
    const width = (left.fraction + right.fraction) * 4;
    if (width < 1.2 || width > 6.8) continue;
    return [left.point, right.point];
  }
  return null;
}

/** A point on the ground `reach` meters toward something, for placing deployables. */
export function groundToward(sim: Sim, me: Actor, toward: Vec3, reach: number): Vec3 {
  const d = hdir(me.pos, toward);
  const f = d.x || d.z ? d : forwardFromAngles(me.yaw, 0);
  const r = Math.min(reach, Math.max(1.5, hdistance(me.pos, toward)));
  return standPoint(sim, me.pos.x + f.x * r, me.pos.y, me.pos.z + f.z * r) ?? vec(me.pos.x + f.x * r, me.pos.y, me.pos.z + f.z * r);
}

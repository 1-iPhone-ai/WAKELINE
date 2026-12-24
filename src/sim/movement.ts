/**
 * First-person movement shared by players and bots: run, sprint, crouch, slide, jump with coyote
 * time and buffering, vault, mantle, climb, wall rebound, cables, towing and recovery.
 */
import { DT } from '../config/game';
import { MOVE, WAKE } from '../config/tuning';
import { WEAPONS } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { clamp, clone, copy, cross, dot, flatForward, flatRight, forwardFromAngles, hdistance, hlength, lerp, normalize, rotateToward, set, vec, closestSegmentT, distance } from '../core/math';
import { Flag } from '../world/brush';
import type { Hit } from '../world/collision';
import { bodyHeight } from './actor';
import { Btn, held, pressed } from './commands';
import type { Command } from './commands';
import type { Sim } from './sim';
import type { Actor } from './types';
import { applyBoostJump, launchWake } from './wake';

const R = MOVE.radius;

// ---------------------------------------------------------------- helpers

/** Is there room for a body of the given height with feet at `feet`? */
export function clearAt(sim: Sim, feet: Vec3, height: number): boolean {
  return !sim.world.overlaps(vec(feet.x, feet.y + height / 2 + 0.02, feet.z), R - 0.02, height / 2, Flag.Solid);
}

export function canStand(sim: Sim, a: Actor): boolean {
  return clearAt(sim, a.pos, MOVE.standHeight);
}

function sweepClear(sim: Sim, from: Vec3, to: Vec3, height: number): boolean {
  const h = sim.world.trace(vec(from.x, from.y + height / 2, from.z), vec(to.x, to.y + height / 2, to.z), R - 0.03, height / 2 - 0.01, Flag.Solid);
  return h.fraction >= 1 && !h.startSolid;
}

function wishDirection(a: Actor, c: Command): Vec3 {
  let x = clamp(c.moveX, -1, 1);
  let y = clamp(c.moveY, -1, 1);
  const l = Math.hypot(x, y);
  if (l > 1) {
    x /= l;
    y /= l;
  }
  const f = flatForward(a.yaw);
  const r = flatRight(a.yaw);
  return vec(f.x * y + r.x * x, 0, f.z * y + r.z * x);
}

/** Speed limit while a consumable is being used. */
const USE_SPEED = MOVE.runSpeed * MOVE.consumableMultiplier;

function weaponMult(a: Actor): number {
  const w = a.holstered ? null : a.weapons[a.active];
  return w ? WEAPONS[w.id].moveMult : 1;
}

/** Sprint speed with what is in hand, before anything passing (aim, recovery, a wake). */
function sprintSpeedOf(a: Actor): number {
  return (a.holstered ? MOVE.holsteredSprintSpeed : MOVE.sprintSpeed) * weaponMult(a);
}

/** Sprint speed right now: the boosted one while riding a wake. */
function rideSprintSpeed(sim: Sim, a: Actor): number {
  const s = sprintSpeedOf(a);
  const b = a.move.boost;
  return b && b.until >= sim.time ? Math.max(s, Math.min(s * WAKE.boostMultiplier, WAKE.boostSpeedCap)) : s;
}

/** Cut horizontal speed down to `max`, keeping its direction. */
function limitSpeed(a: Actor, max: number): void {
  const s = hlength(a.vel);
  if (s <= max) return;
  a.vel.x *= max / s;
  a.vel.z *= max / s;
}

/** No slide while patching up or shaking off a long fall. */
function canSlide(sim: Sim, a: Actor): boolean {
  return !a.heal && sim.time >= a.move.recoverUntil;
}

/** Ground speed the actor is currently trying to reach. */
export function groundSpeed(sim: Sim, a: Actor, c: Command): number {
  const m = a.move;
  if (a.life === 'downed') return MOVE.downedSpeed;
  let s = !m.crouched && m.sprinting ? sprintSpeedOf(a) : (m.crouched ? MOVE.crouchSpeed : MOVE.runSpeed) * weaponMult(a);
  if (a.ads > 0) s *= 1 - (1 - MOVE.adsMultiplier) * a.ads;
  if (a.heal) s = Math.min(s, USE_SPEED);
  if (a.interaction && (a.interaction.kind === 'revive' || a.interaction.kind === 'station')) s = 0;
  if (c.moveY < -0.1) s *= MOVE.backpedalMultiplier;
  if (sim.time < m.recoverUntil) s *= MOVE.hardLandingSpeedMult;
  if (m.boost && m.boost.until >= sim.time && m.sprinting) {
    s = Math.max(s, Math.min(s * WAKE.boostMultiplier, WAKE.boostSpeedCap));
  }
  return s;
}

// ---------------------------------------------------------------- stance

export function enterSlide(sim: Sim, a: Actor): void {
  const m = a.move;
  m.sliding = true;
  m.crouched = true;
  m.slideTime = 0;
  m.slideDist = 0;
  m.trail = [clone(a.pos)];
  const hs = hlength(a.vel);
  if (m.slideReady && hs >= MOVE.slideEntrySpeed && hs < MOVE.slideEntryCap) {
    const ns = Math.min(hs + MOVE.slideBoost, MOVE.slideEntryCap);
    a.vel.x *= ns / hs;
    a.vel.z *= ns / hs;
  }
  m.slideReady = false;
  m.regainTime = 0;
  sim.emit({ t: 'sound', actor: a.id, kind: 'slide', pos: clone(a.pos), loud: 18 });
}

function endSlide(sim: Sim, a: Actor, stayCrouched: boolean): void {
  const m = a.move;
  m.sliding = false;
  m.slideDist = 0;
  m.crouched = stayCrouched || !canStand(sim, a);
}

function updateStance(sim: Sim, a: Actor, c: Command): void {
  const m = a.move;
  if (a.life === 'downed') {
    m.sliding = false;
    m.crouched = true;
    return;
  }
  const wantCrouch = held(c, Btn.Crouch) || pressed(c, Btn.Crouch);
  if (m.sliding) {
    // Releasing ends the slide, unless there is no room to stand up yet. So does using a consumable.
    if (a.heal) endSlide(sim, a, wantCrouch);
    else if (!wantCrouch && canStand(sim, a)) endSlide(sim, a, false);
    return;
  }
  if (wantCrouch) {
    if (m.grounded && pressed(c, Btn.Crouch) && hlength(a.vel) >= MOVE.slideEntrySpeed && canSlide(sim, a)) {
      enterSlide(sim, a);
      return;
    }
    m.crouched = true;
  } else if (m.crouched && canStand(sim, a)) {
    m.crouched = false;
  }
}

function updateSprint(sim: Sim, a: Actor, c: Command): void {
  const m = a.move;
  const want = held(c, Btn.Sprint) && c.moveY >= MOVE.sprintForwardThreshold;
  const allowed =
    a.life === 'alive' && !m.crouched && !m.sliding && !(held(c, Btn.Ads) && !a.adsLatch) && sim.time >= m.sprintBlockedUntil &&
    !a.heal && !a.interaction && !a.throwState && !a.melee;
  m.sprinting = want && allowed;
  // The next slide impulse is earned back at sprint speed: speed left over from a slide does not count.
  const speed = hlength(a.vel);
  const slowest = sprintSpeedOf(a) * MOVE.slideRegainFraction;
  if (m.sprinting && m.grounded && speed >= slowest && speed <= rideSprintSpeed(sim, a) + MOVE.slideRegainSlack) {
    m.regainTime += DT;
    if (m.regainTime >= MOVE.slideRegainTime) m.slideReady = true;
  } else {
    m.regainTime = 0;
  }
}

// ---------------------------------------------------------------- ground & air

function slidePhysics(sim: Sim, a: Actor, c: Command, wish: Vec3): void {
  const m = a.move;
  m.slideTime += DT;
  let vx = a.vel.x;
  let vz = a.vel.z;
  let speed = Math.hypot(vx, vz);
  const friction = m.slideTime < MOVE.slideEarlyTime ? MOVE.slideEarlyFriction : MOVE.slideLateFriction;
  if (speed > 0) {
    const ns = Math.max(0, speed - friction * DT);
    vx *= ns / speed;
    vz *= ns / speed;
  }
  const n = m.groundNormal;
  const hn = Math.hypot(n.x, n.z);
  if (hn > 0.01) {
    // Gravity along the slope: downhill keeps momentum, uphill bleeds it.
    const acc = MOVE.gravity * n.y * hn * MOVE.slideSlopeScale;
    vx += (n.x / hn) * acc * DT;
    vz += (n.z / hn) * acc * DT;
  }
  if (hlength(wish) > 0.1) {
    const r = rotateToward(vec(vx, 0, vz), wish, MOVE.slideSteerRate * DT);
    vx = r.x;
    vz = r.z;
  }
  speed = Math.hypot(vx, vz);
  if (speed > MOVE.slideMaxSpeed) {
    vx *= MOVE.slideMaxSpeed / speed;
    vz *= MOVE.slideMaxSpeed / speed;
    speed = MOVE.slideMaxSpeed;
  }
  a.vel.x = vx;
  a.vel.z = vz;
  if (speed < MOVE.slideEndSpeed) endSlide(sim, a, held(c, Btn.Crouch));
}

function groundMove(sim: Sim, a: Actor, c: Command, wish: Vec3): void {
  if (a.move.sliding) {
    slidePhysics(sim, a, c, wish);
    return;
  }
  const speed = groundSpeed(sim, a, c);
  const wl = hlength(wish);
  const cur = hlength(a.vel);
  const target = speed * Math.min(1, wl);
  if (cur > speed + 0.25) {
    // Faster than the target (landing with momentum): bleed it gradually.
    let v = vec(a.vel.x, 0, a.vel.z);
    let decel = MOVE.groundDecel;
    if (wl > 0.1 && v.x * wish.x + v.z * wish.z > 0) {
      v = rotateToward(v, wish, MOVE.overspeedSteerRate * DT);
      decel = MOVE.overspeedDecel;
    }
    // A consumable limits movement there and then: carried speed is braked, not coasted.
    if (a.heal) decel = MOVE.groundDecel;
    const ns = Math.max(target, cur - decel * DT);
    const vl = hlength(v);
    a.vel.x = vl > 0 ? (v.x / vl) * ns : 0;
    a.vel.z = vl > 0 ? (v.z / vl) * ns : 0;
    return;
  }
  const tx = wl > 1e-6 ? (wish.x / wl) * target : 0;
  const tz = wl > 1e-6 ? (wish.z / wl) * target : 0;
  const accel = wl > 0.05 ? MOVE.groundAccel : MOVE.groundDecel;
  const dx = tx - a.vel.x;
  const dz = tz - a.vel.z;
  const d = Math.hypot(dx, dz);
  const step = accel * DT;
  if (d <= step) {
    a.vel.x = tx;
    a.vel.z = tz;
  } else {
    a.vel.x += (dx / d) * step;
    a.vel.z += (dz / d) * step;
  }
}

function airMove(a: Actor, wish: Vec3): void {
  const wl = hlength(wish);
  if (wl > 0.05) {
    // Limited air control: can bend the path but never adds speed beyond what you carried.
    const cur = hlength(a.vel);
    let nx = a.vel.x + wish.x * MOVE.airAccel * DT;
    let nz = a.vel.z + wish.z * MOVE.airAccel * DT;
    const max = Math.max(cur, (a.heal ? USE_SPEED : MOVE.airControlSpeed) * wl);
    const s = Math.hypot(nx, nz);
    if (s > max) {
      nx *= max / s;
      nz *= max / s;
    }
    a.vel.x = nx;
    a.vel.z = nz;
  }
  a.vel.y = Math.max(a.vel.y - MOVE.gravity * DT, -MOVE.maxFallSpeed);
}

// ---------------------------------------------------------------- vault, mantle, climb, rebound

interface Ledge {
  y: number;
  face: Vec3;
  normal: Vec3;
}

/** Forward probe for a wall, then a top probe for its ledge. */
export function findLedge(sim: Sim, a: Actor, maxHeight: number): Ledge | null {
  const f = flatForward(a.yaw);
  let wall: Hit | null = null;
  for (const h of [0.3, 0.75, 1.2, 1.7, 2.1]) {
    if (h > maxHeight + 0.1) break;
    const from = vec(a.pos.x, a.pos.y + h, a.pos.z);
    const to = vec(from.x + f.x * (R + MOVE.mantleProbe), from.y, from.z + f.z * (R + MOVE.mantleProbe));
    const tr = sim.world.ray(from, to, Flag.Solid);
    if (tr.brush && tr.fraction < 1 && Math.abs(tr.normal.y) < 0.35 && !(tr.brush.flags & Flag.NoMantle)) {
      wall = tr;
      break;
    }
  }
  if (!wall) return null;
  const n = normalize(vec(wall.normal.x, 0, wall.normal.z));
  const px = wall.point.x - n.x * 0.04;
  const pz = wall.point.z - n.z * 0.04;
  const top = sim.world.ray(vec(px, a.pos.y + maxHeight + 0.05, pz), vec(px, a.pos.y + MOVE.mantleMinHeight - 0.05, pz), Flag.Solid);
  if (top.fraction >= 1 || top.normal.y < 0.7) return null;
  return { y: top.point.y, face: wall.point, normal: n };
}

/** Try to vault over or mantle onto the ledge ahead. */
export function startMantle(sim: Sim, a: Actor, reach: number): boolean {
  const m = a.move;
  if (sim.time < m.mantleBlockedUntil || a.life !== 'alive') return false;
  const ledge = findLedge(sim, a, reach);
  if (!ledge) return false;
  const height = ledge.y - a.pos.y;
  if (height < MOVE.mantleMinHeight || height > reach + 0.02) return false;
  const f = vec(-ledge.normal.x, 0, -ledge.normal.z);

  if (height <= MOVE.vaultMaxHeight) {
    const far = MOVE.vaultMaxDepth + R + 0.15;
    const qx = ledge.face.x + f.x * far;
    const qz = ledge.face.z + f.z * far;
    const down = sim.world.ray(vec(qx, ledge.y + 0.3, qz), vec(qx, a.pos.y - 1.2, qz), Flag.Solid);
    if (down.fraction < 1 && down.normal.y >= 0.7 && down.point.y < ledge.y - 0.35) {
      const landing = vec(qx, down.point.y + 0.01, qz);
      const overA = vec(a.pos.x, ledge.y + 0.05, a.pos.z);
      const overB = vec(qx, ledge.y + 0.05, qz);
      if (clearAt(sim, landing, MOVE.standHeight) && sweepClear(sim, a.pos, overA, MOVE.crouchHeight) &&
          sweepClear(sim, overA, overB, MOVE.crouchHeight)) {
        const speed = Math.max(hlength(a.vel), MOVE.runSpeed);
        beginMantle(a, 'vault', vec(ledge.face.x + f.x * 0.25, ledge.y + 0.1, ledge.face.z + f.z * 0.25), landing,
          MOVE.vaultTime, vec(f.x * speed, 0, f.z * speed), false);
        sim.emit({ t: 'sound', actor: a.id, kind: 'vault', pos: clone(a.pos), loud: 14 });
        return true;
      }
    }
  }

  const dest = vec(ledge.face.x + f.x * (R + 0.1), ledge.y + 0.01, ledge.face.z + f.z * (R + 0.1));
  let endCrouched = false;
  if (!clearAt(sim, dest, MOVE.standHeight)) {
    if (!clearAt(sim, dest, MOVE.crouchHeight)) return false;
    endCrouched = true;
  }
  // Swept landing check: straight up, then over the edge.
  const up = vec(a.pos.x, ledge.y + 0.02, a.pos.z);
  if (!sweepClear(sim, a.pos, up, MOVE.crouchHeight) || !sweepClear(sim, up, dest, MOVE.crouchHeight)) return false;
  const u = clamp((height - MOVE.mantleMinHeight) / (MOVE.mantleMaxHeight - MOVE.mantleMinHeight), 0, 1);
  const duration = MOVE.mantleTimeLow + (MOVE.mantleTimeHigh - MOVE.mantleTimeLow) * u;
  beginMantle(a, 'mantle', vec(a.pos.x, ledge.y + 0.05, a.pos.z), dest, duration, vec(f.x * 2, 0, f.z * 2), endCrouched);
  sim.emit({ t: 'sound', actor: a.id, kind: 'mantle', pos: clone(a.pos), loud: 14 });
  return true;
}

function beginMantle(a: Actor, kind: 'mantle' | 'vault', mid: Vec3, to: Vec3, duration: number, exitVel: Vec3, endCrouched: boolean): void {
  const m = a.move;
  m.mantle = { kind, from: clone(a.pos), mid, to, t: 0, duration, exitVel, endCrouched };
  // Mantling off the ground starts a new airborne sequence here, and spends the edge grace:
  // cancelling in mid-air gives no free jump and no height to climb from.
  if (m.grounded) m.launchY = a.pos.y;
  m.coyote = 0;
  m.sliding = false;
  m.sprinting = false;
  m.grounded = false;
  m.climbTime = 0;
  m.jumpBuffer = 0;
  set(a.vel, 0, 0, 0);
}

function updateMantle(sim: Sim, a: Actor, c: Command): void {
  const m = a.move;
  const mt = m.mantle!;
  // Cancel and drop back down, but only from open air: part-way over a deep box the body is
  // still inside its far corner, and letting go there would wedge it for good.
  if (pressed(c, Btn.Crouch) && clearAt(sim, a.pos, MOVE.crouchHeight)) {
    m.mantle = null;
    m.crouched = !canStand(sim, a);
    m.mantleBlockedUntil = sim.time + 0.45;
    m.grounded = false;
    // Letting go is a drop, not a springboard: no rebound off the ledge just left.
    m.reboundUsed = true;
    const back = normalize(vec(mt.from.x - mt.to.x, 0, mt.from.z - mt.to.z));
    set(a.vel, back.x * 1.5, 0, back.z * 1.5);
    return;
  }
  mt.t += DT;
  const u = clamp(mt.t / mt.duration, 0, 1);
  const split = mt.kind === 'vault' ? 0.5 : 0.6;
  const p = u < split ? lerp(mt.from, mt.mid, Math.sin((u / split) * Math.PI * 0.5)) : lerp(mt.mid, mt.to, (u - split) / (1 - split));
  set(a.vel, (p.x - a.pos.x) / DT, (p.y - a.pos.y) / DT, (p.z - a.pos.z) / DT);
  copy(a.pos, p);
  if (u >= 1) {
    copy(a.pos, mt.to);
    copy(a.vel, mt.exitVel);
    if (a.heal) limitSpeed(a, USE_SPEED);
    m.mantle = null;
    m.crouched = mt.endCrouched || !canStand(sim, a);
    m.grounded = mt.kind === 'mantle';
    m.mantleBlockedUntil = sim.time + 0.15;
    m.launchY = a.pos.y;
    m.reboundUsed = false;
    m.climbUsed = false;
  }
}

/** Holding forward while airborne: grab ledges, or climb a short wall once. */
function airborneAssist(sim: Sim, a: Actor, c: Command): void {
  const m = a.move;
  if (a.life !== 'alive') return;
  const forward = c.moveY > 0.35;
  if (m.climbTime > 0) {
    const f = flatForward(a.yaw);
    const from = vec(a.pos.x, a.pos.y + 1.0, a.pos.z);
    const wall = sim.world.ray(from, vec(from.x + f.x * (R + 0.45), from.y, from.z + f.z * (R + 0.45)), Flag.Solid);
    if (!forward || wall.fraction >= 1) m.climbTime = 0;
    else {
      m.climbTime -= DT;
      a.vel.y = MOVE.climbSpeed;
    }
  }
  if (!forward) return;
  if (startMantle(sim, a, 1.55)) return;
  if (!m.climbUsed && m.climbTime <= 0 && a.vel.y < 2.5) {
    const limit = m.launchY + MOVE.climbMaxHeight - a.pos.y;
    if (limit <= 1.55) return;
    const ledge = findLedge(sim, a, limit);
    if (ledge && ledge.y - a.pos.y > 1.55) {
      m.climbUsed = true;
      m.climbTime = MOVE.climbTime;
      sim.emit({ t: 'sound', actor: a.id, kind: 'climb', pos: clone(a.pos), loud: 10 });
    }
  }
}

function tryRebound(sim: Sim, a: Actor): boolean {
  const m = a.move;
  if (m.reboundUsed) return false;
  const half = bodyHeight(a) / 2;
  const center = vec(a.pos.x, a.pos.y + half, a.pos.z);
  const dirs: Vec3[] = [];
  const hs = hlength(a.vel);
  if (hs > 0.5) dirs.push(vec(a.vel.x / hs, 0, a.vel.z / hs));
  const f = flatForward(a.yaw);
  const r = flatRight(a.yaw);
  dirs.push(f, r, vec(-r.x, 0, -r.z), vec(-f.x, 0, -f.z));
  for (const d of dirs) {
    const to = vec(center.x + d.x * MOVE.reboundRange, center.y, center.z + d.z * MOVE.reboundRange);
    const tr = sim.world.trace(center, to, R, half, Flag.Solid);
    if (tr.brush && tr.fraction < 1 && Math.abs(tr.normal.y) < 0.2 && !(tr.brush.flags & Flag.NoMantle)) {
      const n = tr.normal;
      const vn = a.vel.x * n.x + a.vel.z * n.z;
      a.vel.x = (a.vel.x - n.x * vn) * 0.8 + n.x * MOVE.reboundPush;
      a.vel.z = (a.vel.z - n.z * vn) * 0.8 + n.z * MOVE.reboundPush;
      a.vel.y = MOVE.reboundUp;
      if (a.heal) limitSpeed(a, USE_SPEED);
      m.reboundUsed = true;
      m.jumpBuffer = 0;
      sim.emit({ t: 'sound', actor: a.id, kind: 'rebound', pos: clone(a.pos), loud: 16 });
      return true;
    }
  }
  return false;
}

function tryJump(sim: Sim, a: Actor, c: Command): void {
  const m = a.move;
  if (a.life !== 'alive') return;
  const fresh = pressed(c, Btn.Jump);
  if (m.grounded || m.coyote > 0) {
    if (m.jumpBuffer <= 0) return;
    // A ledge right in front takes priority over hopping.
    if (startMantle(sim, a, MOVE.mantleMaxHeight)) return;
    // No spring in the legs until a long fall is shaken off.
    if (sim.time < m.recoverUntil) return;
    if (!canStand(sim, a)) return;
    const wasSliding = m.sliding;
    a.vel.y = MOVE.jumpSpeed;
    m.grounded = false;
    m.coyote = 0;
    m.jumpBuffer = 0;
    m.launchY = a.pos.y;
    m.sliding = false;
    m.crouched = false;
    if (wasSliding) launchWake(sim, a);
    applyBoostJump(sim, a);
    // Hopping is no way round the limit while using a consumable.
    if (a.heal) limitSpeed(a, USE_SPEED);
    sim.emit({ t: 'sound', actor: a.id, kind: 'jump', pos: clone(a.pos), loud: 14 });
    return;
  }
  if (!fresh) return;
  if (startMantle(sim, a, 1.55)) return;
  tryRebound(sim, a);
}

// ---------------------------------------------------------------- cables

export function cableInReach(sim: Sim, a: Actor): { id: number; t: number; dist: number } | null {
  if (sim.time < a.move.cableBlockedUntil) return null;
  const hand = vec(a.pos.x, a.pos.y + MOVE.cableHang, a.pos.z);
  let best: { id: number; t: number; dist: number } | null = null;
  for (const cable of sim.map.cables) {
    const t = closestSegmentT(cable.a, cable.b, hand);
    const p = lerp(cable.a, cable.b, t);
    const h = hdistance(p, hand);
    const dy = p.y - hand.y;
    if (h <= MOVE.cableAttachRange && dy > -1.0 && dy < 0.9) {
      const d = Math.hypot(h, dy);
      if (!best || d < best.dist) best = { id: cable.id, t, dist: d };
    }
  }
  return best;
}

export function attachCable(sim: Sim, a: Actor, id: number, t: number): boolean {
  const cable = sim.map.cables[id];
  if (!cable || a.life !== 'alive') return false;
  const u = normalize(vec(cable.b.x - cable.a.x, cable.b.y - cable.a.y, cable.b.z - cable.a.z));
  const len = distance(cable.a, cable.b);
  const look = forwardFromAngles(a.yaw, 0);
  // At either end there is only one way to go, whichever way the rider happens to look.
  const dir: 1 | -1 = t * len < MOVE.cableEndZone ? 1 : (1 - t) * len < MOVE.cableEndZone ? -1 : dot(look, u) >= 0 ? 1 : -1;
  const along = dot(a.vel, u) * dir;
  const m = a.move;
  m.cable = { cableId: id, t, dir, speed: Math.max(along, 3) };
  m.coyote = 0; // no edge grace left over for after the ride
  m.sliding = false;
  m.crouched = false;
  m.sprinting = false;
  m.grounded = false;
  m.mantle = null;
  sim.emit({ t: 'sound', actor: a.id, kind: 'cableOn', pos: clone(a.pos), loud: 18 });
  return true;
}

function detachCable(sim: Sim, a: Actor, jump: boolean): void {
  const m = a.move;
  m.cable = null;
  m.grounded = false;
  m.cableBlockedUntil = sim.time + 0.35;
  m.launchY = a.pos.y;
  m.reboundUsed = false;
  m.climbUsed = false;
  if (jump) a.vel.y = Math.max(a.vel.y, 0) + MOVE.cableJumpUp;
  sim.emit({ t: 'sound', actor: a.id, kind: 'cableOff', pos: clone(a.pos), loud: 14 });
}

function updateCable(sim: Sim, a: Actor, c: Command): void {
  const m = a.move;
  const cs = m.cable!;
  const cable = sim.map.cables[cs.cableId]!;
  const len = distance(cable.a, cable.b);
  const u = normalize(vec(cable.b.x - cable.a.x, cable.b.y - cable.a.y, cable.b.z - cable.a.z));
  if (pressed(c, Btn.Jump)) {
    m.jumpBuffer = 0;
    detachCable(sim, a, true);
    return;
  }
  if (pressed(c, Btn.Crouch) || a.life !== 'alive') {
    detachCable(sim, a, false);
    return;
  }
  const target = MOVE.cableSpeed;
  cs.speed += clamp(target - cs.speed, -MOVE.cableAccel * DT * 0.3, MOVE.cableAccel * DT);
  const nt = cs.t + (cs.dir * cs.speed * DT) / len;
  const p = lerp(cable.a, cable.b, clamp(nt, 0, 1));
  const feet = vec(p.x, p.y - MOVE.cableHang, p.z);
  if (!clearAt(sim, feet, MOVE.standHeight)) {
    detachCable(sim, a, false);
    return;
  }
  cs.t = nt;
  set(a.vel, u.x * cs.dir * cs.speed, u.y * cs.dir * cs.speed, u.z * cs.dir * cs.speed);
  copy(a.pos, feet);
  if (nt <= 0 || nt >= 1) detachCable(sim, a, false);
}

function updateForced(sim: Sim, a: Actor): void {
  const m = a.move;
  const f = m.forced!;
  f.t += DT;
  const u = Math.min(1, f.t / f.duration);
  const p = lerp(f.from, f.to, u);
  const h = bodyHeight(a);
  if (!sweepClear(sim, a.pos, p, h)) {
    m.forced = null;
    set(a.vel, 0, 0, 0);
    return;
  }
  set(a.vel, (p.x - a.pos.x) / DT, (p.y - a.pos.y) / DT, (p.z - a.pos.z) / DT);
  copy(a.pos, p);
  if (u >= 1) {
    m.forced = null;
    set(a.vel, 0, 0, 0);
    m.grounded = true;
  }
}

// ---------------------------------------------------------------- collision response

function clipVelocity(v: Vec3, n: Vec3): Vec3 {
  let b = dot(v, n);
  b = b < 0 ? b * 1.001 : b / 1.001;
  return vec(v.x - n.x * b, v.y - n.y * b, v.z - n.z * b);
}

function unstick(sim: Sim, center: Vec3, half: number): boolean {
  const offsets = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]] as const;
  for (const d of [0.01, 0.04, 0.12, 0.25, 0.4]) {
    for (const [x, y, z] of offsets) {
      const p = vec(center.x + x * d, center.y + y * d, center.z + z * d);
      if (!sim.world.overlaps(p, R - 0.005, half - 0.005, Flag.Solid)) {
        copy(center, p);
        return true;
      }
    }
  }
  return false;
}

/** Move the capsule center by vel*DT, sliding along whatever it hits. Mutates both. */
function slideCollide(sim: Sim, center: Vec3, vel: Vec3, half: number): void {
  let time = DT;
  const planes: Vec3[] = [];
  const primal = clone(vel);
  for (let bump = 0; bump < 4 && time > 1e-6; bump++) {
    const end = vec(center.x + vel.x * time, center.y + vel.y * time, center.z + vel.z * time);
    const tr = sim.world.trace(center, end, R, half, Flag.Solid);
    if (tr.startSolid && tr.fraction <= 0) {
      if (!unstick(sim, center, half)) {
        set(vel, 0, 0, 0);
        return;
      }
      continue;
    }
    if (tr.fraction > 0) copy(center, tr.point);
    if (tr.fraction >= 1) return;
    time -= time * tr.fraction;
    planes.push(clone(tr.normal));
    let resolved = false;
    for (let i = 0; i < planes.length; i++) {
      const v = clipVelocity(vel, planes[i]!);
      if (planes.every((p, j) => j === i || dot(v, p) >= -1e-4)) {
        copy(vel, v);
        resolved = true;
        break;
      }
    }
    if (!resolved) {
      if (planes.length === 2) {
        const d = normalize(cross(planes[0]!, planes[1]!));
        const s = dot(d, vel);
        set(vel, d.x * s, d.y * s, d.z * s);
      } else {
        set(vel, 0, 0, 0);
        return;
      }
    }
    if (dot(vel, primal) <= 0 && hlength(primal) > 0.1) {
      vel.x = 0;
      vel.z = 0;
      return;
    }
  }
}

/** Ground movement that can also step up small ledges and stairs. */
function stepSlide(sim: Sim, center: Vec3, vel: Vec3, half: number): void {
  const start = clone(center);
  const startVel = clone(vel);
  slideCollide(sim, center, vel, half);
  const up = vec(start.x, start.y + MOVE.stepHeight, start.z);
  const upTr = sim.world.trace(start, up, R, half, Flag.Solid);
  if (upTr.startSolid) return;
  const upPos = upTr.fraction < 1 ? upTr.point : up;
  const stepVel = vec(startVel.x, 0, startVel.z);
  const c2 = clone(upPos);
  slideCollide(sim, c2, stepVel, half);
  const downEnd = vec(c2.x, c2.y - (upPos.y - start.y) - MOVE.groundSnap, c2.z);
  const dn = sim.world.trace(c2, downEnd, R, half, Flag.Solid);
  if (dn.startSolid || dn.fraction >= 1 || dn.normal.y < MOVE.walkableNormalY) return;
  c2.y += (downEnd.y - c2.y) * dn.fraction;
  if (hdistance(start, c2) > hdistance(start, center) + 0.001) {
    copy(center, c2);
    vel.x = stepVel.x;
    vel.z = stepVel.z;
  }
}

function moveAndCollide(sim: Sim, a: Actor): void {
  const m = a.move;
  const half = bodyHeight(a) / 2;
  const center = vec(a.pos.x, a.pos.y + half, a.pos.z);
  if (m.grounded) {
    const n = m.groundNormal;
    a.vel.y = n.y > 0.1 ? -(n.x * a.vel.x + n.z * a.vel.z) / n.y : 0;
    stepSlide(sim, center, a.vel, half);
  } else {
    slideCollide(sim, center, a.vel, half);
  }
  set(a.pos, center.x, center.y - half, center.z);
}

function findGround(sim: Sim, a: Actor, wasGrounded: boolean): void {
  const m = a.move;
  if (!wasGrounded && a.vel.y > 0.8) {
    m.grounded = false;
    return;
  }
  const half = bodyHeight(a) / 2;
  const center = vec(a.pos.x, a.pos.y + half, a.pos.z);
  const snap = wasGrounded ? MOVE.groundSnap : 0.04;
  const tr = sim.world.trace(center, vec(center.x, center.y - snap, center.z), R, half, Flag.Solid);
  if (!tr.startSolid && tr.fraction < 1 && tr.normal.y >= MOVE.walkableNormalY) {
    a.pos.y -= snap * tr.fraction;
    m.grounded = true;
    copy(m.groundNormal, tr.normal);
  } else {
    m.grounded = false;
  }
}

function onLand(sim: Sim, a: Actor, c: Command, fallSpeed: number): void {
  const m = a.move;
  if (fallSpeed > MOVE.hardLandingSpeed) {
    m.recoverUntil = sim.time + MOVE.hardLandingRecovery;
    // The fall takes the momentum with it. Only velocity changes: the view is left alone.
    a.vel.x *= MOVE.hardLandingSpeedMult;
    a.vel.z *= MOVE.hardLandingSpeedMult;
  } else if (m.airTime >= MOVE.landingScrubAirTime) {
    // Touching down scrubs off some of the speed above a sprint: a slide-jump keeps all of it
    // in the air, but hop after hop cannot carry it on for ever.
    limitSpeed(a, Math.max(rideSprintSpeed(sim, a), hlength(a.vel) - MOVE.landingScrub));
  }
  sim.emit({ t: 'sound', actor: a.id, kind: 'land', pos: clone(a.pos), loud: fallSpeed > 8 ? 26 : 14 });
  m.reboundUsed = false;
  m.climbUsed = false;
  m.climbTime = 0;
  if (m.boostJumpFrom) {
    if (a.pos.y < m.boostJumpFrom.y - 1.4) {
      sim.metrics.wakeMissedJumps++;
      sim.emit({ t: 'wakeMiss', actor: a.id });
    }
    m.boostJumpFrom = null;
  }
  if (held(c, Btn.Crouch) && hlength(a.vel) >= MOVE.slideEntrySpeed && a.life === 'alive' && canSlide(sim, a)) enterSlide(sim, a);
}

function recoverOutOfBounds(sim: Sim, a: Actor): void {
  const m = a.move;
  if (m.boostJumpFrom) {
    sim.metrics.wakeMissedJumps++;
    m.boostJumpFrom = null;
  }
  copy(a.pos, m.lastSafePos);
  copy(a.prevPos, m.lastSafePos);
  set(a.vel, 0, 0, 0);
  m.mantle = null;
  m.cable = null;
  m.forced = null;
  m.sliding = false;
  m.grounded = true;
  sim.damage({ victim: a.id, attacker: null, amount: MOVE.outOfBoundsDamage, source: 'bounds', part: 'body', pos: clone(a.pos), from: null });
  sim.emit({ t: 'recovered', actor: a.id, pos: clone(a.pos) });
}

/** Bookkeeping after any kind of motion. */
function finishMovement(sim: Sim, a: Actor): void {
  const m = a.move;
  const disp = hdistance(a.prevPos, a.pos);
  if (m.sliding && m.grounded) {
    m.slideDist = hlength(a.vel) >= WAKE.armSpeed ? m.slideDist + disp : 0;
    const last = m.trail[m.trail.length - 1];
    if (!last || distance(last, a.pos) >= 0.5) {
      m.trail.push(clone(a.pos));
      if (m.trail.length > 12) m.trail.shift();
    }
  } else if (!m.sliding) {
    m.slideDist = 0;
  }
  if (m.grounded && !m.sliding && a.life === 'alive' && disp > 0.001) {
    m.strideDist += disp;
    const stride = m.sprinting ? MOVE.footstepSprintStride : MOVE.footstepRunStride;
    if (m.strideDist >= stride) {
      m.strideDist = 0;
      let loud = m.crouched ? 4 : m.sprinting ? 24 : 14;
      if (a.ads > 0.5) loud *= 0.6;
      sim.emit({ t: 'footstep', actor: a.id, pos: clone(a.pos), loud });
    }
  }
  const eye = a.life === 'downed' ? MOVE.eyeDowned : m.sliding ? MOVE.eyeSlide : m.crouched ? MOVE.eyeCrouch : MOVE.eyeStand;
  m.eyeHeight += (eye - m.eyeHeight) * Math.min(1, DT * MOVE.eyeSmoothing);

  const b = sim.map.bounds;
  if (a.pos.y < sim.map.killY || a.pos.x < b.min.x - 2 || a.pos.x > b.max.x + 2 || a.pos.z < b.min.z - 2 || a.pos.z > b.max.z + 2) {
    recoverOutOfBounds(sim, a);
    return;
  }
  m.safeTimer -= DT;
  if (m.safeTimer <= 0 && m.grounded && !m.sliding) {
    m.safeTimer = MOVE.safePosInterval;
    const solidAround = [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].every(
      ([dx, dz]) => sim.world.groundAt(a.pos.x + dx!, a.pos.y + 0.45, a.pos.z + dz!, 0.9) !== null,
    );
    if (solidAround) copy(m.lastSafePos, a.pos);
  }
}

// ---------------------------------------------------------------- entry point

export function updateMovement(sim: Sim, a: Actor, c: Command): void {
  const m = a.move;
  if (a.life === 'out') {
    set(a.vel, 0, 0, 0);
    return;
  }
  if (a.dive) return; // The trios mode moves divers.
  if (pressed(c, Btn.Jump)) m.jumpBuffer = MOVE.jumpBufferTime;
  else if (m.jumpBuffer > 0) m.jumpBuffer -= DT;

  if (m.forced) {
    updateForced(sim, a);
    finishMovement(sim, a);
    return;
  }
  if (m.mantle) {
    updateMantle(sim, a, c);
    finishMovement(sim, a);
    return;
  }
  if (m.cable) {
    updateCable(sim, a, c);
    finishMovement(sim, a);
    return;
  }

  updateStance(sim, a, c);
  updateSprint(sim, a, c);
  const wish = wishDirection(a, c);
  if (m.jumpBuffer > 0 || pressed(c, Btn.Jump)) tryJump(sim, a, c);
  if (!m.mantle) {
    if (m.grounded) groundMove(sim, a, c, wish);
    else {
      airMove(a, wish);
      airborneAssist(sim, a, c);
    }
  }
  if (m.mantle) {
    finishMovement(sim, a);
    return;
  }
  const wasGrounded = m.grounded;
  const fallSpeed = -a.vel.y;
  moveAndCollide(sim, a);
  findGround(sim, a, wasGrounded);
  if (!wasGrounded && m.grounded) onLand(sim, a, c, fallSpeed);
  if (m.grounded) {
    m.coyote = MOVE.coyoteTime;
    m.airTime = 0;
    a.vel.y = 0;
  } else {
    m.coyote -= DT;
    m.airTime += DT;
    if (wasGrounded) m.launchY = a.pos.y;
    if (m.sliding && m.coyote <= 0) {
      m.sliding = false;
      m.crouched = held(c, Btn.Crouch) || !canStand(sim, a);
    }
  }
  finishMovement(sim, a);
}

/** Keep bodies from stacking inside each other. */
export function separateActors(sim: Sim): void {
  const list = sim.actors.filter((a) => a.life !== 'out' && !a.dive && !a.move.cable && !a.move.mantle);
  const min = MOVE.separationRadius;
  for (let i = 0; i < list.length; i++) {
    const a = list[i]!;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j]!;
      let dx = b.pos.x - a.pos.x;
      let dz = b.pos.z - a.pos.z;
      if (Math.abs(dx) >= min || Math.abs(dz) >= min || Math.abs(b.pos.y - a.pos.y) > 1.2) continue;
      let d = Math.hypot(dx, dz);
      if (d >= min) continue;
      if (d < 1e-4) {
        dx = (a.id % 2 === 0 ? 1 : -1) * 0.01;
        dz = 0.005;
        d = Math.hypot(dx, dz);
      }
      const push = ((min - d) / 2) * 0.5;
      const nx = dx / d;
      const nz = dz / d;
      nudge(sim, a, -nx * push, -nz * push);
      nudge(sim, b, nx * push, nz * push);
    }
  }
}

function nudge(sim: Sim, a: Actor, dx: number, dz: number): void {
  const half = bodyHeight(a) / 2;
  const c = vec(a.pos.x, a.pos.y + half + 0.02, a.pos.z);
  const tr = sim.world.trace(c, vec(c.x + dx, c.y, c.z + dz), R, half, Flag.Solid);
  if (tr.startSolid) return;
  a.pos.x += dx * tr.fraction;
  a.pos.z += dz * tr.fraction;
}

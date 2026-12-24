/**
 * Weapon handling: ADS, swapping, holstering, reloading, firing cadence with fractional
 * accumulation, spread and recoil, melee, throwables and consumable use.
 *
 * Reload cancel table:
 *   keeps progress:  run, sprint, slide, jump, crouch, cable, mantle, ADS, being shot
 *   cancels (no ammo moves): swap, holster, fire with rounds left, melee, throw, ability cast,
 *                            consumable use, starting a revive or channel, being downed
 */
import { DT } from '../../config/game';
import { CONSUMABLES, FRAG, CLOUD, MELEE, MOVE, VITALS } from '../../config/tuning';
import type { ConsumableKind } from '../../config/tuning';
import { shotInterval, WEAPONS } from '../../config/weapons';
import type { WeaponDef } from '../../config/weapons';
import type { Vec3 } from '../../core/math';
import { addS, approach, clamp, clone, cross, DEG, distance, dot, flatForward, flatRight, forwardFromAngles, hdistance, hlength, normalize, sub, vec } from '../../core/math';
import { Flag } from '../../world/brush';
import { eyePos, magazineSize } from '../actor';
import { adsTimeFor } from '../items/inventory';
import { Btn, held, pressed } from '../commands';
import type { Command, CommandAction } from '../commands';
import type { Sim } from '../sim';
import type { Actor, WeaponState } from '../types';
import { chestPos, rayActor } from './hitbox';
import { releasePoint } from './throwables';

const SEMI_BUFFER = 0.09;

/** A consumable in use also remembers whether Sprint was being held without pushing forward. */
type HealUse = NonNullable<Actor['heal']> & { sprintWaiting?: boolean };

/** Ring pattern for the scattergun, in units of the weapon's pellet spread. */
const PELLET_PATTERN: [number, number][] = [
  [0, 0], [1, 0], [0.62, 0.78], [-0.22, 0.97], [-0.9, 0.43], [-0.9, -0.43], [-0.22, -0.97], [0.62, -0.78],
];

export function activeWeapon(a: Actor): WeaponState | null {
  return a.weapons[a.active] ?? null;
}

function channeling(a: Actor): boolean {
  return a.interaction !== null && (a.interaction.kind === 'revive' || a.interaction.kind === 'station');
}

export function cancelReload(sim: Sim, a: Actor): void {
  if (!a.reload) return;
  a.reload = null;
  sim.emit({ t: 'reload', actor: a.id, phase: 'cancel' });
}

export function cancelHeal(sim: Sim, a: Actor): void {
  if (!a.heal) return;
  sim.emit({ t: 'heal', actor: a.id, kind: a.heal.kind, phase: 'cancel', pos: clone(a.pos) });
  a.heal = null;
}

export function startReload(sim: Sim, a: Actor): boolean {
  const w = activeWeapon(a);
  if (!w || a.holstered || a.reload || a.melee || a.throwState || channeling(a)) return false;
  const def = WEAPONS[w.id];
  if (w.ammo >= magazineSize(w) || a.ammo[def.ammo] <= 0) return false;
  cancelHeal(sim, a);
  a.triggerBuffer = 0; // Reloading supersedes a click still waiting to fire.
  const empty = w.ammo === 0;
  const dur = (empty ? def.reloadEmpty : def.reload) * (w.att.handling === 'grip' ? 0.85 : 1);
  a.reload = { slot: a.active, start: sim.time, end: sim.time + dur, empty };
  sim.emit({ t: 'reload', actor: a.id, phase: 'start' });
  return true;
}

function finishReload(sim: Sim, a: Actor): void {
  const r = a.reload!;
  if (sim.time + 1e-6 < r.end) return;
  const w = a.weapons[r.slot];
  a.reload = null;
  if (!w) return;
  const def = WEAPONS[w.id];
  const n = Math.min(magazineSize(w) - w.ammo, a.ammo[def.ammo]);
  if (n <= 0) return;
  w.ammo += n;
  a.ammo[def.ammo] -= n;
  sim.emit({ t: 'reload', actor: a.id, phase: 'done' });
}

export function switchWeapon(sim: Sim, a: Actor, slot: number): void {
  const w = a.weapons[slot];
  if (!w || (slot === a.active && !a.holstered)) return;
  cancelReload(sim, a);
  cancelHeal(sim, a);
  a.active = slot;
  a.holstered = false;
  a.ads = 0;
  a.triggerBuffer = 0;
  a.readyAt = sim.time + WEAPONS[w.id].drawTime * (w.att.handling === 'grip' ? 0.85 : 1);
  sim.emit({ t: 'swap', actor: a.id, slot });
}

function setHolstered(sim: Sim, a: Actor, on: boolean): void {
  if (a.holstered === on) return;
  a.holstered = on;
  cancelReload(sim, a);
  a.ads = 0;
  if (on) a.triggerBuffer = 0; // A click still waiting to fire must not draw the gun again.
  const w = activeWeapon(a);
  if (!on && w) a.readyAt = sim.time + WEAPONS[w.id].drawTime;
  sim.emit({ t: 'sound', actor: a.id, kind: on ? 'holster' : 'draw', pos: clone(a.pos), loud: 6 });
}

/** The most useful consumable right now, or null. */
export function bestConsumable(a: Actor): ConsumableKind | null {
  const shieldGap = a.maxShield - a.shield;
  if (shieldGap > 40 && a.items.pack > 0) return 'pack';
  if (a.health < VITALS.health - 30 && a.items.dressing > 0) return 'dressing';
  if (shieldGap > 0 && a.items.cell > 0) return 'cell';
  if (shieldGap > 0 && a.items.pack > 0) return 'pack';
  if (a.health < VITALS.health && a.items.dressing > 0) return 'dressing';
  return null;
}

export function useConsumable(sim: Sim, a: Actor, kind: ConsumableKind): boolean {
  if (a.life !== 'alive' || a.items[kind] <= 0 || channeling(a) || a.move.mantle) return false;
  const c = CONSUMABLES[kind];
  const useful = (c.shield > 0 && a.shield < a.maxShield) || (c.health > 0 && a.health < VITALS.health);
  if (!useful) return false;
  if (a.heal?.kind === kind) return true;
  cancelReload(sim, a);
  cancelHeal(sim, a);
  a.ability.preview = null;
  a.triggerBuffer = 0;
  a.heal = { kind, start: sim.time, end: sim.time + c.time };
  a.move.sprinting = false;
  sim.emit({ t: 'heal', actor: a.id, kind, phase: 'start', pos: clone(a.pos) });
  return true;
}

export function handleCombatAction(sim: Sim, a: Actor, action: CommandAction): void {
  if (a.life !== 'alive') return;
  if (action.type === 'heal') useConsumable(sim, a, action.kind);
  else if (action.type === 'throwable') a.throwable = action.kind;
  else if (action.type === 'cancel') {
    if (a.ability.preview) a.ability.preview = null;
    else cancelHeal(sim, a);
  }
}

function recover(a: Actor): void {
  for (const w of a.weapons) if (w) w.bloom = Math.max(0, w.bloom - WEAPONS[w.id].bloomDecay * DT);
  if (a.recoilHold > 0) {
    a.recoilHold -= DT;
    return;
  }
  const w = activeWeapon(a);
  const rate = (w ? WEAPONS[w.id].recoilRecover : 8) * DEG * DT;
  a.recoilPitch = approach(a.recoilPitch, 0, rate);
  a.recoilYaw = approach(a.recoilYaw, 0, rate);
}

export function currentSpread(a: Actor, def: WeaponDef, w: WeaponState): number {
  const m = a.move;
  let s = def.hipSpread + (def.adsSpread - def.hipSpread) * a.ads;
  s += def.moveSpread * clamp(hlength(a.vel) / MOVE.sprintSpeed, 0, 1.2) * (1 - 0.6 * a.ads);
  if (!m.grounded && !m.cable) s += def.airSpread * (1 - 0.4 * a.ads);
  if (m.crouched && !m.sliding && m.grounded) s *= def.crouchSpreadMult;
  s += w.bloom * (1 - 0.5 * a.ads);
  if (w.att.handling === 'grip') s *= 0.85;
  return s;
}

function muzzleOffset(a: Actor, forward: Vec3, right: Vec3, up: Vec3, eye: Vec3): Vec3 {
  const r = 0.2 * (1 - a.ads);
  const d = 0.16 - 0.09 * a.ads;
  return vec(
    eye.x + forward.x * 0.55 + right.x * r - up.x * d,
    eye.y + forward.y * 0.55 + right.y * r - up.y * d,
    eye.z + forward.z * 0.55 + right.z * r - up.z * d,
  );
}

function offsetDir(forward: Vec3, right: Vec3, up: Vec3, yawOff: number, pitchOff: number): Vec3 {
  const tx = Math.tan(yawOff);
  const ty = Math.tan(pitchOff);
  return normalize(vec(forward.x + right.x * tx + up.x * ty, forward.y + right.y * tx + up.y * ty, forward.z + right.z * tx + up.z * ty));
}

function shoot(sim: Sim, a: Actor, w: WeaponState): void {
  const def = WEAPONS[w.id];
  w.ammo--;
  a.stats.shots++;
  a.lastShotAt = sim.time;
  const eye = eyePos(a);
  const yaw = a.yaw + a.recoilYaw;
  const pitch = clamp(a.pitch + a.recoilPitch, -1.55, 1.55);
  const forward = forwardFromAngles(yaw, pitch);
  const right = flatRight(yaw);
  const up = cross(right, forward);
  const muzzle = muzzleOffset(a, forward, right, up, eye);
  const blocked = sim.world.ray(eye, muzzle, Flag.Shot);
  const spread = currentSpread(a, def, w) * DEG;
  const rng = sim.rng.combat;
  const shotId = sim.id();
  const enemies = sim.actors.filter((o) => o.id !== a.id && o.life !== 'out' && (o.squad !== a.squad || sim.options.friendlyFire));
  for (let p = 0; p < def.pellets; p++) {
    const radius = Math.sqrt(rng.next()) * spread;
    const angle = rng.next() * Math.PI * 2;
    let yo = Math.cos(angle) * radius;
    let po = Math.sin(angle) * radius;
    if (def.pellets > 1) {
      const scale = def.pelletSpread * DEG * (a.ads > 0.5 ? 0.8 : 1);
      const [px, py] = PELLET_PATTERN[p % PELLET_PATTERN.length]!;
      yo += px * scale;
      po += py * scale;
    }
    const dir = offsetDir(forward, right, up, yo, po);
    if (blocked.fraction < 1) {
      // The muzzle is inside or behind cover, so the round strikes the cover.
      sim.emit({ t: 'impact', pos: blocked.point, normal: blocked.normal, mat: blocked.brush?.mat ?? 'steel' });
      continue;
    }
    // Aim from the camera, then fly from the muzzle so nearby railings can intercept.
    const hit = sim.world.ray(eye, addS(eye, dir, def.range), Flag.Shot);
    let aimT = hit.fraction * def.range;
    for (const o of enemies) {
      const r = rayActor(eye, dir, aimT, o, sim.world);
      if (r) aimT = r.t;
    }
    const aim = addS(eye, dir, Math.max(aimT, 0.05));
    // Converge on what the camera sees unless that point is behind or beside the muzzle.
    const toAim = sub(aim, muzzle);
    const v = dot(toAim, forward) > 0.12 ? normalize(toAim) : dir;
    sim.projectiles.push({
      id: sim.id(), owner: a.id, squad: a.squad, weapon: w.id, pos: clone(muzzle), prev: clone(muzzle),
      vel: vec(v.x * def.speed, v.y * def.speed, v.z * def.speed), travelled: 0, age: 0, shotId,
    });
  }
  const adsScale = 1 - 0.3 * a.ads;
  const crouchScale = a.move.crouched ? 0.8 : 1;
  const grip = w.att.handling === 'grip' ? 0.82 : 1;
  a.recoilPitch += def.recoilPitch * DEG * adsScale * crouchScale * grip;
  a.recoilYaw += (def.recoilYawBias + (rng.next() * 2 - 1) * def.recoilYaw) * DEG * adsScale * grip;
  a.recoilHold = def.recoilDelay;
  w.bloom = Math.min(def.bloomMax, w.bloom + def.bloomPerShot);
  sim.emit({ t: 'shot', actor: a.id, weapon: w.id, pos: muzzle, dir: forward });
}

function updateFire(sim: Sim, a: Actor, c: Command): void {
  const w = activeWeapon(a);
  if (!w) return;
  const def = WEAPONS[w.id];
  const firePressed = pressed(c, Btn.Fire) && !a.fireLatch;
  const fireHeld = held(c, Btn.Fire) && !a.fireLatch;
  if (firePressed) a.triggerBuffer = sim.time + SEMI_BUFFER;
  // A press is owed one round until its buffer runs out; only automatics repeat while held.
  const owed = a.triggerBuffer >= sim.time - 1e-9;
  if (!owed && !(def.auto && fireHeld)) return;
  if (a.ability.preview || a.move.mantle || channeling(a) || a.throwState || a.melee) return;
  if (a.holstered) {
    setHolstered(sim, a, false);
    return;
  }
  cancelHeal(sim, a);
  const m = a.move;
  m.sprintBlockedUntil = sim.time + MOVE.sprintAfterFireDelay;
  if (m.sprinting) {
    m.sprinting = false;
    a.readyAt = Math.max(a.readyAt, sim.time + def.sprintToFire);
    // The press that broke the sprint waits for the gun to come up, however short the click was.
    if (owed) a.triggerBuffer = Math.max(a.readyAt, w.nextShotAt) + SEMI_BUFFER;
  }
  if (sim.time + 1e-6 < a.readyAt || sim.time + 1e-6 < w.nextShotAt) return;
  if (w.ammo <= 0) {
    // One click per pull, and one when held automatic fire first finds the magazine dry.
    if (owed || sim.time - w.nextShotAt < DT) sim.emit({ t: 'dryFire', actor: a.id });
    startReload(sim, a);
    a.triggerBuffer = 0;
    return;
  }
  if (a.reload) cancelReload(sim, a);
  shoot(sim, a, w);
  a.triggerBuffer = 0;
  // Carry the fractional remainder so tick rounding never slows the fire rate.
  if (w.nextShotAt < sim.time - DT - 1e-6) w.nextShotAt = sim.time;
  w.nextShotAt += shotInterval(def);
}

/**
 * A swing reaches what is in front of you, with nothing solid between. Anything closer than 0.8 m,
 * or within `underfoot` metres across the floor, counts whichever way you face.
 */
function swingReaches(sim: Sim, eye: Vec3, forward: Vec3, point: Vec3, underfoot = 0): boolean {
  const to = normalize(vec(point.x - eye.x, 0, point.z - eye.z));
  const beside = to.x * forward.x + to.z * forward.z < Math.cos(MELEE.arc);
  if (beside && distance(eye, point) > 0.8 && hdistance(eye, point) > underfoot) return false;
  return sim.world.lineClear(eye, point, Flag.Shot);
}

function meleeStrike(sim: Sim, a: Actor): void {
  const eye = eyePos(a);
  const f = flatForward(a.yaw);
  let best: Actor | null = null;
  let bestD = Infinity;
  for (const o of sim.actors) {
    if (o.id === a.id || o.life === 'out' || (o.squad === a.squad && !sim.options.friendlyFire)) continue;
    const c = chestPos(o);
    const d = distance(eye, c);
    if (d > MELEE.range + 0.35 || d >= bestD) continue;
    if (!swingReaches(sim, eye, f, c)) continue;
    best = o;
    bestD = d;
  }
  if (best) {
    sim.damage({ victim: best.id, attacker: a.id, amount: MELEE.damage, source: 'melee', part: 'body', pos: chestPos(best), from: clone(a.pos) });
    sim.emit({ t: 'impact', pos: chestPos(best), normal: vec(-f.x, 0, -f.z), mat: 'body' });
    return;
  }
  for (const d of sim.devices) {
    if (d.squad === a.squad || distance(eye, d.pos) > MELEE.range) continue;
    // Aim just above the device, so one standing on the floor is not hidden by the floor itself.
    if (!swingReaches(sim, eye, f, vec(d.pos.x, d.pos.y + 0.05, d.pos.z), 0.4)) continue;
    d.hp -= MELEE.damage;
    sim.emit({ t: 'device', device: d.id, kind: d.kind, phase: d.hp <= 0 ? 'destroyed' : 'hit', pos: clone(d.pos), squad: d.squad });
    return;
  }
  for (const door of sim.doors) {
    const def = sim.map.doors[door.id]!;
    if (door.broken || door.open) continue;
    const c = vec(def.center.x, def.center.y + 1, def.center.z);
    if (distance(eye, c) > MELEE.range + 0.6) continue;
    const to = normalize(vec(c.x - eye.x, 0, c.z - eye.z));
    if (to.x * f.x + to.z * f.z < 0.5) continue;
    door.hp -= 45;
    sim.emit({ t: 'impact', pos: c, normal: vec(-f.x, 0, -f.z), mat: 'teal' });
    if (door.hp <= 0) sim.setDoor(door.id, true, true);
    return;
  }
}

function releaseThrow(sim: Sim, a: Actor, kind: 'frag' | 'cloud'): void {
  const dir = forwardFromAngles(a.yaw, clamp(a.pitch + (kind === 'frag' ? FRAG.upBias : 0.15), -1.5, 1.5));
  const speed = kind === 'frag' ? FRAG.speed : CLOUD.speed;
  sim.throwables.push({
    id: sim.id(), kind, owner: a.id, squad: a.squad, pos: releasePoint(sim, a, dir),
    vel: vec(dir.x * speed + a.vel.x * 0.4, dir.y * speed, dir.z * speed + a.vel.z * 0.4),
    fuseAt: sim.time + (kind === 'frag' ? FRAG.fuse : CLOUD.deployDelay), resting: false,
  });
  sim.emit({ t: 'throw', actor: a.id, kind });
}

export function updateCombat(sim: Sim, a: Actor, c: Command): void {
  if (!held(c, Btn.Ads) || (c.released & Btn.Ads) !== 0) a.adsLatch = false;
  if (!held(c, Btn.Fire) || (c.released & Btn.Fire) !== 0) a.fireLatch = false;
  if (a.life !== 'alive') {
    a.reload = null;
    a.heal = null;
    a.throwState = null;
    a.melee = null;
    a.ads = 0;
    return;
  }
  recover(a);
  if (a.dive) return;
  if (channeling(a)) cancelReload(sim, a);

  if (pressed(c, Btn.Holster)) setHolstered(sim, a, !a.holstered);
  if (pressed(c, Btn.Slot1)) switchWeapon(sim, a, 0);
  if (pressed(c, Btn.Slot2)) switchWeapon(sim, a, 1);
  if (pressed(c, Btn.Swap)) switchWeapon(sim, a, a.holstered ? a.active : 1 - a.active);
  if (pressed(c, Btn.Ads) && a.holstered && !a.ability.preview) setHolstered(sim, a, false);

  if (pressed(c, Btn.Heal)) {
    if (a.heal) cancelHeal(sim, a);
    else {
      const k = bestConsumable(a);
      if (k) useConsumable(sim, a, k);
    }
  }
  // Sprinting interrupts consumables: a fresh sprint press on the move, or pushing forward with
  // Sprint already held. (Auto-sprint only holds the button while moving, so it never does this.)
  if (a.heal) {
    const h = a.heal as HealUse;
    const forward = c.moveY >= MOVE.sprintForwardThreshold;
    if (forward && (pressed(c, Btn.Sprint) || (held(c, Btn.Sprint) && h.sprintWaiting === true))) cancelHeal(sim, a);
    else h.sprintWaiting = held(c, Btn.Sprint) && !forward;
  }

  // Aimed throwables: arm, then a fresh fire press commits; ADS cancels. Not while mantling.
  if (pressed(c, Btn.Throw) && !channeling(a) && !a.throwState && !a.move.mantle) {
    if (a.ability.preview === 'throwable') a.ability.preview = null;
    else if ((a.throwable === 'frag' ? a.frags : a.clouds) > 0) {
      a.ability.preview = 'throwable';
      cancelHeal(sim, a);
      setHolstered(sim, a, false); // A holstered gun comes back with its full draw time.
    } else if ((a.throwable === 'frag' ? a.clouds : a.frags) > 0) {
      a.throwable = a.throwable === 'frag' ? 'cloud' : 'frag';
      a.ability.preview = 'throwable';
    }
  }
  if (a.ability.preview === 'throwable') {
    if (pressed(c, Btn.Ads)) {
      a.ability.preview = null;
      a.adsLatch = true;
    } else if (pressed(c, Btn.Fire) && !a.fireLatch && !a.move.mantle) {
      const kind = a.throwable;
      a.ability.preview = null;
      a.fireLatch = true;
      a.triggerBuffer = 0;
      cancelReload(sim, a);
      if (kind === 'frag') a.frags--;
      else a.clouds--;
      a.throwState = { kind, start: sim.time };
    }
  }
  if (a.throwState) {
    const t = sim.time - a.throwState.start;
    const dur = a.throwState.kind === 'frag' ? FRAG.throwTime : CLOUD.throwTime;
    const release = dur * 0.55;
    if (a.move.mantle) a.throwState.start += DT; // Both hands are on the ledge: the throw waits.
    else if (channeling(a) && t - DT < release) {
      // A revive started before the release: the grenade goes back on the belt.
      if (a.throwState.kind === 'frag') a.frags++;
      else a.clouds++;
      a.throwState = null;
    } else {
      if (t >= release && t - DT < release) releaseThrow(sim, a, a.throwState.kind);
      if (t >= dur) a.throwState = null;
    }
  }

  if (pressed(c, Btn.Melee) && sim.time >= a.meleeReadyAt && !channeling(a) && !a.throwState && !a.move.mantle) {
    cancelReload(sim, a);
    cancelHeal(sim, a);
    a.ability.preview = null;
    a.melee = { startedAt: sim.time, done: false };
    a.meleeReadyAt = sim.time + MELEE.cooldown;
    a.move.sprinting = false;
    sim.emit({ t: 'sound', actor: a.id, kind: 'melee', pos: clone(a.pos), loud: 8 });
  }
  if (a.melee) {
    const t = sim.time - a.melee.startedAt;
    if (!a.melee.done && t >= MELEE.windup) {
      a.melee.done = true;
      meleeStrike(sim, a);
    }
    if (t >= MELEE.cooldown * 0.8) a.melee = null;
  }

  const w = activeWeapon(a);
  const wantAds =
    held(c, Btn.Ads) && !a.adsLatch && !a.holstered && !a.move.mantle && !channeling(a) && !a.heal && !a.melee &&
    !a.throwState && !a.ability.preview && w !== null;
  const adsTime = w ? adsTimeFor(w) : 0.2;
  a.ads = approach(a.ads, wantAds ? 1 : 0, DT / adsTime);
  if (!w) return;

  if (pressed(c, Btn.Reload)) startReload(sim, a);
  if (a.reload) finishReload(sim, a);
  updateFire(sim, a, c);
}

/**
 * Range rules: the timed intake course, moving targets at 5/25/70 m, weapon racks, recharge and
 * drain stations, the wake lane with its demonstrator teammate, and instant reset. Everything goes
 * through the normal simulation rules; the only privileges are moving the practice targets along
 * their rails and putting people back on their feet.
 */
import { DT } from '../../config/game';
import { VITALS, WAKE } from '../../config/tuning';
import { SPECIALIST_IDS } from '../../config/specialists';
import type { WeaponId } from '../../config/weapons';
import { WEAPONS } from '../../config/weapons';
import type { Vec3 } from '../../core/math';
import { approach, clamp, copy, set, wrapAngle } from '../../core/math';
import {
  COURSE, DEMO, DRAIN_PAD, INTERACT_REACH, LANE, LANE_AREA, PAD, PIPE, RACKS, RAMP, RANGE_AREA, SPAWN, STATION,
  TARGETS, TERMINAL, YARD, inRect,
} from '../../maps/range/layout';
import type { TargetSpec } from '../../maps/range/layout';
import { applyLoadout, magazineSize, newActor, newMoveState, newWeapon } from '../actor';
import type { Loadout } from '../actor';
import { eliminate } from '../combat/damage';
import { cancelReload } from '../combat/weapons';
import { Btn, emptyCommand } from '../commands';
import type { Command } from '../commands';
import type { ModeHud, ModeRules, RulesSetup } from '../mode';
import type { Sim } from '../sim';
import type { Actor, DamageSource, InteractCandidate, Interaction } from '../types';

export const PLAYER_ID = 0;
export const DEMO_ID = 1;
export const FIRST_TARGET_ID = 2;

/** Interaction ids (racks are RACK_ID + index). */
export const RACK_ID = 100;
export const STATION_ID = 200;
export const TERMINAL_ID = 201;

const LOADOUT: Loadout = { primary: 'latch', secondary: 'bellows', cells: 4, packs: 2, dressings: 2, frags: 2, clouds: 2 };
const RESPAWN_DELAY = 2;
const RECOVER_DELAY = 1.2;
/** Targets go back to full vitals after this long without a hit, so every down time starts fresh. */
const TARGET_HEAL_DELAY = 3;
const DEMO_TURN_RATE = 11;

export interface LaneResult {
  time: number;
  /** Horizontal speed through the finish gate. */
  speed: number;
}

export interface LaneRecord {
  last: LaneResult | null;
  best: LaneResult | null;
}

export type CoursePhase = 'ready' | 'running' | 'finished' | 'off';
export type DemoPhase = 'wait' | 'approach' | 'run' | 'slide' | 'coast' | 'return';
export type Skill = 'vault' | 'mantle' | 'climb' | 'cable' | 'kick';

export interface RangeState {
  course: {
    phase: CoursePhase;
    startedAt: number;
    /** Raw time of the last finished run. */
    time: number | null;
    /** Seconds added for targets left standing on that run. */
    penalty: number;
    best: number | null;
    /** 0 on the ramp, 1 past the pipe, 2 past the drain. */
    checkpoint: number;
    /** Course targets downed during the current run. */
    downed: Set<number>;
  };
  lane: {
    running: boolean;
    startedAt: number;
    /** The player took the demonstrator's wake during this run. */
    rode: boolean;
    /** A Crosswind gust pushed this run, so it counts for neither record. */
    gusted: boolean;
    wake: LaneRecord;
    solo: LaneRecord;
  };
  demo: { phase: DemoPhase; /** Countdown end while waiting, else -1. */ goAt: number };
  /** The last moving target the player dropped. */
  lastDown: LastDown | null;
  skills: Set<Skill>;
}

export interface LastDown {
  distance: number;
  /** The gun that was firing, or null when it was not a gun. */
  weapon: WeaponId | null;
  /** Seconds from the first shot, misses included, and from the first hit. */
  time: number;
  fromHit: number;
  shots: number;
  /** Shots that landed (a blast counts once). */
  hits: number;
}

export type RangeRules = ModeRules & { readonly state: RangeState };

/** Ideal body hits and seconds from the first hit on full vitals: every shot lands at base damage. */
export function idealDown(id: WeaponId): { hits: number; time: number } {
  const w = WEAPONS[id];
  const hits = Math.ceil((VITALS.health + VITALS.shield) / (w.damage * w.pellets));
  return { hits, time: ((hits - 1) * 60) / w.rpm };
}

interface Target {
  id: number;
  spec: TargetSpec;
  offset: number;
  velocity: number;
  dir: 1 | -1;
  turnAt: number;
  respawnAt: number;
  lastHitAt: number;
  engagedAt: number;
  /** Shots that have landed since the engagement began. */
  hits: number;
}

const IDLE: Command = emptyCommand();
const RACK_LABELS = RACKS.map((r) => `Take ${WEAPONS[r.weapon].name} (${WEAPONS[r.weapon].role.toLowerCase()})`);

/** Teleport an actor to a floor position with fresh movement state. */
function place(a: Actor, pos: Vec3, yaw: number): void {
  copy(a.pos, pos);
  copy(a.prevPos, pos);
  set(a.vel, 0, 0, 0);
  a.yaw = a.prevYaw = yaw;
  a.pitch = a.prevPitch = 0;
  a.move = newMoveState(pos);
}

/** Back on their feet with full vitals and nothing in progress. */
function revive(a: Actor, pos: Vec3, yaw: number): void {
  a.life = 'alive';
  a.health = VITALS.health;
  a.shield = a.maxShield;
  a.down = null;
  a.outAt = null;
  a.revivedBy = null;
  a.damageLog.length = 0;
  a.lastHurtAt = -100;
  a.lastHurtFrom = null;
  a.recoilPitch = a.recoilYaw = a.recoilHold = 0;
  a.reload = null;
  a.heal = null;
  a.melee = null;
  a.throwState = null;
  a.interaction = null;
  a.ability.preview = null;
  a.ability.anchor = null;
  a.ads = 0;
  a.triggerBuffer = 0;
  a.readyAt = 0;
  // Held triggers and buttons must be released before they act again.
  a.fireLatch = a.adsLatch = true;
  a.interactLatch = a.heldButtons;
  place(a, pos, yaw);
}

export function createRangeRules(setup: RulesSetup): RangeRules {
  const state: RangeState = {
    course: { phase: 'ready', startedAt: 0, time: null, penalty: 0, best: null, checkpoint: 0, downed: new Set() },
    lane: { running: false, startedAt: 0, rode: false, gusted: false, wake: { last: null, best: null }, solo: { last: null, best: null } },
    demo: { phase: 'wait', goAt: -1 },
    lastDown: null,
    skills: new Set(),
  };
  const targets: Target[] = [];
  const demoCmd: Command = emptyCommand();
  let demoSince = 0;
  let demoWaypoint = 0;
  let demoCheckAt = 0;
  let demoLastX = 0;
  let demoLastZ = 0;
  let playerDownAt = -1;
  let offCourseFor = 0;
  let drained = false;
  let banner: { text: string; until: number } | null = null;
  /** The player's current spell of firing: a down, or a pause as long as a target takes to heal, ends it. */
  let volley: { from: number; last: number; shots: number; weapon: WeaponId; target: number | null } | null = null;

  const say = (sim: Sim, text: string, seconds: number) => {
    banner = { text, until: sim.time + seconds };
  };

  const targetById = (id: number): Target | undefined => targets[id - FIRST_TARGET_ID];

  // ---------------------------------------------------------------- targets

  const resetTarget = (sim: Sim, t: Target): void => {
    const a = sim.actor(t.id)!;
    t.offset = 0;
    t.velocity = 0;
    t.respawnAt = -1;
    t.engagedAt = -1;
    t.lastHitAt = -100;
    revive(a, t.spec.anchor, t.spec.yaw);
  };

  /** Strafe like a player would: quick starts and stops with unpredictable reversals. */
  const moveTarget = (sim: Sim, t: Target): void => {
    const a = sim.actor(t.id)!;
    if (a.life !== 'alive') return;
    if (sim.time >= t.turnAt) {
      t.dir = t.dir === 1 ? -1 : 1;
      t.turnAt = sim.time + sim.rng.world.range(0.7, 1.8);
    }
    t.velocity = approach(t.velocity, t.dir * t.spec.speed, 16 * DT);
    t.offset += t.velocity * DT;
    if (Math.abs(t.offset) > t.spec.reach) {
      t.offset = clamp(t.offset, -t.spec.reach, t.spec.reach);
      t.dir = t.offset > 0 ? -1 : 1;
      t.velocity = 0;
      t.turnAt = sim.time + sim.rng.world.range(0.7, 1.8);
    }
    a.pos.x = t.spec.anchor.x + (t.spec.axis === 'x' ? t.offset : 0);
    a.pos.z = t.spec.anchor.z + (t.spec.axis === 'z' ? t.offset : 0);
    a.pos.y = t.spec.anchor.y;
    set(a.vel, 0, 0, 0);
    a.move.strideDist = 0;
    a.yaw = t.spec.yaw;
  };

  // ---------------------------------------------------------------- player, reset, service points

  const restock = (sim: Sim, a: Actor, announce: boolean): boolean => {
    let added = false;
    const give = (have: number, want: number): number => {
      if (have >= want) return 0;
      added = true;
      return want - have;
    };
    for (const [kind, want] of [['cell', LOADOUT.cells], ['pack', LOADOUT.packs], ['dressing', LOADOUT.dressings]] as const) {
      const n = give(a.items[kind], want);
      if (!n) continue;
      a.items[kind] = want;
      if (announce) sim.emit({ t: 'pickup', actor: a.id, item: { type: 'consumable', kind, count: n }, pos: { ...a.pos } });
    }
    for (const [kind, want] of [['frag', LOADOUT.frags], ['cloud', LOADOUT.clouds]] as const) {
      const have = kind === 'frag' ? a.frags : a.clouds;
      const n = give(have, want);
      if (!n) continue;
      if (kind === 'frag') a.frags = want;
      else a.clouds = want;
      if (announce) sim.emit({ t: 'pickup', actor: a.id, item: { type: 'throwable', kind, count: n }, pos: { ...a.pos } });
    }
    for (const w of a.weapons) {
      if (!w) continue;
      const def = WEAPONS[w.id];
      if (a.ammo[def.ammo] < def.reserve) {
        added = true;
        a.ammo[def.ammo] = def.reserve;
      }
    }
    if (a.ability.tacticalReadyAt > sim.time || a.ability.ultimateReadyAt > sim.time) {
      added = true;
      a.ability.tacticalReadyAt = a.ability.ultimateReadyAt = 0;
    }
    return added;
  };

  /** Put the player on the start pad, holstered, with the guns they were carrying topped up. */
  const restorePlayer = (sim: Sim): void => {
    const a = sim.actor(PLAYER_ID)!;
    revive(a, SPAWN.pos, SPAWN.yaw);
    a.holstered = true;
    for (const w of a.weapons) {
      if (!w) continue;
      w.ammo = magazineSize(w);
      w.bloom = 0;
      w.nextShotAt = 0;
    }
    restock(sim, a, false);
    playerDownAt = -1;
    state.course.phase = 'ready';
    state.lane.running = false;
    sim.outSquads.delete(a.squad);
    sim.emit({ t: 'recovered', actor: a.id, pos: { ...a.pos } });
  };

  const restoreDemo = (sim: Sim): void => {
    const a = sim.actor(DEMO_ID)!;
    revive(a, DEMO.wait, Math.PI);
    state.demo.phase = 'wait';
    state.demo.goAt = -1;
    demoSince = sim.time;
    demoWaypoint = 0;
    sim.outSquads.delete(a.squad);
  };

  const reset = (sim: Sim): void => {
    sim.projectiles.length = 0;
    sim.throwables.length = 0;
    sim.clouds.length = 0;
    sim.wakes.length = 0;
    sim.devices.length = 0;
    sim.pings.length = 0;
    sim.damageQueue.length = 0;
    restorePlayer(sim);
    restoreDemo(sim);
    for (const a of sim.actors) a.wakeReadyAt = 0;
    for (const t of targets) resetTarget(sim, t);
    sim.outSquads.clear();
    say(sim, 'Range reset', 1.5);
  };

  const takeWeapon = (sim: Sim, a: Actor, id: WeaponId): void => {
    cancelReload(sim, a);
    const other = 1 - a.active;
    if (a.weapons[other]?.id === id) a.active = other;
    else if (a.weapons[a.active]?.id !== id) a.weapons[a.active] = newWeapon(id);
    const w = a.weapons[a.active]!;
    const def = WEAPONS[id];
    w.ammo = magazineSize(w);
    a.ammo[def.ammo] = Math.max(a.ammo[def.ammo], def.reserve);
    a.holstered = false;
    a.ads = 0;
    a.triggerBuffer = 0;
    a.readyAt = sim.time + def.drawTime;
    sim.emit({ t: 'swap', actor: a.id, slot: a.active });
    sim.emit({ t: 'pickup', actor: a.id, item: { type: 'weapon', weapon: w }, pos: { ...a.pos } });
  };

  /** Targets and service points within reach that the player is facing. */
  const reachable = (a: Actor, x: number, y: number, z: number): number => {
    const dx = x - a.pos.x;
    const dz = z - a.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > INTERACT_REACH || Math.abs(y - a.pos.y) > 1.2) return -1;
    if (d > 0.8 && (-Math.sin(a.yaw) * dx - Math.cos(a.yaw) * dz) / d < 0.5) return -1;
    return d;
  };

  // ---------------------------------------------------------------- demonstrator

  const steer = (a: Actor, x: number, z: number): number => {
    const dx = x - a.pos.x;
    const dz = z - a.pos.z;
    demoCmd.dYaw = clamp(wrapAngle(Math.atan2(-dx, -dz) - a.yaw), -DEMO_TURN_RATE * DT, DEMO_TURN_RATE * DT);
    return Math.hypot(dx, dz);
  };

  const demoCommand = (sim: Sim, a: Actor): Command => {
    const c = demoCmd;
    c.moveX = 0;
    c.moveY = 0;
    c.dYaw = 0;
    c.dPitch = 0;
    let buttons = 0;
    let taps = 0;
    const demo = state.demo;
    const go = (phase: DemoPhase) => {
      demo.phase = phase;
      demoSince = sim.time;
    };
    if (a.life === 'alive') {
      switch (demo.phase) {
        case 'wait': {
          steer(a, DEMO.merge.x, DEMO.merge.z);
          const player = sim.actor(PLAYER_ID)!;
          const watching = player.life === 'alive' && inRect(LANE.ready, player.pos);
          // The wake must be off cooldown by the time of the slide-jump (about a second in).
          const ready = sim.time + 0.8 >= a.wakeReadyAt;
          if (demo.goAt < 0) {
            if (ready && sim.time - demoSince >= (watching ? 0.3 : 6)) demo.goAt = sim.time + (watching ? 1.2 : 0);
          } else if (sim.time >= demo.goAt) {
            demo.goAt = -1;
            go('approach');
          }
          break;
        }
        case 'approach':
          c.moveY = 1;
          buttons = Btn.Sprint;
          if (steer(a, DEMO.merge.x, DEMO.merge.z) < 1) go('run');
          break;
        case 'run':
          c.moveY = 1;
          buttons = Btn.Sprint;
          steer(a, LANE.x, a.pos.z + 5);
          if (a.pos.z >= DEMO.slideZ) go('slide');
          break;
        case 'slide': {
          c.moveY = 1;
          buttons = Btn.Sprint | Btn.Crouch;
          steer(a, LANE.x, a.pos.z + 5);
          const m = a.move;
          const armed = m.sliding && m.slideDist >= WAKE.armSlideDistance && m.slideTime >= 0.45;
          if (armed || m.slideTime >= 0.8) {
            buttons |= Btn.Jump;
            taps = Btn.Jump;
            go('coast');
          } else if (!m.sliding && sim.time - demoSince > 0.3) go('coast');
          break;
        }
        case 'coast':
          c.moveY = 1;
          buttons = Btn.Sprint;
          steer(a, LANE.x, a.pos.z + 5);
          if (a.pos.z >= DEMO.runOutZ) {
            demoWaypoint = 0;
            go('return');
          }
          break;
        case 'return': {
          const w = DEMO.back[demoWaypoint]!;
          const last = demoWaypoint === DEMO.back.length - 1;
          const d = steer(a, w.x, w.z);
          // Ease off before the waiting spot instead of overshooting it.
          c.moveY = last && d < 2 ? 0.45 : 1;
          buttons = last && d < 4 ? 0 : Btn.Sprint;
          if (d < (last ? 0.6 : 1.4)) {
            if (last) go('wait');
            else demoWaypoint++;
          }
          break;
        }
      }
    }
    c.held = buttons;
    c.pressed = taps | (buttons & ~a.heldButtons);
    c.released = a.heldButtons & ~buttons;
    return c;
  };

  /** If something (usually the player) wedges the demonstrator, start the loop again. */
  const unstickDemo = (sim: Sim, a: Actor): void => {
    if (sim.time < demoCheckAt) return;
    demoCheckAt = sim.time + 1.5;
    const moved = Math.hypot(a.pos.x - demoLastX, a.pos.z - demoLastZ);
    demoLastX = a.pos.x;
    demoLastZ = a.pos.z;
    const busy = state.demo.phase !== 'wait' && sim.time - demoSince > 1.5;
    if (busy && moved < 0.5) restoreDemo(sim);
  };

  // ---------------------------------------------------------------- timers

  const updateCourse = (sim: Sim, p: Actor): void => {
    const course = state.course;
    if (inRect(PAD, p.pos) && p.pos.y > PAD.y - 0.3) {
      course.phase = 'ready';
      return;
    }
    if (course.phase === 'ready') {
      if (p.life !== 'alive') return;
      course.phase = 'running';
      course.startedAt = sim.time - DT;
      course.checkpoint = 0;
      course.downed.clear();
      offCourseFor = 0;
      for (const t of targets) if (t.spec.course) resetTarget(sim, t);
      return;
    }
    if (course.phase !== 'running') return;
    let onCourse = false;
    for (const r of COURSE.corridor) if (inRect(r, p.pos)) onCourse = true;
    offCourseFor = onCourse ? 0 : offCourseFor + DT;
    if (offCourseFor > 1 || sim.time - course.startedAt > COURSE.timeout) {
      course.phase = 'off';
      return;
    }
    if (course.checkpoint === 0 && p.pos.z < COURSE.pipeZ && p.pos.y < 1.5) course.checkpoint = 1;
    if (course.checkpoint === 1 && p.pos.z < COURSE.drainZ && p.pos.y > -0.5) course.checkpoint = 2;
    const z = COURSE.finishZ;
    if (course.checkpoint === 2 && p.prevPos.z > z && p.pos.z <= z && p.pos.x >= COURSE.finishX0 && p.pos.x <= COURSE.finishX1) {
      const frac = (p.prevPos.z - z) / (p.prevPos.z - p.pos.z);
      const time = sim.time - DT * (1 - frac) - course.startedAt;
      const standing = targets.filter((t) => t.spec.course && !course.downed.has(t.id)).length;
      course.phase = 'finished';
      course.time = time;
      course.penalty = standing * COURSE.penalty;
      const total = time + course.penalty;
      const better = course.best === null || total < course.best;
      if (better) course.best = total;
      const added = standing ? ` (+${course.penalty} s, ${standing} standing)` : '';
      say(sim, `Course complete: ${total.toFixed(2)} s${added}${better ? ' · new best' : ''}`, 4);
    }
  };

  const updateLane = (sim: Sim, p: Actor): void => {
    const lane = state.lane;
    const off = Math.abs(p.pos.x - LANE.x);
    if (!lane.running) {
      if (p.life === 'alive' && off <= LANE.halfWidth && p.prevPos.z < LANE.startZ && p.pos.z >= LANE.startZ) {
        const frac = (LANE.startZ - p.prevPos.z) / (p.pos.z - p.prevPos.z);
        lane.running = true;
        lane.rode = false;
        lane.gusted = false;
        lane.startedAt = sim.time - DT * (1 - frac);
      }
      return;
    }
    const boost = p.move.boost;
    if (boost?.source === 'gust') lane.gusted = true;
    else if (boost?.source === 'wake') {
      for (const w of sim.wakes) if (w.id === boost.sourceId && w.creator === DEMO_ID) lane.rode = true;
    }
    if (p.life === 'alive' && off <= LANE.halfWidth && p.prevPos.z < LANE.endZ && p.pos.z >= LANE.endZ) {
      const frac = (LANE.endZ - p.prevPos.z) / (p.pos.z - p.prevPos.z);
      const result: LaneResult = { time: sim.time - DT * (1 - frac) - lane.startedAt, speed: Math.hypot(p.vel.x, p.vel.z) };
      lane.running = false;
      if (lane.gusted) {
        say(sim, `Gust run: ${result.time.toFixed(2)} s · exit ${result.speed.toFixed(1)} m/s (not recorded)`, 3);
        return;
      }
      const record = lane.rode ? lane.wake : lane.solo;
      record.last = result;
      if (!record.best || result.time < record.best.time) record.best = result;
      say(sim, `${lane.rode ? 'With wake' : 'Alone'}: ${result.time.toFixed(2)} s · exit ${result.speed.toFixed(1)} m/s`, 3);
      return;
    }
    if (p.life !== 'alive' || p.pos.z < LANE.startZ - 0.3 || off > LANE.halfWidth + 1 || sim.time - lane.startedAt > LANE.maxTime) {
      lane.running = false;
    }
  };

  /** Drains once per visit, so the player can recharge without stepping off first. */
  const updateDrain = (sim: Sim, p: Actor): void => {
    const on = Math.abs(p.pos.x - DRAIN_PAD.x) <= DRAIN_PAD.half && Math.abs(p.pos.z - DRAIN_PAD.z) <= DRAIN_PAD.half &&
      Math.abs(p.pos.y - DRAIN_PAD.y) <= 0.3;
    if (!on) {
      drained = false;
      return;
    }
    if (drained || p.life !== 'alive') return;
    if (p.heal) drained = true;
    else if (p.shield > 0) {
      p.shield = Math.max(0, p.shield - 150 * DT);
      if (p.shield === 0) sim.emit({ t: 'shieldBreak', attacker: null, victim: p.id, pos: { ...p.pos } });
    } else if (p.health > 60) p.health = Math.max(60, p.health - 30 * DT);
    else drained = true;
  };

  const readEvents = (sim: Sim): void => {
    let squadOut = false;
    for (const e of sim.events) {
      if (e.t === 'shot' && e.actor === PLAYER_ID) {
        // Stray shots that hit nothing are forgotten after a short pause.
        const pause = volley ? sim.time - volley.last : 0;
        if (!volley || pause > TARGET_HEAL_DELAY || (volley.target === null && pause > 0.75)) {
          volley = { from: sim.time, last: sim.time, shots: 0, weapon: e.weapon, target: null };
        }
        volley.last = sim.time;
        volley.shots++;
        volley.weapon = e.weapon;
      } else if (e.t === 'hit' && e.attacker === PLAYER_ID) {
        const t = targetById(e.victim);
        if (!t) continue;
        // Turning to another target starts the count again from the latest shot.
        if (volley && volley.target !== null && volley.target !== t.id) volley = { ...volley, from: volley.last, shots: 1 };
        if (volley) volley.target = t.id;
        // The target heals once left alone (postStep), which ends the engagement.
        if (t.engagedAt < 0) {
          t.engagedAt = sim.time;
          t.hits = 0;
          t.lastHitAt = -100;
        }
        if (t.lastHitAt !== sim.time) t.hits++;
        t.lastHitAt = sim.time;
      } else if (e.t === 'elim') {
        const t = targetById(e.victim);
        if (!t) continue;
        if (state.course.phase === 'running' && t.spec.course) state.course.downed.add(t.id);
        if (t.spec.distance !== undefined && t.engagedAt >= 0 && e.attacker === PLAYER_ID) {
          const fromHit = sim.time - t.engagedAt;
          state.lastDown = {
            distance: t.spec.distance, fromHit, hits: t.hits,
            weapon: volley?.weapon ?? null,
            time: volley ? Math.max(fromHit, sim.time - volley.from) : fromHit,
            shots: volley ? Math.max(t.hits, volley.shots) : t.hits,
          };
        }
        if (e.attacker === PLAYER_ID) volley = null;
        t.engagedAt = -1;
      } else if (e.t === 'sound' && e.actor === PLAYER_ID) {
        if (e.kind === 'vault' || e.kind === 'mantle' || e.kind === 'climb') state.skills.add(e.kind);
        else if (e.kind === 'cableOn') state.skills.add('cable');
        else if (e.kind === 'rebound') {
          state.skills.add('kick');
          say(sim, 'Wall kick!', 1);
        }
      } else if (e.t === 'squadOut') squadOut = true;
    }
    // The range never eliminates a squad: everyone comes back.
    if (squadOut) sim.events = sim.events.filter((e) => e.t !== 'squadOut');
  };

  // ---------------------------------------------------------------- HUD

  const area = (p: Actor): string => {
    if (inRect(PAD, p.pos) && p.pos.y > 2) return 'Start pad';
    if (inRect(LANE_AREA, p.pos)) return 'Wake lane';
    if (inRect(YARD, p.pos)) return 'Skills yard';
    if (inRect(RANGE_AREA, p.pos)) return 'Firing range';
    return COURSE.corridor.some((r) => inRect(r, p.pos)) ? 'Intake course' : 'Salt yard';
  };

  const courseObjective = (p: Actor): string => {
    const course = state.course;
    if (course.phase === 'finished') return 'Run it again: back to the pad, or reset at the terminal ({interact})';
    if (course.phase !== 'running') return 'Start the course from the pad at the top of the ramp';
    if (course.checkpoint === 0) {
      if (p.pos.z > RAMP.z0 + 6) return '{sprint} down the ramp, then hold {crouch} to carry the speed';
      return p.pos.z > PIPE.z - 0.6 ? 'Hold {crouch}: slide under the pipe' : 'Stay low until you are clear';
    }
    if (course.checkpoint === 1) return 'Keep sprinting and {jump} the drain (footbridge on your right)';
    let left = 0;
    for (const t of targets) if (t.spec.course && !course.downed.has(t.id)) left++;
    if (!left) return 'Through the finish gate';
    return p.holstered ? `Draw with {ads} or {fire} and drop the targets (${left} left)` : `Drop the moving targets (${left} left)`;
  };

  const laneObjective = (sim: Sim): string => {
    const { demo, lane } = state;
    if (lane.running && lane.rode) return 'On the wake: {jump} near its end to carry the speed';
    if (demo.goAt >= 0) return `${DEMO.name} goes in ${Math.max(1, Math.ceil(demo.goAt - sim.time))} s: follow the wake`;
    if (demo.phase === 'approach' || demo.phase === 'run' || demo.phase === 'slide' || demo.phase === 'coast') {
      return `{sprint} after ${DEMO.name} along the wake, {jump} near its end`;
    }
    if (demo.phase === 'return') return `${DEMO.name} is looping back. Time a run on your own, or wait behind the gate`;
    return `Wait behind the start gate for ${DEMO.name}'s wake`;
  };

  const yardObjective = (): string => {
    const s = state.skills;
    if (!s.has('vault')) return 'Vault the rail: move at it and {jump}';
    if (!s.has('mantle')) return 'Mantle the 1.9 m wall: {jump} while facing it';
    if (!s.has('climb')) return 'Climb the tall ledge: {jump} and keep holding forward';
    if (!s.has('cable')) return 'Ride the cable: {interact} on a grip pad, {jump} to let go';
    if (!s.has('kick')) return 'Wall kick: {jump} into the tall wall, {jump} again on contact';
    return 'All five moves done. Take the stairs back to the start pad';
  };

  const laneLine = (label: string, r: LaneRecord): string =>
    r.last ? `${label}: ${r.last.time.toFixed(2)} s · exit ${r.last.speed.toFixed(1)} m/s (best ${r.best!.time.toFixed(2)})` : `${label}: no run yet`;

  const hud = (sim: Sim, viewer: number): ModeHud => {
    const p = sim.actor(viewer) ?? sim.actor(PLAYER_ID)!;
    const where = area(p);
    const course = state.course;
    let objective: string;
    if (p.life !== 'alive') objective = 'Getting you back to the start pad';
    else if (where === 'Start pad') objective = '{sprint} down the ramp to start the timer. Racks behind you: {interact} to swap';
    else if (where === 'Wake lane') objective = laneObjective(sim);
    else if (where === 'Skills yard') objective = yardObjective();
    else if (where === 'Firing range') objective = 'Track the moving targets. Cover stops rounds your muzzle cannot clear';
    else objective = courseObjective(p);

    const best = course.best !== null ? ` · best ${course.best.toFixed(2)} s` : '';
    let courseLine: string;
    if (course.phase === 'running') courseLine = `Course: ${(sim.time - course.startedAt).toFixed(1)} s${best}`;
    else if (course.time !== null) {
      // The total is what counts; say how much of it was penalty.
      const pen = course.penalty ? ` (${course.penalty} s penalty)` : '';
      courseLine = `Course: ${(course.time + course.penalty).toFixed(2)} s${pen}${best}`;
    } else courseLine = 'Course: not run yet';

    const lines = [courseLine, laneLine('With wake', state.lane.wake), laneLine('Alone', state.lane.solo)];
    if (where === 'Firing range' && state.lastDown) {
      const d = state.lastDown;
      lines.push(`Last down: ${d.distance} m in ${d.time.toFixed(2)} s from first shot, ${d.hits}/${d.shots} hit`);
      if (d.weapon) {
        const ideal = idealDown(d.weapon);
        lines.push(`First hit to down ${d.fromHit.toFixed(2)} s · ${WEAPONS[d.weapon].name} ideal ${ideal.time.toFixed(2)} s (${ideal.hits} hits)`);
      }
    } else if (where === 'Skills yard') lines.push(`Moves: ${state.skills.size} of 5`);

    const shown = banner && sim.time < banner.until ? banner.text : undefined;
    return { headline: where, objective, lines, banner: shown };
  };

  // ---------------------------------------------------------------- rules

  return {
    id: 'range',
    allowReturns: false,
    state,

    init(sim: Sim) {
      const start = sim.map.spawns.player?.[0] ?? SPAWN;
      const player = newActor({ id: PLAYER_ID, squad: 0, name: 'You', human: setup.human, specialist: setup.specialist, pos: start.pos, yaw: start.yaw });
      applyLoadout(player, LOADOUT);
      player.holstered = true;
      sim.actors.push(player);

      const buddy = SPECIALIST_IDS.find((s) => s !== setup.specialist)!;
      const demo = newActor({ id: DEMO_ID, squad: 0, name: DEMO.name, human: false, specialist: buddy, pos: DEMO.wait, yaw: Math.PI });
      applyLoadout(demo, LOADOUT);
      demo.holstered = true;
      sim.actors.push(demo);

      TARGETS.forEach((spec, i) => {
        const id = FIRST_TARGET_ID + i;
        const a = newActor({ id, squad: 1, name: spec.name, human: false, specialist: 'gauge', pos: spec.anchor, yaw: spec.yaw });
        a.appearance = 'target';
        if (!spec.shield) a.shield = a.maxShield = 0;
        sim.actors.push(a);
        targets.push({ id, spec, offset: 0, velocity: 0, dir: i % 2 ? -1 : 1, turnAt: 0.6 + 0.23 * i, respawnAt: -1, lastHitAt: -100, engagedAt: -1, hits: 0 });
      });
    },

    preStep(sim: Sim) {
      for (const t of targets) moveTarget(sim, t);
    },

    scriptedCommand(sim: Sim, a: Actor) {
      if (a.id === DEMO_ID) return demoCommand(sim, a);
      return a.id >= FIRST_TARGET_ID ? IDLE : null;
    },

    postStep(sim: Sim) {
      readEvents(sim);
      for (const t of targets) {
        const a = sim.actor(t.id)!;
        if (a.life === 'out') {
          if (sim.time + 1e-6 >= t.respawnAt) {
            resetTarget(sim, t);
            sim.outSquads.delete(a.squad);
          }
          continue;
        }
        // Report the rail velocity so animation and aim leading see the motion.
        set(a.vel, t.spec.axis === 'x' ? t.velocity : 0, 0, t.spec.axis === 'z' ? t.velocity : 0);
        if (sim.time - t.lastHitAt > TARGET_HEAL_DELAY) {
          a.health = VITALS.health;
          a.shield = a.maxShield;
          t.engagedAt = -1;
        }
      }

      const demo = sim.actor(DEMO_ID)!;
      if (demo.life !== 'alive') restoreDemo(sim);
      else {
        demo.health = VITALS.health;
        demo.shield = demo.maxShield;
        unstickDemo(sim, demo);
      }

      const player = sim.actor(PLAYER_ID)!;
      if (playerDownAt >= 0 && sim.time - playerDownAt >= RECOVER_DELAY - 1e-6) {
        restorePlayer(sim);
        return;
      }
      updateDrain(sim, player);
      updateCourse(sim, player);
      updateLane(sim, player);
    },

    candidates(sim: Sim, a: Actor): InteractCandidate[] {
      if (a.id !== PLAYER_ID) return [];
      const list: InteractCandidate[] = [];
      const offer = (targetId: number, d: number, label: string) => {
        if (d >= 0) list.push({ kind: 'crate', targetId, priority: 25 - d, duration: 0, label });
      };
      for (let i = 0; i < RACKS.length; i++) {
        const r = RACKS[i]!;
        offer(RACK_ID + i, reachable(a, r.pos.x, r.pos.y, r.pos.z), RACK_LABELS[i]!);
      }
      offer(STATION_ID, reachable(a, STATION.x - 0.85, STATION.y, STATION.z), 'Recharge supplies');
      offer(TERMINAL_ID, reachable(a, TERMINAL.x, TERMINAL.y, TERMINAL.z - 0.8), 'Reset the range');
      return list;
    },

    completeInteraction(sim: Sim, a: Actor, it: Interaction) {
      const rack = RACKS[it.targetId - RACK_ID];
      if (rack) takeWeapon(sim, a, rack.weapon);
      else if (it.targetId === STATION_ID) say(sim, restock(sim, a, true) ? 'Supplies restocked' : 'Supplies already full', 1.5);
      else if (it.targetId === TERMINAL_ID) reset(sim);
    },

    onDown(sim: Sim, victim: Actor, attacker: number | null) {
      if (victim.id >= FIRST_TARGET_ID) {
        // Practice targets do not crawl or bleed: they drop and come back.
        let source: DamageSource = 'melee';
        for (const e of sim.events) if (e.t === 'down' && e.victim === victim.id) source = e.source;
        eliminate(sim, victim, attacker, source);
      } else if (victim.id === PLAYER_ID) playerDownAt = sim.time;
    },

    onElim(sim: Sim, victim: Actor) {
      const t = targetById(victim.id);
      if (t) t.respawnAt = sim.time + RESPAWN_DELAY;
      else if (victim.id === PLAYER_ID && playerDownAt < 0) playerDownAt = sim.time;
    },

    hud,
  };
}

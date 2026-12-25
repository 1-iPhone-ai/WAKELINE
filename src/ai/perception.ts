/**
 * What one bot knows. Nothing enters this memory except through its own eyes (field of view,
 * distance, cover and cloud), its ears (event ranges and blurred positions), the damage it takes
 * or a delayed squad report. Decisions read this memory, never a hidden enemy's real position.
 */
import { ACTOR_VISION } from '../config/tuning';
import type { WeaponId } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { clone, copy, DEG, hdistance, lerp, vec, wrapAngle } from '../core/math';
import type { Rng } from '../core/rng';
import { eyePos } from '../sim/actor';
import { chestPos, headPos } from '../sim/combat/hitbox';
import { sightClear } from '../sim/combat/vision';
import type { GameEvent } from '../sim/events';
import type { Sim } from '../sim/sim';
import type { Actor, DeviceKind, Wake } from '../sim/types';
import { Flag } from '../world/brush';
import type { Profile } from './profile';

export type Source = 'sight' | 'sound' | 'hurt' | 'told';

export interface Contact {
  id: number;
  /** Best estimate of the feet position. */
  pos: Vec3;
  /** Velocity at the last sighting (zero for any other source). */
  vel: Vec3;
  downed: boolean;
  /** When it was first known that they were down. */
  downedAt: number;
  /** In view at the latest check. */
  visible: boolean;
  /** Last time seen with this bot's own eyes. */
  seenAt: number;
  /** Time of the newest information. */
  updatedAt: number;
  /** Start of the current unbroken sighting. */
  since: number;
  /** When the current sighting has been reacted to. */
  readyAt: number;
  /** Something was already known about them when the current sighting began. */
  known: boolean;
  source: Source;
  /** Position uncertainty in meters. */
  error: number;
  head: boolean;
  chest: boolean;
  /** Last time this enemy was heard or seen firing. */
  firedAt: number;
  /** Last time one of my own rounds broke their shield (the hit feedback everyone gets). */
  crackedAt: number;
}

export interface KnownDevice {
  id: number;
  kind: DeviceKind;
  squad: number;
  pos: Vec3;
  end: Vec3 | null;
  dir: Vec3 | null;
}

/** A rival's ribbon as far as a bot has seen it. */
export interface SeenWake {
  /** Indices of the ribbon points it has had a clear view of. */
  points: Set<number>;
  /** The furthest of them along the ribbon, and the nearest its start. */
  head: number;
  tail: number;
}

/** Ribbons further off than this are no use to anyone yet, and are not traced point by point. */
const RIBBON_RANGE = 60;

const FOCUS_YAW = 62 * DEG;
const FOCUS_PITCH = 50 * DEG;
const PERIPHERAL_YAW = 100 * DEG;
const PERIPHERAL_RANGE = 18;
const THREAD_SIGHT = 16;

/** Audible range of gunfire by weapon; movement sounds carry their own range. */
const SHOT_RANGE: Record<WeaponId, number> = { latch: 75, bristle: 60, bellows: 70, sounder: 100, kiln: 80, dart: 55 };

export type Arc = 'focus' | 'peripheral';

/** Whether a point falls inside the view cone of an eye looking along yaw/pitch. */
export function viewArc(eye: Vec3, yaw: number, pitch: number, p: Vec3): Arc | null {
  const dx = p.x - eye.x;
  const dy = p.y - eye.y;
  const dz = p.z - eye.z;
  const flat = Math.sqrt(dx * dx + dz * dz);
  const d = Math.sqrt(flat * flat + dy * dy);
  if (d > ACTOR_VISION.maxRange) return null;
  if (d < 1.2) return 'focus';
  const yawOff = Math.abs(wrapAngle(Math.atan2(-dx, -dz) - yaw));
  if (yawOff <= FOCUS_YAW && Math.abs(Math.atan2(dy, flat) - pitch) <= FOCUS_PITCH) return 'focus';
  return yawOff <= PERIPHERAL_YAW && d <= PERIPHERAL_RANGE ? 'peripheral' : null;
}

/**
 * A downed head reaches past the body's own radius, so it can poke through thin cover. A hit there
 * does not count (sim/combat/hitbox.ts), and it is nothing to see or aim at either.
 */
function headOut(sim: Sim, o: Actor, head: Vec3): boolean {
  return o.life !== 'downed' || sim.world.lineClear(vec(o.pos.x, head.y, o.pos.z), head, Flag.Shot);
}

const blank = (id: number): Contact => ({
  id, pos: vec(), vel: vec(), downed: false, downedAt: 0, visible: false, seenAt: -100, updatedAt: -100, since: 0,
  readyAt: Infinity, known: false, source: 'told', error: 0, head: false, chest: false, firedAt: -100, crackedAt: -100,
});

function setDowned(c: Contact, downed: boolean, at: number): void {
  if (downed && !c.downed) c.downedAt = at;
  c.downed = downed;
}

export class Perception {
  /** Keyed by enemy actor id. */
  readonly contacts = new Map<number, Contact>();
  /** Enemy devices this bot has seen. */
  readonly devices = new Map<number, KnownDevice>();
  /** Wake ids this bot has seen or heard launch. */
  readonly wakes = new Set<number>();
  /**
   * How much of each rival wake this bot has seen. Hearing one launch says where to look, not where
   * it runs: only what has been in view may be run along.
   */
  readonly ribbons = new Map<number, SeenWake>();
  /** Crosswind lanes it knows of: its own squad's, and enemy ones it has seen. */
  readonly lanes = new Set<number>();
  /** Last time this bot took hostile damage and the rough direction it came from. */
  hurtAt = -100;
  hurtFrom: Vec3 | null = null;
  /** Latest hostile noise worth turning toward. */
  noiseAt = -100;
  noise: Vec3 | null = null;

  constructor(private readonly profile: Profile, private readonly rng: Rng) {}

  private ensure(id: number): Contact {
    let c = this.contacts.get(id);
    if (!c) this.contacts.set(id, (c = blank(id)));
    return c;
  }

  /** A full look around: enemies, their devices, wakes and stale last-known spots. */
  look(sim: Sim, me: Actor): void {
    const eye = eyePos(me);
    const yaw = me.yaw + me.recoilYaw;
    const pitch = me.pitch + me.recoilPitch;
    for (const o of sim.actors) {
      if (o.squad === me.squad || o.life === 'out' || o.dive?.phase === 'rail') continue;
      this.glimpse(sim, eye, yaw, pitch, o);
    }
    for (const d of sim.devices) {
      if (d.squad === me.squad || this.devices.has(d.id)) continue;
      const mid = d.end ? vec((d.pos.x + d.end.x) / 2, (d.pos.y + d.end.y) / 2, (d.pos.z + d.end.z) / 2) : d.pos;
      if (d.kind === 'thread' && hdistance(eye, mid) > THREAD_SIGHT) continue;
      const at = vec(mid.x, mid.y + 0.05, mid.z);
      if (!viewArc(eye, yaw, pitch, at) || !sightClear(sim, eye, at)) continue;
      this.devices.set(d.id, { id: d.id, kind: d.kind, squad: d.squad, pos: clone(d.pos), end: d.end ? clone(d.end) : null, dir: d.dir ? clone(d.dir) : null });
    }
    for (const d of sim.devices) {
      if (d.kind !== 'gust' || !d.end || this.lanes.has(d.id)) continue;
      // A squad knows where its own lanes lie. Anyone else's has to be seen, anywhere along it.
      const seen = d.squad === me.squad || [0, 0.5, 1].some((t) => {
        const p = lerp(d.pos, d.end!, t);
        const at = vec(p.x, p.y + 0.6, p.z);
        return viewArc(eye, yaw, pitch, at) !== null && sightClear(sim, eye, at);
      });
      if (seen) this.lanes.add(d.id);
    }
    for (const w of sim.wakes) {
      if (w.squad !== me.squad) {
        this.trace(sim, me, eye, yaw, pitch, w);
        continue;
      }
      // A squadmate's: enough to know it is there, the squad knows the way its own went.
      if (w.creator === me.id || this.wakes.has(w.id)) continue;
      const m = w.points[w.points.length >> 1]!;
      const at = vec(m.x, m.y + 0.6, m.z);
      if (viewArc(eye, yaw, pitch, at) && sightClear(sim, eye, at)) this.wakes.add(w.id);
    }
    this.checkStale(sim, me, eye, yaw, pitch);
  }

  /** Add whatever of a rival's ribbon is in view to what has been seen of it. */
  private trace(sim: Sim, me: Actor, eye: Vec3, yaw: number, pitch: number, w: Wake): void {
    if (hdistance(me.pos, w.points[0]!) > RIBBON_RANGE) return;
    let seen = this.ribbons.get(w.id);
    for (let i = 0; i < w.points.length; i++) {
      if (seen?.points.has(i)) continue;
      const p = w.points[i]!;
      const at = vec(p.x, p.y + 0.6, p.z);
      if (!viewArc(eye, yaw, pitch, at) || !sightClear(sim, eye, at)) continue;
      if (!seen) {
        this.ribbons.set(w.id, (seen = { points: new Set(), head: i, tail: i }));
        this.wakes.add(w.id);
      }
      seen.points.add(i);
      seen.head = Math.max(seen.head, i);
      seen.tail = Math.min(seen.tail, i);
    }
  }

  /** Re-check one tracked enemy this tick so aim never follows it through cover. */
  track(sim: Sim, me: Actor, c: Contact): boolean {
    const o = sim.actor(c.id);
    if (!o || o.life === 'out') {
      c.visible = false;
      return false;
    }
    return this.glimpse(sim, eyePos(me), me.yaw + me.recoilYaw, me.pitch + me.recoilPitch, o);
  }

  private glimpse(sim: Sim, eye: Vec3, yaw: number, pitch: number, o: Actor): boolean {
    const chestAt = chestPos(o);
    const arc = viewArc(eye, yaw, pitch, chestAt);
    let chest = false;
    let head = false;
    if (arc) {
      chest = sightClear(sim, eye, chestAt);
      const at = headPos(o);
      head = sightClear(sim, eye, at) && headOut(sim, o, at);
    }
    if (!chest && !head) {
      const c = this.contacts.get(o.id);
      if (c) c.visible = false;
      return false;
    }
    const now = sim.time;
    const c = this.ensure(o.id);
    if (!c.visible) {
      const dist = hdistance(eye, o.pos);
      let delay = this.rng.range(this.profile.reaction[0], this.profile.reaction[1]) * (1 + Math.max(0, dist - 25) / 90);
      if (arc === 'peripheral') delay *= 1.6;
      if (!(head && chest)) delay *= 1.15;
      // Picking a target back up, or one that is where it was expected, is quicker.
      if (now - c.seenAt < 1.5) delay *= 0.35;
      else if (now - c.updatedAt < 2.5) delay *= 0.75;
      c.since = now;
      c.readyAt = now + delay;
      c.known = now - c.updatedAt < 6;
    }
    c.visible = true;
    c.seenAt = now;
    c.updatedAt = now;
    copy(c.pos, o.pos);
    copy(c.vel, o.vel);
    setDowned(c, o.life === 'downed', now);
    c.error = 0;
    c.source = 'sight';
    c.head = head;
    c.chest = chest;
    if (now - o.lastShotAt < 0.3) c.firedAt = o.lastShotAt;
    return true;
  }

  /** Looking right at a last-known spot and finding nothing makes that memory fade fast. */
  private checkStale(sim: Sim, me: Actor, eye: Vec3, yaw: number, pitch: number): void {
    for (const c of this.contacts.values()) {
      if (c.visible || sim.time - c.updatedAt < 1.2 || hdistance(me.pos, c.pos) > 16) continue;
      const spot = vec(c.pos.x, c.pos.y + 0.9, c.pos.z);
      if (viewArc(eye, yaw, pitch, spot) === 'focus' && sightClear(sim, eye, spot)) c.updatedAt -= 2;
    }
  }

  /** Turn one simulation event into hearing. */
  hear(sim: Sim, me: Actor, e: GameEvent): void {
    let actor: number;
    let pos: Vec3 | null = null;
    let range: number;
    switch (e.t) {
      case 'shot': actor = e.actor; range = SHOT_RANGE[e.weapon]; break;
      case 'footstep':
      case 'sound': actor = e.actor; range = e.loud; break;
      case 'reload': if (e.phase !== 'start') return; actor = e.actor; range = 12; break;
      case 'heal': if (e.phase !== 'start') return; actor = e.actor; range = 8; break;
      case 'reviveStart': actor = e.actor; pos = e.pos; range = 14; break;
      case 'revived': actor = e.actor; pos = e.pos; range = 18; break;
      case 'down': actor = e.victim; pos = e.pos; range = 25; break;
      case 'ability': actor = e.actor; pos = e.pos; range = 30; break;
      case 'wakeStart': actor = e.creator; pos = e.pos; range = 30; break;
      case 'wakeJump': actor = e.rider; range = 20; break;
      case 'throw': actor = e.actor; range = 10; break;
      // A launch station calling someone back is loud.
      case 'station': if (e.phase !== 'start') return; actor = e.actor; pos = e.pos; range = 90; break;
      case 'explosion': this.listen(sim, me, e.pos, 90); return;
      case 'cloud': this.listen(sim, me, e.pos, 35); return;
      default: return;
    }
    if (actor === me.id) return;
    const o = sim.actor(actor);
    if (!o || o.life === 'out') return;
    // A squadmate's launch is heard too: the ribbon is what the squad moves on together.
    if (e.t === 'wakeStart' && o.squad === me.squad && this.audible(sim, me, pos ?? o.pos, range) >= 0) this.wakes.add(e.wake);
    if (o.squad === me.squad) return;
    const at = pos ?? o.pos;
    const d = this.audible(sim, me, at, range);
    if (d < 0) return;
    if (e.t === 'wakeStart') this.wakes.add(e.wake);
    const sigma = 0.4 + d * 0.06;
    const guess = vec(at.x + this.rng.gaussian() * sigma, at.y, at.z + this.rng.gaussian() * sigma);
    this.noise = guess;
    this.noiseAt = sim.time;
    const c = this.ensure(actor);
    if (e.t === 'shot') c.firedAt = sim.time;
    if (e.t === 'down') setDowned(c, true, sim.time);
    if (e.t === 'revived') setDowned(c, false, sim.time);
    if (c.visible || sim.time - c.seenAt < 0.5) return;
    // Do not replace a sharp recent fix with a vague one.
    if (sim.time - c.updatedAt < 1 && c.error < sigma) return;
    copy(c.pos, guess);
    c.vel.x = c.vel.y = c.vel.z = 0;
    c.error = sigma * 1.5;
    c.updatedAt = sim.time;
    c.source = 'sound';
  }

  /** Distance to an audible point, or -1. Walls muffle. */
  private audible(sim: Sim, me: Actor, at: Vec3, range: number): number {
    const eye = eyePos(me);
    const dx = at.x - eye.x;
    const dy = at.y + 1 - eye.y;
    const dz = at.z - eye.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d > range) return -1;
    if (d > range * 0.65 && !sim.world.lineClear(eye, vec(at.x, at.y + 1, at.z), Flag.Sight)) return -1;
    return d;
  }

  private listen(sim: Sim, me: Actor, at: Vec3, range: number): void {
    if (this.audible(sim, me, at, range) < 0) return;
    this.noise = clone(at);
    this.noiseAt = sim.time;
  }

  /** Damage gives a direction and a poor idea of the distance. */
  hurt(sim: Sim, me: Actor, attacker: number): void {
    const o = attacker >= 0 ? sim.actor(attacker) : undefined;
    const from = me.lastHurtFrom;
    if (!o || o.squad === me.squad || !from) return;
    const sigma = 0.6 + hdistance(me.pos, from) * 0.1;
    const guess = vec(from.x + this.rng.gaussian() * sigma, from.y, from.z + this.rng.gaussian() * sigma);
    this.hurtAt = sim.time;
    this.hurtFrom = guess;
    const c = this.ensure(attacker);
    c.firedAt = sim.time;
    if (c.visible || sim.time - c.seenAt < 0.5) return;
    copy(c.pos, guess);
    c.vel.x = c.vel.y = c.vel.z = 0;
    c.error = sigma * 1.5;
    c.updatedAt = sim.time;
    c.source = 'hurt';
  }

  /** One of my rounds broke this enemy's shield. */
  cracked(sim: Sim, victim: number): void {
    const c = this.contacts.get(victim);
    if (c) c.crackedAt = sim.time;
  }

  /** A squad report or sensor footprint: second-hand and a little off. */
  told(sim: Sim, id: number, pos: Vec3, downed: boolean, at: number, error: number): void {
    const o = sim.actor(id);
    if (!o || o.life === 'out') return;
    const c = this.ensure(id);
    if (c.visible || at <= c.updatedAt + 0.25) return;
    copy(c.pos, pos);
    c.pos.x += this.rng.gaussian() * error * 0.5;
    c.pos.z += this.rng.gaussian() * error * 0.5;
    c.vel.x = c.vel.y = c.vel.z = 0;
    setDowned(c, downed, at);
    c.error = error;
    c.updatedAt = at;
    c.source = 'told';
  }

  /** Drop eliminated enemies (announced to all) and memories that have gone cold. */
  forget(sim: Sim): void {
    for (const c of this.contacts.values()) {
      const o = sim.actor(c.id);
      if (!o || o.life === 'out' || sim.time - c.updatedAt > (c.downed ? 9 : 14)) this.contacts.delete(c.id);
    }
    for (const id of this.devices.keys()) if (!sim.devices.some((d) => d.id === id)) this.devices.delete(id);
    for (const id of this.wakes) if (!sim.wakes.some((w) => w.id === id)) this.wakes.delete(id);
    for (const id of this.ribbons.keys()) if (!sim.wakes.some((w) => w.id === id)) this.ribbons.delete(id);
    for (const id of this.lanes) if (!sim.devices.some((d) => d.id === id)) this.lanes.delete(id);
  }
}

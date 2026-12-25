/**
 * Turns a destination into movement buttons: the navigation follower for travel (direct steering
 * when it has no route), plus sidesteps, spacing, trip-thread hops, sensor creeping, and riding
 * or launching wakes.
 */
import { ABILITY } from '../config/abilities';
import { MOVE } from '../config/tuning';
import { WEAPONS } from '../config/weapons';
import type { Vec3 } from '../core/math';
import { clone, closestSegmentT, flatForward, flatRight, hdir, hdistance, hlength, lerp, vec, yawFromDir } from '../core/math';
import type { Rng } from '../core/rng';
import { Btn } from '../sim/commands';
import type { Command } from '../sim/commands';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import { wakeReady } from '../sim/wake';
import { Flag } from '../world/brush';
import { createFollower } from './nav';
import type { NavGraph, NavStats, PathFollower } from './nav';
import type { KnownDevice, SeenWake } from './perception';
import { pressFor } from './press';
import { turned, walkable } from './tactics';

/** Flat-out sprint speed with what is in hand. */
function fullSprint(a: Actor): number {
  const w = a.holstered ? null : a.weapons[a.active];
  return (a.holstered ? MOVE.holsteredSprintSpeed : MOVE.sprintSpeed) * (w ? WEAPONS[w.id].moveMult : 1);
}

export interface Travel {
  moving: boolean;
  arrived: boolean;
  /** Yaw the body must face for the current action, or null. */
  faceYaw: number | null;
  travelYaw: number | null;
}

const ARRIVED: Travel = { moving: false, arrived: true, faceYaw: null, travelYaw: null };
const DETOURS = [0, 0.5, -0.5, 1.1, -1.1, 1.8, -1.8];
const BODY = (MOVE.standHeight - 0.45) / 2;

/** Express a world direction as stick input for a body facing `yaw`. */
export function writeMove(cmd: Command, yaw: number, dir: Vec3): void {
  const f = flatForward(yaw);
  const r = flatRight(yaw);
  const len = Math.max(1, Math.hypot(dir.x, dir.z));
  cmd.moveY = (dir.x * f.x + dir.z * f.z) / len;
  cmd.moveX = (dir.x * r.x + dir.z * r.z) / len;
}

/** The world direction a command's stick input means for a body facing `yaw`. */
export function moveDir(cmd: Command, yaw: number): Vec3 {
  const f = flatForward(yaw);
  const r = flatRight(yaw);
  return vec(f.x * cmd.moveY + r.x * cmd.moveX, 0, f.z * cmd.moveY + r.z * cmd.moveX);
}

/** Do the segments a0-a1 and b0-b1 cross when seen from above? */
function crosses(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3): boolean {
  const rx = a1.x - a0.x;
  const rz = a1.z - a0.z;
  const sx = b1.x - b0.x;
  const sz = b1.z - b0.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((b0.x - a0.x) * sz - (b0.z - a0.z) * sx) / den;
  const u = ((b0.x - a0.x) * rz - (b0.z - a0.z) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

export class Steering {
  private readonly follower: PathFollower;
  /** The point asked for, and the standable point actually walked to. */
  private asked: Vec3 | null = null;
  private dest: Vec3 | null = null;
  private stop = 0.5;
  private side = 1;
  private strafeSide = 1;
  private strafeUntil = 0;
  private mark = vec();
  private markAt = 0;
  private stuck = 0;
  private launching: { jumped: boolean; at: number; yaw: number } | null = null;
  /** The last step found the body already there: whatever is left of an old route means nothing. */
  private there = false;
  private nextLaunchCheck = 0;

  constructor(private readonly nav: NavGraph, stats: NavStats, private readonly rng: Rng) {
    this.follower = createFollower(nav, stats);
  }

  setDestination(p: Vec3 | null, stop: number): void {
    if (!p) {
      if (this.dest) this.follower.setDestination(null);
      this.asked = this.dest = null;
      this.stuck = 0;
      return;
    }
    if (this.asked && hdistance(this.asked, p) < 0.75 && Math.abs(this.asked.y - p.y) < 0.75 && stop === this.stop) return;
    this.asked = clone(p);
    // A point inside a wall or off the edge can never be reached: go to the closest footing instead.
    const near = this.nav.nearest(p);
    this.dest = near && (hdistance(near, p) > 0.8 || Math.abs(near.y - p.y) > 1.2) ? near : clone(p);
    this.stop = stop;
    this.follower.setDestination(this.dest, stop);
  }

  destination(): Vec3 | null {
    return this.dest;
  }

  /** Remaining route for the debug overlay. */
  path(): Vec3[] {
    if (this.there) return this.dest ? [clone(this.dest)] : [];
    const route = this.follower.path().map((w) => clone(w.pos));
    return route.length || !this.dest ? route : [clone(this.dest)];
  }

  /**
   * Running up to or making a leap or climb on the route: stopping to shoot now would cost the
   * sprint and drop the bot short.
   */
  committed(me: Actor): boolean {
    // Once arrived the follower is not stepped, so whatever is left of its route means nothing.
    if (!this.dest || this.arrived(me, this.dest)) return false;
    const [next, after] = this.follower.path();
    if (!next) return false;
    if (next.action === 'jump') return hdistance(me.pos, next.pos) < 10;
    if (after?.action === 'jump') return hdistance(me.pos, next.pos) < 7;
    return next.action === 'mantle' && hdistance(me.pos, next.pos) < 2.5;
  }

  private arrived(me: Actor, dest: Vec3): boolean {
    return hdistance(me.pos, dest) <= this.stop + 0.15 && Math.abs(me.pos.y - dest.y) < 1.7;
  }

  /** True when no progress has been made for a few seconds. */
  get stalled(): boolean {
    return this.stuck >= 3;
  }

  travel(sim: Sim, me: Actor, cmd: Command, viewYaw: number, sprint: boolean, crouch: boolean): Travel {
    const dest = this.dest;
    this.there = !!dest && this.arrived(me, dest);
    if (!dest || this.there) {
      this.stuck = 0;
      return ARRIVED;
    }
    if (sim.time - this.markAt > 1) {
      if (hdistance(me.pos, this.mark) < 0.4) {
        this.stuck++;
        this.side = -this.side;
      } else this.stuck = 0;
      this.mark = clone(me.pos);
      this.markAt = sim.time;
    }
    const r = this.follower.step(sim, me, cmd, { viewYaw, sprint, crouch });
    if (this.follower.path().length > 0) return r;
    return this.direct(sim, me, cmd, viewYaw, dest, sprint, crouch);
  }

  /** No route from the follower: head straight there without walking off edges. */
  private direct(sim: Sim, me: Actor, cmd: Command, viewYaw: number, dest: Vec3, sprint: boolean, crouch: boolean): Travel {
    const dir = hdir(me.pos, dest);
    for (const off of DETOURS) {
      const d = turned(dir, off * this.side);
      if (!this.footing(sim, me.pos, d)) continue;
      const block = this.blocked(sim, me.pos, d);
      if (block === 'wall') continue;
      if ((block === 'ledge' || this.stuck >= 2) && me.move.grounded && !(me.heldButtons & Btn.Jump)) {
        cmd.held |= Btn.Jump;
        cmd.pressed |= Btn.Jump;
      }
      writeMove(cmd, viewYaw, d);
      if (sprint && cmd.moveY >= MOVE.sprintForwardThreshold) cmd.held |= Btn.Sprint;
      if (crouch) cmd.held |= Btn.Crouch;
      this.openDoor(sim, me, cmd, d);
      return { moving: true, arrived: false, faceYaw: null, travelYaw: yawFromDir(d) };
    }
    this.side = -this.side;
    return { moving: false, arrived: false, faceYaw: null, travelYaw: null };
  }

  private openDoor(sim: Sim, me: Actor, cmd: Command, d: Vec3): void {
    for (const door of sim.doors) {
      if (door.open) continue;
      const at = sim.map.doors[door.id]!.center;
      if (hdistance(me.pos, at) > 1.8 || Math.abs(me.pos.y - at.y) > 1.5) continue;
      const to = hdir(me.pos, at);
      if (to.x * d.x + to.z * d.z < 0.3) continue;
      pressFor(sim, me, cmd, 'door', door.id);
    }
  }

  private footing(sim: Sim, pos: Vec3, d: Vec3): boolean {
    return sim.world.groundAt(pos.x + d.x * 0.9, pos.y + 0.6, pos.z + d.z * 0.9, 2.1) !== null;
  }

  private blocked(sim: Sim, pos: Vec3, d: Vec3): 'wall' | 'ledge' | null {
    const from = vec(pos.x, pos.y + 0.45 + BODY, pos.z);
    const hit = sim.world.trace(from, vec(from.x + d.x * 0.6, from.y, from.z + d.z * 0.6), MOVE.radius - 0.05, BODY, Flag.Solid);
    if (hit.fraction >= 1) return null;
    const over = vec(pos.x, pos.y + 2, pos.z);
    return sim.world.lineClear(over, vec(over.x + d.x, over.y, over.z + d.z), Flag.Solid) ? 'ledge' : 'wall';
  }

  /** Sidestep across the line to `toward`, staying on solid ground near the anchor spot. */
  strafe(sim: Sim, me: Actor, cmd: Command, viewYaw: number, toward: Vec3, interval: [number, number], anchor: Vec3 | null): void {
    const f = hdir(me.pos, toward);
    if (!f.x && !f.z) return;
    if (sim.time >= this.strafeUntil) {
      if (this.rng.chance(0.75)) this.strafeSide = -this.strafeSide;
      this.strafeUntil = sim.time + this.rng.range(interval[0], interval[1]);
    }
    for (let i = 0; i < 2; i++) {
      const d = vec(-f.z * this.strafeSide, 0, f.x * this.strafeSide);
      if (anchor && hdistance(me.pos, anchor) > 1.8) {
        const back = hdir(me.pos, anchor);
        d.x = d.x * 0.3 + back.x;
        d.z = d.z * 0.3 + back.z;
      }
      if (this.footing(sim, me.pos, d) && !this.blocked(sim, me.pos, d)) {
        writeMove(cmd, viewYaw, d);
        return;
      }
      this.strafeSide = -this.strafeSide;
    }
  }

  /** Do not stand inside each other (or clog a doorway). */
  separate(sim: Sim, me: Actor, cmd: Command, viewYaw: number, others: readonly Actor[]): void {
    if (this.firstOnCable(sim, me, others)) return;
    let px = 0;
    let pz = 0;
    for (const o of others) {
      if (o.id === me.id || o.life === 'out') continue;
      const dx = me.pos.x - o.pos.x;
      const dz = me.pos.z - o.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.4 || d < 1e-3 || Math.abs(me.pos.y - o.pos.y) > 1) continue;
      px += (dx / d) * (1.4 - d);
      pz += (dz / d) * (1.4 - d);
    }
    if (!px && !pz) return;
    const cur = moveDir(cmd, viewYaw);
    const next = vec(cur.x + px * 0.8, 0, cur.z + pz * 0.8);
    // Room is never worth walking into something for: two abreast at a doorway would hold each other
    // against its jambs for good. Left on its own course, a body slides off such an edge.
    if (this.footing(sim, me.pos, next) && !this.against(sim, me.pos, next)) writeMove(cmd, viewYaw, next);
  }

  /** Would a short step this way run the body into something solid? */
  private against(sim: Sim, pos: Vec3, d: Vec3): boolean {
    const len = Math.hypot(d.x, d.z);
    if (len < 1e-3) return false;
    const from = vec(pos.x, pos.y + 0.45 + BODY, pos.z);
    const to = vec(from.x + (d.x / len) * 0.2, from.y, from.z + (d.z / len) * 0.2);
    return sim.world.trace(from, to, MOVE.radius, BODY, Flag.Solid).fraction < 1;
  }

  /**
   * Lining up to take a cable with nobody nearer to its end: stand the ground. Two who both gave
   * way there would hold each other off the grab for good.
   */
  private firstOnCable(sim: Sim, me: Actor, others: readonly Actor[]): boolean {
    const next = this.follower.path()[0];
    const cable = next?.action === 'cable' && next.ref !== undefined ? sim.map.cables[next.ref] : undefined;
    if (!cable) return false;
    const end = hdistance(me.pos, cable.a) < hdistance(me.pos, cable.b) ? cable.a : cable.b;
    const mine = hdistance(me.pos, end);
    return mine < 1.5 && !others.some((o) => {
      if (o.id === me.id || o.life !== 'alive' || Math.abs(o.pos.y - me.pos.y) > 1) return false;
      const theirs = hdistance(o.pos, end);
      return theirs < mine || (theirs === mine && o.id < me.id);
    });
  }

  /** Jump a seen trip thread; creep past a seen sensor. */
  counter(me: Actor, cmd: Command, viewYaw: number, devices: ReadonlyMap<number, KnownDevice>, creep: boolean): void {
    if (!devices.size) return;
    const d = moveDir(cmd, viewYaw);
    const len = hlength(d);
    for (const dev of devices.values()) {
      if (dev.kind === 'thread' && dev.end && len > 0.3 && me.move.grounded && Math.abs(dev.pos.y - me.pos.y - 0.5) < 0.8) {
        const ahead = vec(me.pos.x + (d.x / len) * 1.1, me.pos.y, me.pos.z + (d.z / len) * 1.1);
        if (crosses(me.pos, ahead, dev.pos, dev.end)) {
          cmd.held |= Btn.Jump;
          cmd.pressed |= Btn.Jump;
        }
      } else if (dev.kind === 'sensor' && creep && hdistance(me.pos, dev.pos) < ABILITY.sensorRadius + 0.5) {
        cmd.held &= ~Btn.Sprint;
        // Slowing first avoids turning the crouch into a (loud) slide.
        if (hlength(me.vel) < MOVE.slideEntrySpeed - 0.5) cmd.held |= Btn.Crouch;
      }
    }
  }

  /**
   * Bend travel onto a perceived wake or gust running the same way (the boost itself is the
   * sim's), unless it carries the rider in among remembered hostiles. A rival's wake counts only as
   * far as it has been seen. An enemy's gust is fair to chase them along, and so is the one wake the
   * bot has decided to chase them down (`chased`). Returns the yaw it is now steering, so the body
   * can face that way.
   */
  ride(
    sim: Sim, me: Actor, cmd: Command, viewYaw: number,
    known: { wakes: ReadonlySet<number>; lanes: ReadonlySet<number>; ribbons: ReadonlyMap<number, SeenWake> },
    hot: readonly Vec3[], chasing = false, chased: number | null = null,
  ): number | null {
    const d = moveDir(cmd, viewYaw);
    const len = hlength(d);
    if (len < 0.6 || !me.move.sprinting) return null;
    const dir = vec(d.x / len, 0, d.z / len);
    // Judge against where we are bound, not this tick's legs: once a little off its line the route
    // follower pulls hard back toward it, and that must not knock the rider out of the lane.
    const bound = this.dest && hdistance(me.pos, this.dest) > 4 ? hdir(me.pos, this.dest) : dir;
    const risky = (end: Vec3): boolean => hot.some((h) => hdistance(h, end) < 12);
    for (const w of sim.wakes) {
      if (w.creator === me.id || w.until - sim.time < 0.8) continue;
      const seen = w.squad === me.squad ? undefined : known.ribbons.get(w.id);
      if (w.squad === me.squad ? !known.wakes.has(w.id) : !seen) continue;
      const head = seen?.head ?? w.points.length - 1;
      if (w.id !== chased && risky(w.points[head]!)) continue;
      for (let i = 0; i < head; i++) {
        if (seen && !(seen.points.has(i) && seen.points.has(i + 1))) continue;
        const yaw = this.joinLane(me, cmd, viewYaw, bound, w.points[i]!, w.points[i + 1]!);
        if (yaw !== null) return yaw;
      }
    }
    for (const g of sim.devices) {
      if (g.kind !== 'gust' || !g.end || !known.lanes.has(g.id) || g.until - sim.time < 0.8) continue;
      if (risky(g.end) && !(chasing && g.squad !== me.squad)) continue;
      const yaw = this.joinLane(me, cmd, viewYaw, bound, g.pos, g.end);
      if (yaw !== null) return yaw;
    }
    return null;
  }

  /** Steer onto the stretch from `a` to `b` if it is close by and runs the way we are going. */
  private joinLane(me: Actor, cmd: Command, viewYaw: number, bound: Vec3, a: Vec3, b: Vec3): number | null {
    const seg = hdir(a, b);
    if (seg.x * bound.x + seg.z * bound.z < 0.8) return null;
    const c = lerp(a, b, closestSegmentT(a, b, me.pos));
    if (hdistance(c, me.pos) > 2.2 || Math.abs(c.y - me.pos.y) > 1) return null;
    const to = hdir(me.pos, vec(c.x + seg.x * 2, c.y, c.z + seg.z * 2));
    if (to.x * bound.x + to.z * bound.z < 0.6) return null;
    const go = vec(to.x * 0.7 + bound.x * 0.3, 0, to.z * 0.7 + bound.z * 0.3);
    writeMove(cmd, viewYaw, go);
    return yawFromDir(go);
  }

  /** Consider a sprint-slide-jump on a long straight run so teammates can ride the wake. */
  maybeLaunch(sim: Sim, me: Actor, yaw: number): void {
    const m = me.move;
    if (this.launching || sim.time < this.nextLaunchCheck) return;
    this.nextLaunchCheck = sim.time + 0.5;
    if (!sim.options.wakes || sim.time < me.wakeReadyAt || !m.sprinting || !m.slideReady || !m.grounded || m.needsReground) return;
    // At full stride for what is in hand: a Kiln sprints slower than the rest and still slides into a wake.
    if (hlength(me.vel) < fullSprint(me) * MOVE.slideRegainFraction) return;
    const f = flatForward(yaw);
    // Slide a few metres, then about seven in the air.
    const end = vec(me.pos.x + f.x * 11, me.pos.y, me.pos.z + f.z * 11);
    if (walkable(sim, me.pos, end)) this.launching = { jumped: false, at: sim.time, yaw };
  }

  /** The yaw a wake launch in progress needs, or null. */
  get launchYaw(): number | null {
    return this.launching?.yaw ?? null;
  }

  cancelLaunch(): void {
    this.launching = null;
  }

  /** Drive the crouch-slide-jump; returns true while it owns the movement buttons. */
  launch(sim: Sim, me: Actor, cmd: Command, viewYaw: number): boolean {
    const l = this.launching;
    if (!l) return false;
    const t = sim.time - l.at;
    if (t > 1.3 || (l.jumped && t > 0.15) || (!l.jumped && t > 0.15 && !me.move.sliding)) {
      this.launching = null;
      return false;
    }
    writeMove(cmd, viewYaw, flatForward(l.yaw));
    cmd.held &= ~(Btn.Sprint | Btn.Jump);
    cmd.pressed &= ~Btn.Jump;
    if (!l.jumped) {
      // Crouch stays held through the jump press, or the slide would end first and leave no wake.
      cmd.held |= Btn.Crouch;
      if (wakeReady(sim, me)) {
        cmd.held |= Btn.Jump;
        cmd.pressed |= Btn.Jump;
        l.jumped = true;
        l.at = sim.time;
      }
    } else cmd.held |= Btn.Sprint;
    return true;
  }
}

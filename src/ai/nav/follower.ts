/**
 * Walks a navigation path using only the normal command interface: movement axes relative to
 * the yaw the body will face, plus sprint, crouch, jump and interact. It never turns the view;
 * it asks for a facing (faceYaw) when an action needs one.
 */
import { DT } from '../../config/game';
import { MOVE } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { clamp, clone, hdistance, hlength, vec, wrapAngle } from '../../core/math';
import { Btn } from '../../sim/commands';
import type { Command } from '../../sim/commands';
import { cableInReach, canStand } from '../../sim/movement';
import type { Sim } from '../../sim/sim';
import type { Actor } from '../../sim/types';
import { pressFor } from '../press';
import { flightTime } from './geom';
import { NavMesh } from './mesh';
import type { FollowOptions, FollowResult, NavGraph, NavStats, PathFollower, Waypoint } from './types';

/** Stage of the current waypoint's action. */
type Phase = 'go' | 'retreat' | 'air' | 'mantle' | 'grab' | 'ride' | 'exit';

interface Ctx {
  sim: Sim;
  actor: Actor;
  cmd: Command;
  opts: FollowOptions;
  out: FollowResult;
}

interface Penalty {
  x: number;
  y: number;
  z: number;
  r: number;
  until: number;
}

/** Search allowance for a downed actor: far more ground than a crawl covers before bleeding out. */
const CRAWL_NODES = 4000;

const yawTo = (dx: number, dz: number) => Math.atan2(-dx, -dz);
const facing = (viewYaw: number, yaw: number, tolerance: number) => Math.abs(wrapAngle(viewYaw - yaw)) <= tolerance;

/** Write a world-space horizontal direction as movement relative to the view. */
function steer(cmd: Command, viewYaw: number, dx: number, dz: number, amount: number): void {
  const s = Math.sin(viewYaw);
  const c = Math.cos(viewYaw);
  cmd.moveY = clamp((-dx * s - dz * c) * amount, -1, 1);
  cmd.moveX = clamp((dx * c - dz * s) * amount, -1, 1);
}

function press(cmd: Command, button: number): void {
  cmd.held |= button;
  cmd.pressed |= button;
}

class Follower implements PathFollower {
  private readonly nav: NavGraph;
  private readonly mesh: NavMesh | null;
  private readonly stats: NavStats | undefined;

  private dest: Vec3 | null = null;
  private stop = 0.5;
  private sim: Sim | null = null;

  private route: Waypoint[] = [];
  /** Cached result of path(). */
  private view: Waypoint[] | null = null;
  /** Waypoints that must be walked through, not cut: the start of a jump's run-up. */
  private readonly runUps = new WeakSet<Waypoint>();
  private steppedAt = -100;
  /** Path length from each waypoint to the end. */
  private suffix: number[] = [];
  private index = 0;
  /** Where the current segment starts (the takeoff of a special action). */
  private from: Vec3 = { x: 0, y: 0, z: 0 };
  private planned: Vec3 | null = null;
  private planAt = -100;
  /** How far the end of the route is from the destination. */
  private gap = 0;
  private wantPlan = false;
  private noPath = false;

  private phase: Phase = 'go';
  private phaseAt = 0;
  private tries = 0;
  private settled = false;
  /** The current jump leg's approach direction has been looked at. */
  private lined = false;

  private arrived = false;
  private best = Infinity;
  private bestAt = 0;
  private stallCount = 0;
  private stallMark = Infinity;
  private gaveUp: Vec3 | null = null;
  private gaveUpAt = 0;
  private penalties: Penalty[] = [];
  private falling = false;
  private groundY = 0;
  private readonly last: Vec3 = { x: 0, y: 0, z: 0 };
  private doorPressAt = -100;
  private queuedSince = -1;
  /** Standing by for the caller to turn the body: since when, and the last tick it was so. */
  private waitSince = -1;
  private waitTick = -1;
  private nudgeUntil = 0;
  private nudge = { x: 0, z: 0 };
  /** Where and when the body last got anywhere. */
  private freeAt = 0;
  private readonly freePos = vec();

  constructor(nav: NavGraph, stats?: NavStats) {
    this.nav = nav;
    this.mesh = nav instanceof NavMesh ? nav : null;
    this.stats = stats;
  }

  setDestination(p: Vec3 | null, stopDistance = 0.5): void {
    if (!p) {
      this.dest = null;
      this.reset();
      return;
    }
    this.stop = Math.max(0.05, stopDistance);
    if (this.dest && this.planned && hdistance(p, this.planned) + Math.abs(p.y - this.planned.y) > 0.5) this.arrived = false;
    this.dest = clone(p);
    if (this.gaveUp && hdistance(p, this.gaveUp) + Math.abs(p.y - this.gaveUp.y) > 1.5) {
      this.gaveUp = null;
      this.stallCount = 0;
    }
  }

  destination(): Vec3 | null {
    return this.dest;
  }

  /** Waypoints still ahead. Read only: the array is reused until the route changes. */
  path(): Waypoint[] {
    return (this.view ??= this.route.slice(this.index));
  }

  private reset(): void {
    this.route = [];
    this.view = null;
    this.suffix = [];
    this.index = 0;
    this.planned = null;
    this.planAt = -100;
    this.wantPlan = false;
    this.noPath = false;
    this.phase = 'go';
    this.tries = 0;
    this.arrived = false;
    this.stallCount = 0;
    this.stallMark = Infinity;
    this.best = Infinity;
    this.gaveUp = null;
    this.penalties = [];
    this.falling = false;
    this.queuedSince = -1;
    this.waitSince = -1;
    this.waitTick = -1;
    this.nudgeUntil = 0;
  }

  step(sim: Sim, actor: Actor, cmd: Command, opts: FollowOptions): FollowResult {
    const out: FollowResult = { moving: false, arrived: false, faceYaw: null, travelYaw: null, stalled: false };
    if (sim !== this.sim) {
      // A new round: keep the destination, forget everything learned in the old one.
      this.reset();
      this.sim = sim;
      this.doorPressAt = -100;
      clonePos(this.last, actor.pos);
      this.groundY = actor.pos.y;
      this.free(actor, sim.time);
    }
    const dest = this.dest;
    if (!dest) {
      out.arrived = true;
      return out;
    }
    if (actor.life === 'out') return out;
    const now = sim.time;
    const m = actor.move;
    if (now - this.steppedAt > 0.25) {
      // Not driven for a while (the caller had other business): restart the progress clock.
      this.bestAt = now;
      this.best = Infinity;
      this.free(actor, now);
      if (this.phase !== 'go' && m.grounded) {
        this.phase = 'go';
        this.tries = 0;
        this.settled = false;
      }
    }
    this.steppedAt = now;
    // Teleported (out-of-bounds recovery): the old route no longer applies.
    if (hdistance(actor.pos, this.last) > 3) {
      this.wantPlan = true;
      this.phase = 'go';
    }
    clonePos(this.last, actor.pos);
    if (actor.interaction || m.forced || actor.dive) {
      this.bestAt = now;
      return out;
    }
    const ctx: Ctx = { sim, actor, cmd, opts, out };
    this.watchFalls(ctx);

    const busy = this.phase !== 'go' && this.phase !== 'retreat';
    if (!busy && !m.mantle && !m.cable) {
      if (this.checkArrived(actor, dest)) {
        out.arrived = true;
        this.stallCount = 0;
        this.bestAt = now;
        return out;
      }
      if (this.planDue(ctx, dest)) this.plan(ctx, dest);
      if (this.crowdedOut(ctx)) {
        this.arrived = out.arrived = true;
        this.stallCount = 0;
        this.bestAt = now;
        return out;
      }
    }
    if (this.index >= this.route.length) {
      out.stalled = this.noPath || this.gaveUp !== null;
      // Riding a cable nothing asked for: let go.
      if (m.cable) press(cmd, Btn.Crouch);
      return out;
    }
    if (this.phase === 'go') this.advance(ctx);
    const wp = this.route[this.index];
    if (!wp) return out;
    if (m.cable && wp.action !== 'cable') press(cmd, Btn.Crouch);
    switch (wp.action) {
      case 'jump': this.jump(ctx, wp); break;
      case 'mantle': this.mantle(ctx, wp); break;
      case 'drop': this.drop(ctx, wp); break;
      case 'cable': this.cable(ctx, wp); break;
      default: this.walk(ctx, wp);
    }
    this.watchProgress(ctx);
    return out;
  }

  // ------------------------------------------------------------ planning

  private checkArrived(actor: Actor, dest: Vec3): boolean {
    let within = this.stop + (this.arrived ? 0.4 : 0);
    // The end of the route is as close as the destination can be approached.
    if (this.route.length && this.index >= this.route.length && this.planned && hdistance(dest, this.planned) < 0.5) {
      within = Math.max(within, this.gap + 0.35);
    }
    const hd = hdistance(actor.pos, dest);
    this.arrived = hd <= within && Math.abs(actor.pos.y - dest.y) <= 1.3 && (actor.move.grounded || this.stop >= 1);
    return this.arrived;
  }

  /** How near the end of the route, on its last leg, the body is (Infinity elsewhere). */
  private toEnd(actor: Actor): number {
    const end = this.route[this.route.length - 1];
    if (!end || this.index !== this.route.length - 1 || end.action !== 'walk') return Infinity;
    return Math.abs(actor.pos.y - end.pos.y) < 1 ? hdistance(actor.pos, end.pos) : Infinity;
  }

  /** Someone is already standing where this route ends: close by is as good as it gets. */
  private crowdedOut(ctx: Ctx): boolean {
    const { sim, actor } = ctx;
    if (this.toEnd(actor) > 1) return false;
    const end = this.route[this.route.length - 1]!.pos;
    // Downed bodies do not count: the route may well be there to reach one.
    return sim.actors.some((b) => b !== actor && b.life === 'alive' && hdistance(b.pos, end) < 0.6 && Math.abs(b.pos.y - end.y) < 1);
  }

  /** Running at a ledge or gap: too late for second thoughts, momentum would carry it over. */
  private committed(actor: Actor): boolean {
    const wp = this.route[this.index];
    if (!wp || (wp.action !== 'drop' && wp.action !== 'jump')) return false;
    const dx = wp.pos.x - this.from.x;
    const dz = wp.pos.z - this.from.z;
    const toward = (actor.vel.x * dx + actor.vel.z * dz) / (Math.hypot(dx, dz) || 1);
    return toward > 2 && hdistance(actor.pos, this.from) < 1.5;
  }

  private planDue(ctx: Ctx, dest: Vec3): boolean {
    const { sim, actor, opts } = ctx;
    const now = sim.time;
    if (this.gaveUp) {
      if (now - this.gaveUpAt < 4) return false;
      this.gaveUp = null;
      this.stallCount = 0;
      return true;
    }
    if (this.noPath) return now - this.planAt > 1;
    if (!this.route.length || this.wantPlan) return true;
    if (!actor.move.grounded || this.committed(actor)) return false;
    if (this.index >= this.route.length) return now - this.planAt > 0.5;
    if (this.planned && now - this.planAt > 0.35) {
      const moved = hdistance(dest, this.planned) + Math.abs(dest.y - this.planned.y);
      if (moved > Math.max(0.75, this.remaining(actor) * 0.12)) return true;
    }
    if (opts.avoid && now - this.planAt > 1.5 + (actor.id % 7) * 0.1) return true;
    return this.offRoute(actor) > 2.5;
  }

  private plan(ctx: Ctx, dest: Vec3): void {
    const { sim, actor, opts } = ctx;
    if (!actor.move.grounded && this.route.length) return;
    if (this.mesh && !this.mesh.allowPlan(sim)) return;
    this.wantPlan = false;
    this.planAt = sim.time;
    this.planned = clone(dest);
    this.penalties = this.penalties.filter((p) => p.until > sim.time);
    const penalties = this.penalties;
    const avoid = penalties.length || opts.avoid
      ? (p: Vec3) => {
          let cost = opts.avoid?.(p) ?? 0;
          for (const q of penalties) if (hdistance(p, q) < q.r && Math.abs(p.y - q.y) < 1.5) cost += 6;
          return cost;
        }
      : undefined;
    // A crawl is short: somewhere it cannot walk to must not cost a search of the whole map.
    const crawl = actor.life !== 'alive';
    const path = this.nav.findPath(actor.pos, dest, avoid, { walkOnly: crawl, maxNodes: crawl ? CRAWL_NODES : undefined });
    this.phase = 'go';
    this.tries = 0;
    this.lined = false;
    this.best = Infinity;
    this.bestAt = sim.time;
    this.index = 0;
    clonePos(this.from, actor.pos);
    this.noPath = !path;
    this.route = path ?? [];
    this.view = null;
    this.addRunUps(actor.pos);
    this.suffix = new Array<number>(this.route.length).fill(0);
    for (let i = this.route.length - 2; i >= 0; i--) {
      const a = this.route[i]!.pos;
      const b = this.route[i + 1]!.pos;
      this.suffix[i] = this.suffix[i + 1]! + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
    const end = this.route[this.route.length - 1];
    this.gap = end ? hdistance(end.pos, dest) : 0;
  }

  /** Come at a gap in line with the jump: add a point behind the takeoff when the route turns there. */
  private addRunUps(start: Vec3): void {
    const mesh = this.mesh;
    if (!mesh) return;
    const route = this.route;
    for (let i = 0; i + 1 < route.length; i++) {
      const jump = route[i + 1]!;
      if (jump.action !== 'jump' || route[i]!.action !== 'walk') continue;
      const take = route[i]!.pos;
      const prev = i > 0 ? route[i - 1]!.pos : start;
      const len = hdistance(take, jump.pos) || 1;
      const ux = (jump.pos.x - take.x) / len;
      const uz = (jump.pos.z - take.z) / len;
      const came = hdistance(prev, take);
      if (came > 0.8 && ((take.x - prev.x) * ux + (take.z - prev.z) * uz) / came > 0.9) continue;
      const x = take.x - ux * 1.4;
      const z = take.z - uz * 1.4;
      const y = mesh.support(x, z, take.y - 0.45, take.y + 0.42);
      if (Number.isNaN(y)) continue;
      const back: Waypoint = { pos: { x, y, z }, action: 'walk' };
      if (!mesh.lineOpen(back.pos, take) || (came > 0.3 && !mesh.lineOpen(prev, back.pos))) continue;
      this.runUps.add(back);
      route.splice(i, 0, back);
      i++;
    }
  }

  private remaining(actor: Actor): number {
    const wp = this.route[this.index];
    if (!wp) return 0;
    return Math.hypot(wp.pos.x - actor.pos.x, wp.pos.y - actor.pos.y, wp.pos.z - actor.pos.z) + this.suffix[this.index]!;
  }

  private offRoute(actor: Actor): number {
    const wp = this.route[this.index];
    if (!wp || wp.action === 'cable' || wp.action === 'jump') return 0;
    const ax = this.from.x, az = this.from.z;
    const dx = wp.pos.x - ax, dz = wp.pos.z - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 1e-6 ? clamp(((actor.pos.x - ax) * dx + (actor.pos.z - az) * dz) / l2, 0, 1) : 0;
    return Math.hypot(actor.pos.x - ax - dx * t, actor.pos.z - az - dz * t);
  }

  private next(): void {
    const wp = this.route[this.index]!;
    clonePos(this.from, wp.pos);
    this.index++;
    this.view = null;
    this.phase = 'go';
    this.tries = 0;
    this.settled = false;
    this.lined = false;
  }

  private setPhase(ctx: Ctx, phase: Phase): void {
    this.phase = phase;
    this.phaseAt = ctx.sim.time;
  }

  /** Move on past walking waypoints that are reached (or can safely be cut). */
  private advance(ctx: Ctx): void {
    const { actor } = ctx;
    for (;;) {
      const wp = this.route[this.index];
      if (!wp || (wp.action !== 'walk' && wp.action !== 'slide' && wp.action !== 'door')) return;
      const after = this.route[this.index + 1];
      const special = !!after && (after.action === 'jump' || after.action === 'mantle' || after.action === 'cable');
      const hd = hdistance(actor.pos, wp.pos);
      // Not there yet if still a step below (or above): the next leg is walkable from that height.
      const rise = Math.abs(wp.pos.y - actor.pos.y);
      if (rise > (actor.move.grounded ? 0.25 : 0.9)) return;
      let done = hd < (special ? 0.45 : 0.3);
      let cut = false;
      if (!done && !special && hd < 0.7) {
        const dx = wp.pos.x - this.from.x, dz = wp.pos.z - this.from.z;
        done = (actor.pos.x - wp.pos.x) * dx + (actor.pos.z - wp.pos.z) * dz > 0;
        // Cut the corner when the next leg is a clear straight line from here.
        cut = !done && !!after && !!this.mesh && after.action === wp.action && wp.action !== 'door' && !this.runUps.has(wp) &&
          ctx.sim.tick % 4 === actor.id % 4 && this.mesh.lineOpen(actor.pos, after.pos, wp.action === 'slide');
      }
      if (!done && !cut) return;
      this.next();
      // The leg that was checked starts here, not at the corner that was cut.
      if (cut) clonePos(this.from, actor.pos);
    }
  }

  // ------------------------------------------------------------ actions

  /** The action needs a facing the caller has not given yet (it may be busy aiming). */
  private wait(ctx: Ctx): void {
    if (this.waitTick < ctx.sim.tick - 1) this.waitSince = ctx.sim.time;
    this.waitTick = ctx.sim.tick;
  }

  private walk(ctx: Ctx, wp: Waypoint): void {
    const { sim, actor, cmd, opts, out } = ctx;
    if (this.door(ctx)) return;
    const m = actor.move;
    const after = this.route[this.index + 1];
    const hd = hdistance(actor.pos, wp.pos);
    // Head for a point a little ahead on the leg, not for its far end: the leg is what was checked.
    let tx = wp.pos.x;
    let tz = wp.pos.z;
    const lx = wp.pos.x - this.from.x;
    const lz = wp.pos.z - this.from.z;
    const leg = Math.hypot(lx, lz);
    if (leg > 1.2) {
      const along = ((actor.pos.x - this.from.x) * lx + (actor.pos.z - this.from.z) * lz) / leg;
      // Pushed off the leg (by others, by dodging): come back to it sooner, not at a slant.
      const off = Math.abs((actor.pos.x - this.from.x) * lz - (actor.pos.z - this.from.z) * lx) / leg;
      const ahead = clamp(along + clamp(1.2 - off * 1.6, 0.25, 1.2), 0, leg);
      tx = this.from.x + (lx * ahead) / leg;
      tz = this.from.z + (lz * ahead) / leg;
    }
    const td = Math.hypot(tx - actor.pos.x, tz - actor.pos.z);
    let dx = td > 1e-4 ? (tx - actor.pos.x) / td : 0;
    let dz = td > 1e-4 ? (tz - actor.pos.z) / td : 0;
    let amount = 1;
    const special = !!after && after.action !== 'walk' && after.action !== 'slide' && after.action !== 'door';
    if ((!after || special) && hd < 0.7) amount = clamp(hd / 0.7, 0.35, 1);
    // Nothing straight on past this waypoint (a corner on a ledge, a drop): come up to it slowly.
    let brink = false;
    if (this.mesh && hd < 2.5 && leg > 0.01 && after?.action !== 'jump') {
      brink = Number.isNaN(this.mesh.support(wp.pos.x + lx / leg, wp.pos.z + lz / leg, wp.pos.y - 0.6, wp.pos.y + 0.6, 0.25));
      if (brink) amount = Math.min(amount, clamp(hd / 1.6, 0.5, 1));
    }
    if (sim.time < this.nudgeUntil) {
      dx = this.nudge.x;
      dz = this.nudge.z;
    }
    const apart = this.separate(ctx, wp, dx, dz);
    if (apart) {
      dx = apart.x;
      dz = apart.z;
      amount *= apart.amount;
    }

    const under = wp.action === 'slide';
    const soon = after?.action === 'slide' && hd < 1.5;
    const crouch = opts.crouch || under || (soon && hd < 0.45) || (m.crouched && !canStand(sim, actor));
    if ((under || soon) && m.grounded && !m.sliding && !m.crouched && m.sprinting && hlength(actor.vel) >= MOVE.slideEntrySpeed) {
      press(cmd, Btn.Crouch); // Slide in under the obstacle.
    } else if (crouch) cmd.held |= Btn.Crouch;

    const far = this.remaining(actor);
    const travel = yawTo(dx, dz);
    if (opts.sprint && !crouch && !brink && actor.life === 'alive' && far > 1.2) {
      cmd.held |= Btn.Sprint;
      if (far > 3) out.faceYaw = travel;
    }
    steer(cmd, opts.viewYaw, dx, dz, amount);
    out.moving = true;
    out.travelYaw = travel;
  }

  /** Stop and open a closed door on the path. True while busy with it. */
  private door(ctx: Ctx): boolean {
    const { sim, actor, cmd, opts, out } = ctx;
    for (let j = this.index; j < this.route.length && j < this.index + 3; j++) {
      const wp = this.route[j]!;
      if (wp.action !== 'door' || wp.ref === undefined) continue;
      const state = sim.doors[wp.ref];
      const def = sim.map.doors[wp.ref];
      if (!state || !def || state.open || state.broken) continue;
      const hd = hdistance(actor.pos, def.center);
      if (hd > 1.8 || Math.abs(actor.pos.y - def.center.y) > 1.5) continue;
      const yaw = yawTo(def.center.x - actor.pos.x, def.center.z - actor.pos.z);
      out.faceYaw = yaw;
      out.moving = true;
      if (hd > 1.5) {
        steer(cmd, opts.viewYaw, (def.center.x - actor.pos.x) / hd, (def.center.z - actor.pos.z) / hd, 0.5);
        out.travelYaw = yaw;
      } else steer(cmd, opts.viewYaw, 0, 0, 0);
      if (!facing(opts.viewYaw, yaw, 0.9)) this.wait(ctx);
      else if (sim.time - this.doorPressAt > 0.5 && pressFor(sim, actor, cmd, 'door', wp.ref)) this.doorPressAt = sim.time;
      return true;
    }
    return false;
  }

  /** Step around others, and queue behind a squadmate in a narrow spot. */
  private separate(ctx: Ctx, wp: Waypoint, dx: number, dz: number): { x: number; z: number; amount: number } | null {
    const { sim, actor } = ctx;
    let px = 0;
    let pz = 0;
    let queue = false;
    for (const b of sim.actors) {
      if (b === actor || b.life === 'out') continue;
      const ox = b.pos.x - actor.pos.x;
      const oz = b.pos.z - actor.pos.z;
      if (Math.abs(ox) > 1.2 || Math.abs(oz) > 1.2 || Math.abs(b.pos.y - actor.pos.y) > 1) continue;
      const d = Math.hypot(ox, oz);
      const ahead = ox * dx + oz * dz;
      if (d > 1.2 || ahead < -0.1) continue;
      const side = ox * -dz + oz * dx;
      const s = side > 0.02 ? -1 : side < -0.02 ? 1 : actor.id < b.id ? 1 : -1;
      const w = (1.2 - d) * 0.9;
      px += -dz * s * w;
      pz += dx * s * w;
      if (b.squad === actor.squad && ahead > 0.3 && d < 1 && this.narrow(actor, wp, dx, dz)) queue = true;
    }
    if (!queue) this.queuedSince = -1;
    else if (this.queuedSince < 0) this.queuedSince = sim.time;
    // Never wait forever: after a moment push through.
    const amount = queue && sim.time - this.queuedSince < 1 ? 0.2 : 1;
    if (!px && !pz) return amount < 1 ? { x: dx, z: dz, amount } : null;
    const l = Math.hypot(dx + px, dz + pz) || 1;
    const x = (dx + px) / l;
    const z = (dz + pz) / l;
    if (this.mesh && Number.isNaN(this.mesh.support(actor.pos.x + x * 0.6, actor.pos.z + z * 0.6, actor.pos.y - 0.45, actor.pos.y + 0.45))) {
      return amount < 1 ? { x: dx, z: dz, amount } : null;
    }
    return { x, z, amount };
  }

  private narrow(actor: Actor, wp: Waypoint, dx: number, dz: number): boolean {
    if (wp.action === 'door') return true;
    const mesh = this.mesh;
    if (!mesh) return false;
    const { x, y, z } = actor.pos;
    return !mesh.clear(x - dz * 0.8, y + 0.05, z + dx * 0.8, MOVE.standHeight) ||
      !mesh.clear(x + dz * 0.8, y + 0.05, z - dx * 0.8, MOVE.standHeight);
  }

  private drop(ctx: Ctx, wp: Waypoint): void {
    const { sim, actor, cmd, opts, out } = ctx;
    const m = actor.move;
    const land = wp.pos;
    const hd = hdistance(actor.pos, land);
    if (m.grounded && actor.pos.y < land.y + 0.45) {
      if (actor.pos.y < land.y - 0.7) return this.fail(ctx);
      if (hd < 0.9) {
        this.next();
        const after = this.route[this.index];
        if (after) this.walk(ctx, after);
        return;
      }
    }
    let dx = land.x - actor.pos.x;
    let dz = land.z - actor.pos.z;
    if (hd < 0.3 && m.grounded) {
      // Over the spot but still up on the ledge: keep walking the way we were going.
      dx = land.x - this.from.x;
      dz = land.z - this.from.z;
    }
    const l = Math.hypot(dx, dz) || 1;
    // Crouch when something overhead stops the way out.
    const stuck = m.grounded && hlength(actor.vel) < 0.5 && sim.time - this.bestAt > 0.3;
    if (wp.crouch || stuck || (m.crouched && !canStand(sim, actor))) cmd.held |= Btn.Crouch;
    // Walk off rather than sprint off. In the air keep the stick light (pushing on would grab the
    // nearest ledge on the way down), but pull back when past the landing spot.
    const past = (land.x - actor.pos.x) * (land.x - this.from.x) + (land.z - actor.pos.z) * (land.z - this.from.z) < 0;
    steer(cmd, opts.viewYaw, dx / l, dz / l, m.grounded ? 0.7 : hd <= 0.35 ? 0 : past ? 1 : 0.3);
    out.moving = true;
    out.travelYaw = yawTo(dx, dz);
  }

  private jump(ctx: Ctx, wp: Waypoint): void {
    const { sim, actor, cmd, opts, out } = ctx;
    const m = actor.move;
    const t = this.from;
    const land = wp.pos;
    const len = hdistance(t, land) || 1;
    const ux = (land.x - t.x) / len;
    const uz = (land.z - t.z) / len;
    const rx = actor.pos.x - t.x;
    const rz = actor.pos.z - t.z;
    const along = rx * ux + rz * uz;
    const lateral = rx * -uz + rz * ux;
    const takeoff = wp.takeoff ?? 0;
    const air = flightTime(land.y - t.y) || 0.5;
    const need = clamp((len - takeoff - 0.6) / air, 0, 7.2);
    const sprint = need > 4.6;
    // Short gaps (crate to crate) are taken at the pace they need, so the body does not overshoot.
    const pace = sprint ? 1 : clamp((need + 1.5) / MOVE.runSpeed, 0.45, 1);
    let amount = pace;
    const yaw = yawTo(ux, uz);
    out.faceYaw = yaw;
    out.moving = true;
    /** Ground to back onto behind the takeoff. */
    const room = (d: number) => !this.mesh || !Number.isNaN(this.mesh.support(t.x - ux * d, t.z - uz * d, t.y - 0.45, t.y + 0.45, 0.25));
    if (this.phase === 'go' && !this.lined && m.grounded) {
      this.lined = true;
      // Arriving across the jump line (nowhere to put a run-up point): back off and come straight.
      const speed = hlength(actor.vel);
      if (speed > 2 && actor.vel.x * ux + actor.vel.z * uz < speed * 0.85 && room(1.2)) this.setPhase(ctx, 'retreat');
    }

    let aimX: number;
    let aimZ: number;
    if (this.phase === 'air') {
      // Carry on past the landing spot while short of it; brake once over it.
      const past = sprint || along < len - 0.2 ? 0.4 : 0;
      aimX = land.x + ux * past;
      aimZ = land.z + uz * past;
      amount = 1;
      if (sprint) cmd.held |= Btn.Sprint;
      if (m.grounded && sim.time - this.phaseAt > 0.12) {
        if (actor.pos.y >= land.y - 0.35 && hdistance(actor.pos, land) < 2.2) {
          this.next();
          return;
        }
        if (actor.pos.y >= t.y - 0.4 && along < len * 0.6 && ++this.tries < 3) this.setPhase(ctx, 'go');
        else return this.fail(ctx);
      }
    } else if (this.phase === 'retreat') {
      // Back off for another run-up.
      const back = room(1.6) ? 1.6 : room(0.8) ? 0.8 : 0;
      aimX = t.x - ux * back;
      aimZ = t.z - uz * back;
      amount = 1;
      if (along < 0.5 - back || Math.hypot(aimX - actor.pos.x, aimZ - actor.pos.z) < 0.3 || sim.time - this.phaseAt > 1) this.setPhase(ctx, 'go');
    } else if (sprint && along > -1.2 && actor.vel.x * ux + actor.vel.z * uz < need * 0.9 &&
      (!facing(opts.viewYaw, yaw, 1.3) || sim.time < m.sprintBlockedUntil || !!actor.heal || !!actor.throwState || !!actor.melee ||
        (actor.heldButtons & Btn.Ads) !== 0)) {
      // No sprint to be had (looking away, just fired, aiming, hands busy): stay back from the edge.
      this.wait(ctx);
      const clear = room(1.2);
      aimX = clear ? t.x - ux * 1.2 : actor.pos.x;
      aimZ = clear ? t.z - uz * 1.2 : actor.pos.z;
    } else if (Math.abs(lateral) > 0.45 || along < -2.5) {
      // Get onto the run-up line first.
      const back = clamp(-along, 0, 1);
      aimX = t.x - ux * back;
      aimZ = t.z - uz * back;
      amount = 1;
    } else {
      const ahead = Math.max(along, 0) + 1.2;
      aimX = t.x + ux * ahead;
      aimZ = t.z + uz * ahead;
      if (sprint) cmd.held |= Btn.Sprint;
      // Take off as late as possible (coyote time forgives a tick too many, falling short does not).
      const reach = hlength(actor.vel) * DT;
      const noGround = !!this.mesh && m.grounded &&
        Number.isNaN(this.mesh.support(actor.pos.x + ux * reach, actor.pos.z + uz * reach, actor.pos.y - 0.45, actor.pos.y + 0.45, 0));
      if (m.grounded && along > -0.3 && (along >= takeoff - reach * 0.5 || noGround)) {
        // Short of speed: back off if there is room to stop, else jumping is the better bet.
        const toward = actor.vel.x * ux + actor.vel.z * uz;
        const brake = Math.max(0, toward) * (Math.max(0, toward) / (2 * MOVE.groundDecel) + DT);
        const canStop = !this.mesh || !Number.isNaN(this.mesh.support(actor.pos.x + ux * brake, actor.pos.z + uz * brake, actor.pos.y - 0.45, actor.pos.y + 0.45, 0.25));
        if (toward >= need * 0.98 || !canStop) {
          press(cmd, Btn.Jump);
          this.setPhase(ctx, 'air');
        } else {
          if (++this.tries > 3) return this.fail(ctx);
          this.setPhase(ctx, 'retreat');
        }
      }
    }
    const l = Math.hypot(aimX - actor.pos.x, aimZ - actor.pos.z);
    steer(cmd, opts.viewYaw, (aimX - actor.pos.x) / (l || 1), (aimZ - actor.pos.z) / (l || 1), l > 0.2 ? amount : 0);
    out.travelYaw = yawTo(aimX - actor.pos.x, aimZ - actor.pos.z);
  }

  /** Walk precisely onto a spot. True once there. */
  private settle(ctx: Ctx, spot: Vec3, within = 0.16): boolean {
    const { actor, cmd, opts, out } = ctx;
    const hd = hdistance(actor.pos, spot);
    // Running through the spot does not count: it takes being there, slowly.
    this.settled = hd <= (this.settled ? within * 1.5 : within) && hlength(actor.vel) < 1.8 && Math.abs(actor.pos.y - spot.y) < 0.6;
    out.moving = true;
    if (this.settled) {
      steer(cmd, opts.viewYaw, 0, 0, 0);
      return true;
    }
    const dx = (spot.x - actor.pos.x) / (hd || 1);
    const dz = (spot.z - actor.pos.z) / (hd || 1);
    steer(cmd, opts.viewYaw, dx, dz, clamp(hd / 0.8, 0.22, 1));
    out.travelYaw = yawTo(dx, dz);
    return false;
  }

  private mantle(ctx: Ctx, wp: Waypoint): void {
    const { sim, actor, cmd, opts, out } = ctx;
    const m = actor.move;
    const yaw = wp.yaw ?? yawTo(wp.pos.x - this.from.x, wp.pos.z - this.from.z);
    if (this.phase !== 'mantle') {
      if (m.mantle) {
        this.setPhase(ctx, 'mantle');
        return;
      }
      // The mantle was proven from exactly this spot; a hand's width off can miss the ledge.
      const there = this.settle(ctx, this.from, 0.08);
      if (hdistance(actor.pos, this.from) < 1) out.faceYaw = yaw;
      if (there && !facing(opts.viewYaw, yaw, 0.12)) this.wait(ctx);
      if (there && m.grounded && facing(opts.viewYaw, yaw, 0.12) && hlength(actor.vel) < 2.5 && sim.time >= m.mantleBlockedUntil) {
        steer(cmd, opts.viewYaw, -Math.sin(yaw), -Math.cos(yaw), 1);
        press(cmd, Btn.Jump);
        this.setPhase(ctx, 'mantle');
      }
      return;
    }
    out.faceYaw = yaw;
    out.moving = true;
    // Holding forward in the air lets the body grab the ledge or climb on (authored links).
    if (!m.grounded && !m.mantle) steer(cmd, opts.viewYaw, -Math.sin(yaw), -Math.cos(yaw), 1);
    if (m.mantle || sim.time - this.phaseAt < 0.12 || !m.grounded) return;
    if (hdistance(actor.pos, wp.pos) < 1.2 && Math.abs(actor.pos.y - wp.pos.y) < 0.6) this.next();
    else if (sim.time - this.phaseAt > 0.6) {
      this.settled = false;
      if (++this.tries > 2) this.fail(ctx);
      else this.phase = 'go';
    }
  }

  private cable(ctx: Ctx, wp: Waypoint): void {
    const { sim, actor, cmd, opts, out } = ctx;
    const m = actor.move;
    const cable = wp.ref === undefined ? undefined : sim.map.cables[wp.ref];
    if (!cable) return this.fail(ctx);
    const cx = cable.b.x - cable.a.x;
    const cz = cable.b.z - cable.a.z;
    const dir = (wp.pos.x - this.from.x) * cx + (wp.pos.z - this.from.z) * cz >= 0 ? 1 : -1;
    const yaw = yawTo(cx * dir, cz * dir);
    const grab = () => cableInReach(sim, actor)?.id === cable.id && pressFor(sim, actor, cmd, 'cable', cable.id);
    if (m.cable) {
      if (this.phase !== 'ride') this.setPhase(ctx, 'ride');
      out.faceYaw = yaw;
      out.moving = true;
      if (m.cable.cableId !== cable.id) press(cmd, Btn.Crouch);
      else {
        const exit = wp.exit ?? (dir > 0 ? 1 : 0);
        const length = Math.hypot(cx, cable.b.y - cable.a.y, cz) || 1;
        // Let go at the planned point (the ends release by themselves).
        if (exit > 0.002 && exit < 0.998 && m.cable.dir * (m.cable.t - exit) >= (-m.cable.speed * DT) / length) press(cmd, Btn.Crouch);
      }
      return;
    }
    switch (this.phase) {
      case 'ride':
        this.setPhase(ctx, 'exit');
        break;
      case 'grab':
        out.faceYaw = yaw;
        out.moving = true;
        if (!facing(opts.viewYaw, yaw, 0.9) || !grab()) {
          if (m.grounded && sim.time - this.phaseAt > 0.35) {
            this.settled = false;
            if (++this.tries > 2) this.fail(ctx);
            else this.phase = 'go';
          }
        }
        return;
      case 'exit':
        break;
      default: {
        const there = this.settle(ctx, this.from);
        if (hdistance(actor.pos, this.from) < 1) out.faceYaw = yaw;
        if (there && !facing(opts.viewYaw, yaw, 0.8)) this.wait(ctx);
        if (there && m.grounded && facing(opts.viewYaw, yaw, 0.8) && sim.time >= m.cableBlockedUntil) {
          if (!grab()) press(cmd, Btn.Jump);
          this.setPhase(ctx, 'grab');
        }
        return;
      }
    }
    // Falling from the cable toward the landing spot.
    const hd = hdistance(actor.pos, wp.pos);
    if (m.grounded && sim.time - this.phaseAt > 0.1) {
      if (Math.abs(actor.pos.y - wp.pos.y) > 0.8 || hd > 4) return this.fail(ctx);
      if (hd < 1.4) {
        this.next();
        return;
      }
    }
    const dx = (wp.pos.x - actor.pos.x) / (hd || 1);
    const dz = (wp.pos.z - actor.pos.z) / (hd || 1);
    steer(cmd, opts.viewYaw, dx, dz, hd > 0.3 ? 1 : 0);
    out.moving = true;
    out.travelYaw = yawTo(dx, dz);
  }

  // ------------------------------------------------------------ trouble

  /** An action did not work: count it, make that spot expensive for a while and replan. */
  private fail(ctx: Ctx): void {
    const wp = this.route[this.index];
    if (this.stats) {
      this.stats.stalls++;
      this.stats.replans++;
    }
    if (wp) this.penalties.push({ x: wp.pos.x, y: wp.pos.y, z: wp.pos.z, r: 0.8, until: ctx.sim.time + 8 });
    this.phase = 'go';
    this.tries = 0;
    this.settled = false;
    this.wantPlan = true;
    ctx.out.stalled = true;
    if (++this.stallCount >= 3) this.giveUp(ctx);
  }

  private giveUp(ctx: Ctx): void {
    this.gaveUp = this.dest ? clone(this.dest) : null;
    this.gaveUpAt = ctx.sim.time;
    this.route = [];
    this.view = null;
    this.index = 0;
    this.phase = 'go';
    this.wantPlan = false;
    ctx.out.stalled = true;
  }

  /**
   * Wishing to move and standing dead still means caught on a corner, a door jamb say. Replans toward
   * a moving target keep restarting the progress clock, so this watches the body itself.
   */
  private unpin(ctx: Ctx): void {
    const { sim, actor } = ctx;
    const wp = this.route[this.index];
    const still = actor.move.grounded && hlength(actor.vel) < 0.3 && hdistance(actor.pos, this.freePos) < 0.2;
    if (!wp || !still) this.free(actor, sim.time);
    else if (sim.time - this.freeAt > 0.6) {
      // Closing the smaller offset first slides off it.
      const dx = wp.pos.x - actor.pos.x;
      const dz = wp.pos.z - actor.pos.z;
      this.nudge = Math.abs(dx) < Math.abs(dz) ? { x: Math.sign(dx) || 1, z: 0 } : { x: 0, z: Math.sign(dz) || 1 };
      this.nudgeUntil = sim.time + 0.25;
      this.free(actor, sim.time);
    }
  }

  private free(actor: Actor, now: number): void {
    this.freeAt = now;
    clonePos(this.freePos, actor.pos);
  }

  private watchProgress(ctx: Ctx): void {
    const { sim, actor, cmd, opts, out } = ctx;
    const now = sim.time;
    // Waiting on the caller's aim, or all but there while the caller does something else with the
    // feet (strafing round the spot), is not being stuck.
    const waiting = this.waitTick === sim.tick && now - this.waitSince < 3;
    const there = this.toEnd(actor) < 1.1 || (this.index >= this.route.length - 1 && !!this.dest &&
      hdistance(actor.pos, this.dest) < this.stop + 0.6 && Math.abs(actor.pos.y - this.dest.y) < 1.3);
    if (!out.moving || waiting || there) {
      this.bestAt = now;
      this.free(actor, now);
      return;
    }
    this.unpin(ctx);
    const left = this.remaining(actor);
    if (left < this.best - 0.25) {
      this.best = left;
      this.bestAt = now;
      if (left < this.stallMark - 2) this.stallCount = 0;
      return;
    }
    if (now - this.bestAt < (this.phase === 'ride' ? 3 : 1.6)) return;
    if (this.stats) this.stats.stalls++;
    out.stalled = true;
    this.stallMark = left;
    this.best = Infinity;
    this.bestAt = now;
    if (++this.stallCount >= 3) {
      this.giveUp(ctx);
      return;
    }
    if (this.stats) this.stats.replans++;
    this.wantPlan = true;
    this.phase = 'go';
    this.settled = false;
    // Make the blocked spot expensive and shuffle sideways for a moment.
    const s = Math.sin(opts.viewYaw);
    const c = Math.cos(opts.viewYaw);
    const mx = cmd.moveX * c - cmd.moveY * s;
    const mz = -cmd.moveX * s - cmd.moveY * c;
    const l = Math.hypot(mx, mz);
    if (l > 0.1) {
      const dx = mx / l;
      const dz = mz / l;
      this.penalties.push({ x: actor.pos.x + dx * 0.8, y: actor.pos.y, z: actor.pos.z + dz * 0.8, r: 0.7, until: now + 8 });
      const side = (this.stallCount + actor.id) % 2 === 0 ? 1 : -1;
      this.nudge = { x: -dz * side * 0.9 - dx * 0.3, z: dx * side * 0.9 - dz * 0.3 };
      this.nudgeUntil = now + 0.3;
    }
  }

  private watchFalls(ctx: Ctx): void {
    const { actor } = ctx;
    const m = actor.move;
    if (m.grounded || m.cable || m.mantle) {
      this.falling = false;
      this.groundY = actor.pos.y;
      return;
    }
    if (this.falling || actor.vel.y > -3) return;
    // Only below where the route itself goes: running down stairs leaves the ground too.
    const wp = this.route[this.index];
    const floor = wp ? Math.min(wp.pos.y, this.from.y) : this.groundY;
    if (actor.pos.y > floor - 1.1) return;
    // With no route to compare with, ground close underfoot means stairs taken at a run.
    if (!wp && this.mesh && !Number.isNaN(this.mesh.support(actor.pos.x, actor.pos.z, actor.pos.y - 0.7, actor.pos.y + 0.1))) return;
    this.falling = true;
    if (this.stats) {
      this.stats.unexpectedFalls++;
      this.stats.replans++;
    }
    this.wantPlan = true;
    this.phase = 'go';
  }
}

function clonePos(out: Vec3, p: Vec3): void {
  out.x = p.x;
  out.y = p.y;
  out.z = p.z;
}

export function createFollower(nav: NavGraph, stats?: NavStats): PathFollower {
  return new Follower(nav, stats);
}

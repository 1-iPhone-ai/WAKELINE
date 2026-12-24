/**
 * Who goes where during the drop. A squad is led by its human, else its lowest id; followers
 * leave the rail with the leader and fly in formation until the human splits them off.
 */
import { TRIOS } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { clamp, clone, copy, flatForward, flatRight, hdistance, set, vec, yawFromDir } from '../../core/math';
import type { Area, MapDef } from '../../world/map';
import { newMoveState } from '../actor';
import { Btn } from '../commands';
import type { Command } from '../commands';
import type { Sim } from '../sim';
import type { Actor } from '../types';
import { fallStep, inMap, newRail, railDir, railEnded, riderSpot, roofline, safeSpot, touchDown } from '../dive';
import type { Steer } from '../dive';

const SPLIT_BUTTONS = Btn.Interact | Btn.Use;

/** The named district a point belongs to, if any. */
export function districtAt(map: MapDef, p: Vec3): Area | null {
  let best: Area | null = null;
  let bestD = Infinity;
  for (const area of map.areas) {
    const d = hdistance(p, area.center) - area.radius;
    if (d < bestD) {
      best = area;
      bestD = d;
    }
  }
  return best && bestD <= best.radius * 0.25 ? best : null;
}

export class Drop {
  /** Squads whose human has split off. */
  private readonly split = new Set<number>();
  /** Lowest point each faller reached lately, to catch a wedged dive. */
  private readonly watch = new Map<number, { y: number; at: number }>();
  /** Squads that picked or landed in each district, for spreading bots and counting contests. */
  private readonly claims = new Map<string, Set<number>>();
  private readonly landed = new Map<string, Set<number>>();
  /** Actors still on their opening drop. */
  private readonly opening = new Set<number>();

  /** The living member who leads a squad's drop. */
  leader(sim: Sim, squad: number): Actor | undefined {
    let first: Actor | undefined;
    for (const a of sim.actors) {
      if (a.squad !== squad || a.life === 'out') continue;
      if (a.human) return a;
      first ??= a;
    }
    return first;
  }

  /** Put everyone on the rail. */
  start(sim: Sim): void {
    this.split.clear();
    this.watch.clear();
    this.claims.clear();
    this.landed.clear();
    this.opening.clear();
    const rail = newRail(sim.map, sim.rng.world, sim.actors.length);
    sim.rail = rail;
    const dir = railDir(rail);
    const yaw = yawFromDir(dir);
    for (const a of sim.actors) {
      const at = riderSpot(rail, 0, a.id);
      copy(a.pos, at);
      copy(a.prevPos, at);
      set(a.vel, dir.x * rail.speed, 0, dir.z * rail.speed);
      a.yaw = a.prevYaw = yaw;
      a.pitch = a.prevPitch = -0.35;
      a.move = newMoveState(at);
      a.move.grounded = false;
      a.dive = { phase: 'rail', follow: true, target: null };
      this.opening.add(a.id);
    }
  }

  /** Let go of the rail. A bot leading its squad picks somewhere to go if nobody has. */
  leave(sim: Sim, a: Actor): void {
    if (a.dive?.phase !== 'rail') return;
    a.dive.phase = 'fall';
    if (!a.human && !a.dive.target && this.leader(sim, a.squad) === a) this.choose(sim, a);
  }

  /** Drop from a fixed point (returns). */
  launch(sim: Sim, a: Actor, from: Vec3, target: Vec3 | null): void {
    copy(a.pos, from);
    copy(a.prevPos, from);
    set(a.vel, 0, 0, 0);
    a.move = newMoveState(from);
    a.move.grounded = false;
    a.dive = { phase: 'fall', follow: false, target };
    this.watch.delete(a.id);
    this.opening.delete(a.id);
  }

  toggleFollow(sim: Sim, a: Actor): void {
    if (!a.dive) return;
    a.dive.follow = !a.dive.follow;
    if (this.leader(sim, a.squad) !== a) return;
    if (a.dive.follow) this.split.delete(a.squad);
    else this.split.add(a.squad);
    for (const o of sim.actors) {
      if (o.squad === a.squad && o !== a && o.dive) o.dive.target = a.dive.follow && a.dive.target ? clone(a.dive.target) : null;
    }
  }

  /** Mark a landing spot; a leader's mark is shared with whoever is following. */
  mark(sim: Sim, a: Actor, x: number, z: number): void {
    if (!a.dive || !Number.isFinite(x) || !Number.isFinite(z)) return;
    a.dive.target = this.surfaceAt(sim, x, z);
    if (this.leader(sim, a.squad) === a) this.share(sim, a);
  }

  update(sim: Sim, cmds: ReadonlyMap<number, Command>): void {
    for (const a of sim.actors) {
      const c = cmds.get(a.id);
      if (!a.dive || a.life === 'out' || !c) continue;
      if (a.human && c.pressed & SPLIT_BUTTONS && this.opening.has(a.id)) {
        this.toggleFollow(sim, a);
        // The press is spent here: it must not also reload or interact.
        a.interactLatch |= c.held & SPLIT_BUTTONS;
      }
      if (c.pressed & Btn.Jump) this.leave(sim, a);
    }
    for (const a of sim.actors) {
      if (a.dive?.phase !== 'rail' || !a.dive.follow) continue;
      const lead = this.leader(sim, a.squad);
      if (lead && lead !== a && lead.dive?.phase !== 'rail') this.leave(sim, a);
    }
    this.ride(sim);
    this.fall(sim, cmds);
  }

  // ------------------------------------------------------------ internals

  private ride(sim: Sim): void {
    const rail = sim.rail;
    if (!rail) return;
    const over = railEnded(rail, sim.time);
    let riders = 0;
    for (const a of sim.actors) {
      if (a.dive?.phase !== 'rail') continue;
      if (over) this.leave(sim, a);
      else {
        copy(a.pos, riderSpot(rail, sim.time, a.id));
        riders++;
      }
    }
    if (!riders) sim.rail = null;
  }

  private fall(sim: Sim, cmds: ReadonlyMap<number, Command>): void {
    const fallers = sim.actors.filter((a) => a.dive?.phase === 'fall' && a.life !== 'out');
    // Leaders move first, so followers aim at where they are now.
    fallers.sort((a, b) => Number(this.leader(sim, b.squad) === b) - Number(this.leader(sim, a.squad) === a));
    for (const a of fallers) {
      if (fallStep(sim, a, this.steer(sim, a, cmds.get(a.id))) || this.unwedge(sim, a)) this.arrive(sim, a);
    }
  }

  private steer(sim: Sim, a: Actor, c: Command | undefined): Steer {
    const D = TRIOS.dive;
    const mx = clamp(c?.moveX ?? 0, -1, 1);
    const my = clamp(c?.moveY ?? 0, -1, 1);
    const steep = a.human && my > 0.1 ? clamp((-a.pitch - 0.3) / 0.9, 0, 1) : 0;
    const speed = D.speed + (D.diveSpeed - D.speed) * steep;
    const push = Math.hypot(mx, my);
    if (push > 0.15) {
      const f = flatForward(a.yaw);
      const r = flatRight(a.yaw);
      const k = speed / Math.max(1, push);
      return { x: (f.x * my + r.x * mx) * k, z: (f.z * my + r.z * mx) * k, steep };
    }
    const toward = (p: Vec3, lead: Vec3 | null): Steer => {
      let x = (lead?.x ?? 0) + (p.x - a.pos.x) * 1.5;
      let z = (lead?.z ?? 0) + (p.z - a.pos.z) * 1.5;
      const v = Math.hypot(x, z);
      if (v > speed * 1.2) {
        x *= (speed * 1.2) / v;
        z *= (speed * 1.2) / v;
      }
      return { x, z, steep };
    };
    const guide = this.guide(sim, a);
    if (guide) return toward(this.formation(sim, a, guide), guide.dive ? guide.vel : null);
    const lead = this.split.has(a.squad) ? this.leader(sim, a.squad) : undefined;
    if (lead && lead !== a && !a.dive!.target) {
      // Split off: head for a spot well to one side of where the leader is going.
      const t = lead.pos.y / D.fall;
      const aim = lead.dive?.target ?? vec(lead.pos.x + lead.vel.x * t, 0, lead.pos.z + lead.vel.z * t);
      const r = flatRight(lead.yaw);
      a.dive!.target = this.surfaceAt(sim, aim.x + r.x * D.splitSpread, aim.z + r.z * D.splitSpread);
    }
    if (a.dive!.target) return toward(a.dive!.target, null);
    return { x: a.vel.x * 0.98, z: a.vel.z * 0.98, steep };
  }

  /** Whom a diver is following: the leader, or in a split squad the first of those left behind. */
  private guide(sim: Sim, a: Actor): Actor | null {
    if (!a.dive?.follow) return null;
    const lead = this.leader(sim, a.squad);
    if (!lead || lead === a) return null;
    if (!this.split.has(a.squad)) return lead;
    const wing = sim.actors.find((o) => o.squad === a.squad && o !== lead && o.life !== 'out');
    return wing && wing !== a ? wing : null;
  }

  private formation(sim: Sim, a: Actor, guide: Actor): Vec3 {
    const others = sim.actors.filter((o) => o.squad === a.squad && o !== guide);
    const side = others.indexOf(a) % 2 === 0 ? -1 : 1;
    const f = flatForward(guide.yaw);
    const r = flatRight(guide.yaw);
    const s = TRIOS.dive.followSpacing * side;
    return vec(guide.pos.x + r.x * s - f.x * 1.5, guide.pos.y, guide.pos.z + r.z * s - f.z * 1.5);
  }

  /** The top surface at (x, z), kept inside the map. */
  private surfaceAt(sim: Sim, x: number, z: number): Vec3 {
    const at = inMap(sim.map, x, z);
    const top = roofline(sim.map) + 2;
    const g = sim.world.groundAt(at.x, top, at.z, top - sim.map.killY);
    return vec(at.x, g ? g.y : 0, at.z);
  }

  private share(sim: Sim, lead: Actor): void {
    if (this.split.has(lead.squad)) return;
    for (const o of sim.actors) {
      if (o.squad === lead.squad && o !== lead && o.dive?.follow && lead.dive?.target) o.dive.target = clone(lead.dive.target);
    }
  }

  /** Spread bot squads over the districts they can glide to, contesting now and then. */
  private choose(sim: Sim, a: Actor): void {
    const areas = sim.map.areas;
    if (!areas.length) return;
    const reach = TRIOS.dive.speed * (a.pos.y / TRIOS.dive.fall) * 0.8;
    let best = areas[0]!;
    let bestScore = -Infinity;
    for (const area of areas) {
      const d = hdistance(a.pos, area.center);
      const taken = this.claims.get(area.name)?.size ?? 0;
      const score = sim.rng.world.next() * 0.9 - taken - (d > reach ? 3 + d / reach : d / reach / 2);
      if (score > bestScore) {
        best = area;
        bestScore = score;
      }
    }
    this.claim(this.claims, best.name, a.squad);
    a.dive!.target = this.openSpot(sim, best);
    this.share(sim, a);
  }

  /** Open ground in a district, by a loot spot if one has nothing but sky over it. */
  private openSpot(sim: Sim, area: Area): Vec3 {
    const open = (x: number, z: number, floor: number): Vec3 | null => {
      const p = this.surfaceAt(sim, x, z);
      return Math.abs(p.y - floor) < 0.6 ? p : null;
    };
    const spots = sim.rng.world.shuffle(sim.map.lootSpots.filter((s) => s.district === area.name));
    for (const s of spots) {
      const p = s.pos.y < 1 ? open(s.pos.x, s.pos.z, s.pos.y) : null;
      if (p) return p;
    }
    for (let i = 0; i < 24; i++) {
      const r = sim.rng.world.range(4, area.radius * 0.7);
      const angle = sim.rng.world.range(0, Math.PI * 2);
      const p = open(area.center.x + Math.cos(angle) * r, area.center.z + Math.sin(angle) * r, area.center.y);
      if (p) return p;
    }
    return this.surfaceAt(sim, area.center.x, area.center.z);
  }

  private claim(book: Map<string, Set<number>>, district: string, squad: number): number {
    let squads = book.get(district);
    if (!squads) book.set(district, (squads = new Set()));
    squads.add(squad);
    return squads.size;
  }

  /** A dive that has stopped losing height (or left the map) is set down on clear ground. */
  private unwedge(sim: Sim, a: Actor): boolean {
    const w = this.watch.get(a.id);
    if (a.pos.y > sim.map.killY + 1) {
      if (!w || a.pos.y < w.y - 0.5) {
        this.watch.set(a.id, { y: a.pos.y, at: sim.time });
        return false;
      }
      if (sim.time - w.at < 1.5) return false;
    }
    const spot = safeSpot(sim, a.pos);
    if (!spot) return false;
    copy(a.pos, spot);
    copy(a.prevPos, spot);
    touchDown(sim, a, vec(0, 1, 0));
    return true;
  }

  private arrive(sim: Sim, a: Actor): void {
    this.watch.delete(a.id);
    if (!this.opening.delete(a.id)) return;
    const district = districtAt(sim.map, a.pos);
    if (!district) return;
    const known = this.landed.get(district.name)?.has(a.squad) ?? false;
    if (!known && this.claim(this.landed, district.name, a.squad) > 1) sim.metrics.contestedDrops++;
  }
}

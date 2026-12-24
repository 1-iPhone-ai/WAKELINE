/**
 * The supplies one bot knows about: what it has seen lying around, which crates it has found
 * opened or not, and which of the map's supply spots it has already checked. Nothing is learned
 * from across the map or through walls, and a taken item is forgotten only once it is looked for.
 */
import type { Vec3 } from '../../core/math';
import { clone, hdistance } from '../../core/math';
import { eyePos } from '../../sim/actor';
import { sightClear } from '../../sim/combat/vision';
import type { Sim } from '../../sim/sim';
import type { Actor, Item } from '../../sim/types';
import { viewArc } from '../perception';
import { up } from '../tactics';

/** How far loose items and crates can be made out. */
const ITEM_SIGHT = 30;
const CRATE_SIGHT = 40;
/** Things this close are noticed without facing them. */
const GLANCE = 10;
/** Sight rays one scan may spend. */
const RAYS = 12;

export interface Seen {
  pos: Vec3;
  item: Item;
  /** Last time it was seen. */
  at: number;
}

export class Stash {
  readonly items = new Map<number, Seen>();
  readonly crates = new Map<number, { pos: Vec3; opened: boolean; at: number }>();
  /** Map supply spots already looked over, as indices into loot spots then crate spots. */
  readonly searched = new Set<number>();
  /** The errand currently being walked, to give up on one that never ends. */
  chasing: { key: string; since: number } | null = null;
  /** The launch station chosen for a carried log, and since when it has been in reach unused. */
  station: { id: number; at: number } | null = null;
  waitingSince: number | null = null;
  /** Since when an errand has been at arm's length and still not takeable. */
  blockedSince: number | null = null;
  private readonly tried = new Map<number, number>();
  private readonly blocked = new Map<string, number>();
  private cursor = 0;

  /** Something a teammate pointed at. */
  tell(sim: Sim, id: number): void {
    const g = sim.items.find((x) => x.id === id);
    if (g) this.items.set(id, { pos: clone(g.pos), item: { ...g.item }, at: sim.time });
  }

  /** Give up on something for a while (unreachable, or it never offered itself). */
  avoid(key: string, until: number): void {
    this.blocked.set(key, until);
  }

  avoided(key: string, now: number): boolean {
    return (this.blocked.get(key) ?? -1) > now;
  }

  scan(sim: Sim, me: Actor): void {
    const eye = eyePos(me);
    const yaw = me.yaw + me.recoilYaw;
    const pitch = me.pitch + me.recoilPitch;
    const now = sim.time;
    let rays = RAYS;
    const sees = (p: Vec3, range: number): boolean | null => {
      const d = hdistance(me.pos, p);
      if (d > range || Math.abs(p.y - me.pos.y) > 12) return false;
      const at = up(p, 0.25);
      if (d > GLANCE && !viewArc(eye, yaw, pitch, at)) return false;
      if (rays <= 0) return null;
      rays--;
      return sightClear(sim, eye, at);
    };
    const count = sim.items.length;
    const live = new Set<number>();
    for (let n = 0; n < count; n++) {
      const g = sim.items[(this.cursor + n) % count]!;
      live.add(g.id);
      const known = this.items.get(g.id);
      if (known && now - known.at < 4 && hdistance(me.pos, g.pos) > 6) continue;
      if (now - (this.tried.get(g.id) ?? -10) < 1.5) continue;
      const seen = sees(g.pos, ITEM_SIGHT);
      if (seen === null) continue;
      this.tried.set(g.id, now);
      if (seen) this.items.set(g.id, { pos: clone(g.pos), item: { ...g.item }, at: now });
    }
    this.cursor = count ? (this.cursor + 37) % count : 0;
    for (const [id, s] of this.items) {
      if (live.has(id)) continue;
      // Gone: noticed once someone looks where it was.
      if (hdistance(me.pos, s.pos) < 4 || sees(s.pos, ITEM_SIGHT)) this.items.delete(id);
    }
    for (const c of sim.crates) {
      const known = this.crates.get(c.id);
      const d = hdistance(me.pos, c.pos);
      if (d > CRATE_SIGHT || (known && now - known.at < 4 && d > 6)) continue;
      if (sees(c.pos, CRATE_SIGHT)) this.crates.set(c.id, { pos: clone(c.pos), opened: c.opened, at: now });
    }
    const spots = sim.map.lootSpots.length;
    for (let i = 0; i < spots + sim.map.crateSpots.length; i++) {
      if (this.searched.has(i)) continue;
      const p = i < spots ? sim.map.lootSpots[i]!.pos : sim.map.crateSpots[i - spots]!.pos;
      const d = hdistance(me.pos, p);
      if (d < GLANCE && Math.abs(p.y - me.pos.y) < 3 && (d < 2.5 || sees(p, GLANCE))) this.searched.add(i);
    }
  }
}

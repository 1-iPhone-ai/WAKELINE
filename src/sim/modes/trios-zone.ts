/**
 * The Trios salt front: four announced phases and a final squeeze. Every circle lies inside the
 * one before it and is centred on ground that can be walked to.
 */
import { MOVE, TRIOS } from '../../config/tuning';
import { clamp, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import { Flag } from '../../world/brush';
import type { MapDef } from '../../world/map';
import type { Sim } from '../sim';
import type { Circle, Zone } from '../types';
import { newZone } from '../zone';

const PHASES = TRIOS.zone.phases;
const ATTEMPTS = 32;
/** Circles are centred on ground no higher than this, reached by at most this long a walk. */
const LOW_GROUND = 3;
const MAX_WALK = 40;
const STRIDE = 0.25;

export class Front {
  /** Phases announced so far. */
  private announced = 0;

  /** The match opens with a circle that covers the whole map. */
  init(sim: Sim): void {
    const { min, max } = sim.map.bounds;
    this.announced = 0;
    sim.zone = newZone({ x: (min.x + max.x) / 2, z: (min.z + max.z) / 2, r: Math.hypot(max.x - min.x, max.z - min.z) / 2 + 1 });
  }

  /** Announce what is due and set the damage outside the line. */
  update(sim: Sim, squadsLeft: number): void {
    const z = sim.zone!;
    const due = PHASES[this.announced];
    if (due && sim.time >= due.announce) this.announce(sim, z, squadsLeft);
    let dps = 0;
    for (let i = 0; i < this.announced; i++) if (sim.time >= PHASES[i]!.start) dps = PHASES[i]!.dps;
    const last = PHASES[PHASES.length - 1]!;
    if (z.final && sim.time > last.start) dps += (sim.time - last.start) * TRIOS.zone.escalation;
    z.dps = dps;
  }

  /** Seconds until the front next starts closing; while it is closing, until it settles. */
  timer(sim: Sim): number | undefined {
    const z = sim.zone;
    if (z && sim.time >= z.shrinkStart && sim.time < z.shrinkEnd) return z.shrinkEnd - sim.time;
    const next = PHASES.find((p) => p.start > sim.time);
    return next && next.start - sim.time;
  }

  private announce(sim: Sim, z: Zone, squadsLeft: number): void {
    const phase = PHASES[this.announced]!;
    this.announced++;
    const { min, max } = sim.map.bounds;
    const half = Math.min(max.x - min.x, max.z - min.z) / 2;
    z.from = { ...z.current };
    z.next = this.choose(sim, z.current, phase.radius * half);
    z.shrinkStart = phase.start;
    z.shrinkEnd = phase.end;
    z.phase = this.announced;
    z.final = this.announced === PHASES.length;
    sim.metrics.squadsByPhase.push(squadsLeft);
    sim.emit({ t: 'zone', phase: this.announced });
  }

  /** A circle of radius `r` inside `prev`, centred somewhere that can be walked to. */
  private choose(sim: Sim, prev: Circle, r: number): Circle {
    const rng = sim.rng.world;
    const anchors = anchorsOf(sim.map);
    const { min, max } = sim.map.bounds;
    const mid = { x: (min.x + max.x) / 2, z: (min.z + max.z) / 2 };
    const half = Math.min(max.x - min.x, max.z - min.z) / 2;
    // Keep most of the circle over the map, and wholly inside the one before it.
    const spread = Math.max(0, half - r * 0.75);
    const room = Math.max(0, prev.r - r);
    for (let i = 0; i < ATTEMPTS && anchors.length; i++) {
      const angle = rng.range(0, Math.PI * 2);
      const d = Math.sqrt(rng.next()) * Math.min(room, half);
      const x = clamp(prev.x + Math.cos(angle) * d, mid.x - spread, mid.x + spread);
      const zz = clamp(prev.z + Math.sin(angle) * d, mid.z - spread, mid.z + spread);
      let near = anchors[0]!;
      for (const a of anchors) if (Math.hypot(a.x - x, a.z - zz) < Math.hypot(near.x - x, near.z - zz)) near = a;
      const spot = walkToward(sim, near, x, zz);
      if (Math.hypot(spot.x - prev.x, spot.z - prev.z) > room) continue;
      if (Math.abs(spot.x - mid.x) > spread + 0.01 || Math.abs(spot.z - mid.z) > spread + 0.01) continue;
      return { x: spot.x, z: spot.z, r };
    }
    return { x: prev.x, z: prev.z, r };
  }
}

const anchorCache = new WeakMap<MapDef, readonly Vec3[]>();

/** Places on low ground the map keeps reachable on foot (its tests walk to every one). */
function anchorsOf(map: MapDef): readonly Vec3[] {
  let anchors = anchorCache.get(map);
  if (!anchors) {
    anchors = [...map.lootSpots, ...map.crateSpots, ...map.stations].map((s) => s.pos).filter((p) => p.y <= LOW_GROUND);
    anchorCache.set(map, anchors);
  }
  return anchors;
}

/**
 * Walk a straight line from `from` toward (x, z) and return how far it gets: it stops at walls,
 * drops, anything higher than a step and the edge of low ground, so the end is reachable on foot.
 */
function walkToward(sim: Sim, from: Vec3, x: number, z: number): Vec3 {
  const dist = Math.hypot(x - from.x, z - from.z);
  const half = (MOVE.standHeight - MOVE.stepHeight) / 2;
  let at = from;
  for (let s = STRIDE; s <= Math.min(dist, MAX_WALK); s += STRIDE) {
    const px = from.x + ((x - from.x) / dist) * s;
    const pz = from.z + ((z - from.z) / dist) * s;
    const g = sim.world.groundAt(px, at.y + MOVE.stepHeight + 0.05, pz, 2 * MOVE.stepHeight + 0.1);
    if (!g || g.normal.y < MOVE.walkableNormalY || g.y > LOW_GROUND) break;
    // Anything taller than a step is in the way of the body.
    if (sim.world.overlaps(vec(px, g.y + MOVE.stepHeight + half, pz), MOVE.radius, half, Flag.Solid)) break;
    at = vec(px, g.y, pz);
  }
  return at;
}

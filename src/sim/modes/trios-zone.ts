/**
 * The Trios salt front: four announced phases and a final squeeze. Every circle lies inside the
 * one before it and is centred on ground that can be walked to.
 */
import { buildNav } from '../../ai/nav';
import { TRIOS } from '../../config/tuning';
import { clamp, hdistance, vec } from '../../core/math';
import type { Vec3 } from '../../core/math';
import type { Sim } from '../sim';
import type { Circle, Zone } from '../types';
import { newZone } from '../zone';

const PHASES = TRIOS.zone.phases;
const ATTEMPTS = 32;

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
    const nav = buildNav(sim.map);
    const rng = sim.rng.world;
    const { min, max } = sim.map.bounds;
    const mid = { x: (min.x + max.x) / 2, z: (min.z + max.z) / 2 };
    const half = Math.min(max.x - min.x, max.z - min.z) / 2;
    // Keep most of the circle over the map, and wholly inside the one before it.
    const spread = Math.max(0, half - r * 0.75);
    const room = Math.max(0, prev.r - r);
    const start = nav.nearest(vec(prev.x, 0, prev.z));
    let fallback: Circle | null = null;
    for (let i = 0; i < ATTEMPTS; i++) {
      const angle = rng.range(0, Math.PI * 2);
      const d = Math.sqrt(rng.next()) * Math.min(room, half);
      const x = clamp(prev.x + Math.cos(angle) * d, mid.x - spread, mid.x + spread);
      const zz = clamp(prev.z + Math.sin(angle) * d, mid.z - spread, mid.z + spread);
      const spot = this.footing(sim, x, zz);
      if (!spot || Math.hypot(spot.x - prev.x, spot.z - prev.z) > room) continue;
      if (start && !nav.reachable(start, spot)) continue;
      const circle = { x: spot.x, z: spot.z, r };
      if (!start || nav.findPath(start, spot, undefined, { walkOnly: true })) return circle;
      fallback ??= circle;
    }
    return fallback ?? { x: prev.x, z: prev.z, r };
  }

  /** Low ground at (x, z) that the navigation graph knows. */
  private footing(sim: Sim, x: number, z: number): Vec3 | null {
    const g = sim.world.groundAt(x, 3, z, 3 - sim.map.killY);
    if (!g) return null;
    const node = buildNav(sim.map).nearest(vec(x, g.y, z));
    return node && hdistance(node, vec(x, 0, z)) < 6 ? node : null;
  }
}

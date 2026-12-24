/**
 * The ground between the districts: an open causeway from each to the next, six straight wake
 * lanes to the middle, and a slower covered way (gallery or trench) outside each causeway.
 */
import { SLICK, arch, door } from './kit';
import type { Plot } from './kit';
import { CAUSEWAYS, GALLERIES, LANES, STATIONS, TRENCHES } from './layout';
import type { Point, Segment, Trench } from './layout';

const TRENCH_DEPTH = 2.2;
const GALLERY = 14;
const GALLERY_STEP = 24;

/** Everything the routes are laid from. */
export interface Routes {
  causeways: readonly Segment[];
  lanes: readonly Segment[];
  galleries: readonly Segment[];
  trenches: readonly Trench[];
  stations: readonly Point[];
}

const BASIN: Routes = { causeways: CAUSEWAYS, lanes: LANES, galleries: GALLERIES, trenches: TRENCHES, stations: STATIONS };

export function routes(p: Plot, plan: Routes = BASIN): void {
  for (const s of plan.causeways) causeway(p, s, plan.stations);
  for (const s of plan.lanes) lane(p, s, plan.stations);
  galleries(p, plan.galleries);
  for (const t of plan.trenches) trench(p, t);
  for (const [x, z] of plan.stations) {
    p.station(x, z);
    p.paint(x, z, 3.2, 3.2, 'teal', Math.PI / 4);
  }
}

/** Points along a segment, `side` metres to the right of it, and the yaws that follow it. */
function frame({ a, b }: Segment) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / len;
  const uz = (b[1] - a[1]) / len;
  return {
    len,
    at: (t: number, side = 0): [number, number] => [a[0] + ux * t - uz * side, a[1] + uz * t + ux * side],
    /** Yaw that lays a box's long side (local x) along the segment. */
    along: Math.atan2(-uz, ux),
    /** Yaw an actor faces running from a to b. */
    heading: Math.atan2(-ux, -uz),
  };
}

const nearStation = (stations: readonly Point[], x: number, z: number, radius: number): boolean =>
  stations.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < radius);

/** Open and quick: paint, arrows, and only scattered cover well off the line. */
function causeway(p: Plot, s: Segment, stations: readonly Point[]): void {
  const f = frame(s);
  const mid = f.len / 2;
  // A paved strip with saffron kerbs: the fast way reads at a glance from the air.
  const [cx, cz] = f.at(mid);
  const lift = s.lift ?? 0;
  p.paint(cx, cz, f.len, 7, 'concrete', f.along, lift, 0.06);
  for (const side of [-3.8, 3.8]) {
    const [x, z] = f.at(mid, side);
    p.paint(x, z, f.len, 0.6, 'saffron', f.along, lift, 0.12);
  }
  for (let t = 10, i = 0; t < f.len - 6; t += 22, i++) {
    const [x, z] = f.at(t);
    p.chevron(x, z, i % 2 ? f.heading + Math.PI : f.heading, 'saffron', 0.06 + lift);
  }
  for (let t = 9, i = 0; t < f.len - 4; t += 21, i++) {
    const [x, z] = f.at(t, i % 2 ? 7.5 : -7.5);
    if (nearStation(stations, x, z, 7)) continue;
    if (i % 3 === 2) p.obox(x, 1.15, z, 2.4, 2.3, 2, f.along, 'rust');
    else p.obox(x, 0.55, z, 4.2, 1.1, 0.6, f.along + (i % 2 ? 0.35 : -0.35), 'ceramic');
  }
  for (let t = 20; t < f.len; t += 44) {
    const [x, z] = f.at(t, 10.5);
    if (!nearStation(stations, x, z, 7)) pennant(p, x, z, 9, f.along);
  }
}

/** A plinth to shelter behind with a saffron sail above it. */
function pennant(p: Plot, x: number, z: number, height: number, yaw: number): void {
  p.obox(x, 0.6, z, 1.8, 1.2, 1.8, yaw, 'steel');
  p.sail(x, 1.2, z, height, yaw);
}

/** A wake lane: straight and clear down the middle, with things to duck behind at its sides. */
function lane(p: Plot, s: Segment, stations: readonly Point[]): void {
  const f = frame(s);
  const [mx, mz] = f.at(f.len / 2);
  p.paint(mx, mz, f.len, 2.2, 'deck', f.along, 0, 0.06);
  p.paint(mx, mz, f.len, 0.45, 'teal', f.along, 0, 0.12);
  for (let t = 12, i = 0; t < f.len - 4; t += 17, i++) {
    const [x, z] = f.at(t, i % 2 ? 5.5 : -5.5);
    if (nearStation(stations, x, z, 6)) continue;
    if (i % 3 === 1) p.obox(x, 0.9, z, 3.2, 1.8, 1.6, f.along, 'concrete');
    else p.obox(x, 0.55, z, 3.6, 1.1, 0.6, f.along, i % 2 ? 'ceramic' : 'rust');
  }
}

/**
 * Roofed lengths of passage with staggered side openings and a baffle inside, so nothing sees
 * straight through. Crates at both ends step up to the roof; some have a door.
 */
function galleries(p: Plot, legs: readonly Segment[]): void {
  let n = 0;
  for (const s of legs) {
    const f = frame(s);
    const count = Math.max(1, Math.floor((f.len + GALLERY_STEP - GALLERY) / GALLERY_STEP));
    const margin = (f.len - (count - 1) * GALLERY_STEP - GALLERY) / 2;
    const alongX = Math.abs(s.b[0] - s.a[0]) > Math.abs(s.b[1] - s.a[1]);
    for (let k = 0; k < count; k++) {
      const [x, z] = f.at(margin + GALLERY / 2 + k * GALLERY_STEP);
      gallery(p, x, z, alongX, n++);
      if (k + 1 < count) {
        const [cx, cz] = f.at(margin + GALLERY / 2 + (k + 0.5) * GALLERY_STEP, k % 2 ? 4.4 : -4.4);
        p.container(cx, cz, alongX ? 'x' : 'z', k % 2 ? 'teal' : 'rust', 2.2);
      }
    }
  }
}

function gallery(p: Plot, x: number, z: number, alongX: boolean, n: number): void {
  // u runs along the passage, v across it.
  const u0 = (alongX ? x : z) - GALLERY / 2;
  const u1 = u0 + GALLERY;
  const v = alongX ? z : x;
  const mid = (u0 + u1) / 2;
  const axis = alongX ? 'x' : 'z';
  const across = alongX ? 'z' : 'x';
  const box = (a0: number, y0: number, c0: number, a1: number, y1: number, c1: number, mat: 'roof' | 'steel' | 'crate', flags?: number): void => {
    if (alongX) p.box(a0, y0, c0, a1, y1, c1, mat, flags);
    else p.box(c0, y0, a0, c1, y1, a1, mat, flags);
  };
  p.wall(axis, v - 2.1, u0, u1, 0, 3, [arch(mid - 3, 2.6)], 'concrete');
  p.wall(axis, v + 2.1, u0, u1, 0, 3, [arch(mid + 3, 2.6)], 'concrete');
  box(u0, 3, v - 2.4, u1, 3.35, v + 2.4, 'roof');
  box(mid - 0.2, 0, v - 0.1, mid + 0.2, 2.2, v + 1.9, 'steel', SLICK);
  box(u0 - 1.4, 0, v - 3, u0, 1.45, v - 1.6, 'crate');
  box(u1, 0, v + 1.6, u1 + 1.4, 1.45, v + 3, 'crate');
  if (n % 3 === 1) p.wall(across, u1 - 0.2, v - 1.9, v + 1.9, 0, 3, [door(v)], 'concrete');
}

/** A sunken passage with ramps out, partly plated over; the plates double as crossings. */
function trench(p: Plot, t: Trench): void {
  for (const r of t.legs) p.pit(r.x0, r.z0, r.x1, r.z1, TRENCH_DEPTH);
  for (const r of t.ramps) p.ramp(r.x0, r.z0, r.x1, r.z1, -TRENCH_DEPTH, 0, r.up, 'concrete', SLICK);
  for (const r of t.plates) p.box(r.x0, -0.25, r.z0, r.x1, 0, r.z1, 'deck', SLICK);
  // Freight along the lips, for cover on the way in.
  for (const [i, r] of t.legs.entries()) {
    const alongX = r.x1 - r.x0 > r.z1 - r.z0;
    const side = i % 2 ? 1 : -1;
    for (let at = 9, k = 0; at < (alongX ? r.x1 - r.x0 : r.z1 - r.z0) - 6; at += 16, k++) {
      const s = k % 2 ? side : -side;
      if (alongX) p.block(r.x0 + at, s < 0 ? r.z0 - 2.4 : r.z1 + 2.4, 2.4, k % 3 === 1 ? 2.2 : 1.1, 1.2, 'crate');
      else p.block(s < 0 ? r.x0 - 2.4 : r.x1 + 2.4, r.z0 + at, 1.2, k % 3 === 1 ? 2.2 : 1.1, 2.4, 'crate');
    }
  }
}

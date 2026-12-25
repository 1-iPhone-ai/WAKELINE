/**
 * Bakes the navigation graph from map geometry: walkable points on a grid (several floor levels
 * per column) joined by walk, crouch, drop, jump, mantle, cable, door and authored links.
 * Mantles are found by running the movement code itself, so they match what a bot gets in play.
 */
import { MOVE } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { closestSegmentT, distance, flatForward, hdistance, lerp, vec, yawFromDir } from '../../core/math';
import { startMantle } from '../../sim/movement';
import type { Sim } from '../../sim/sim';
import type { Actor, MantleState } from '../../sim/types';
import { Flag } from '../../world/brush';
import type { Brush } from '../../world/brush';
import { CollisionWorld } from '../../world/collision';
import type { DoorDef, MapDef, NavLink } from '../../world/map';
import { REST, flightTime, restOn, segmentTouches } from './geom';
import {
  ACT, NODE, NavMesh, RADIUS, STEP, bodyClear, bodySweep, columnAt, supportAt, walkableBrush,
} from './mesh';
import type { ColumnIndex, GraphData } from './mesh';

const STAND = MOVE.standHeight;
const CROUCH = MOVE.crouchHeight;
/** Level separation below which two surfaces in one column are the same node. */
const SAME_LEVEL = 0.1;
const MAX_DROP = 8;
/** Speed used to size gap jumps (a heavy weapon still sprints at about 6.9 m/s). */
const JUMP_SPEED_H = 7.2;

const DIR8: readonly [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const JITTER: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

/** Grid spacing: fine for arena maps, coarser for big ones. */
export function cellSizeFor(map: MapDef): number {
  const area = (map.bounds.max.x - map.bounds.min.x) * (map.bounds.max.z - map.bounds.min.z);
  return area <= 22_000 ? 0.5 : area <= 45_000 ? 0.65 : area <= 90_000 ? 0.8 : 1.0;
}

/** Growable edge list (millions of entries on big maps). */
class Edges {
  n = 0;
  from = new Int32Array(1 << 16);
  to = new Int32Array(1 << 16);
  cost = new Float32Array(1 << 16);
  act = new Uint8Array(1 << 16);
  ref = new Int32Array(1 << 16);
  aux = new Float32Array(1 << 16);

  add(from: number, to: number, cost: number, act: number, ref = -1, aux = 0): void {
    const n = this.n;
    if (n === this.from.length) this.grow();
    this.from[n] = from;
    this.to[n] = to;
    this.cost[n] = cost;
    this.act[n] = act;
    this.ref[n] = ref;
    this.aux[n] = aux;
    this.n = n + 1;
  }

  private grow(): void {
    const size = this.from.length * 2;
    const wider = <T extends Int32Array | Float32Array | Uint8Array>(a: T, make: new (n: number) => T): T => {
      const b = new make(size);
      b.set(a);
      return b;
    };
    this.from = wider(this.from, Int32Array);
    this.to = wider(this.to, Int32Array);
    this.cost = wider(this.cost, Float32Array);
    this.act = wider(this.act, Uint8Array);
    this.ref = wider(this.ref, Int32Array);
    this.aux = wider(this.aux, Float32Array);
  }
}

class Builder {
  private readonly map: MapDef;
  private readonly world: CollisionWorld;
  private readonly brushes: readonly Brush[];
  private readonly cols: ColumnIndex;
  private readonly x: number[] = [];
  private readonly y: number[] = [];
  private readonly z: number[] = [];
  private readonly flags: number[] = [];
  private readonly colStart: Int32Array;
  private readonly extras = new Map<number, number[]>();
  private gridCount = 0;
  private readonly edges = new Edges();
  /** from * 2^21 + to for special edges already added. */
  private readonly special = new Set<number>();
  private readonly vias = new Map<string, number>();
  private readonly doorColumns = new Map<number, DoorDef[]>();
  /** Fake sim for running movement probes on static geometry. */
  private readonly probeSim: Sim;

  constructor(map: MapDef) {
    this.map = map;
    this.brushes = map.brushes;
    this.world = new CollisionWorld(map.brushes);
    for (let i = 0; i < map.brushes.length; i++) if (map.brushes[i]!.flags & Flag.Door) this.world.setEnabled(i, false);
    this.probeSim = { time: 0, world: this.world, emit: () => {} } as unknown as Sim;
    this.cols = this.indexColumns(cellSizeFor(map));
    this.colStart = new Int32Array(this.cols.nx * this.cols.nz + 1);
    this.indexDoors();
  }

  build(): NavMesh {
    this.sampleNodes();
    this.walkEdges();
    this.doorways();
    this.gapEdges();
    this.mantleEdges();
    this.cableEdges();
    this.linkEdges();
    this.extraDrops();
    this.connectExtras();
    return new NavMesh(this.map, this.world, this.pack());
  }

  // ------------------------------------------------------------ columns and nodes

  private indexColumns(cell: number): ColumnIndex {
    const { min, max } = this.map.bounds;
    const nx = Math.max(1, Math.ceil((max.x - min.x) / cell));
    const nz = Math.max(1, Math.ceil((max.z - min.z) / cell));
    const pad = RADIUS + cell + 0.05;
    const count = new Int32Array(nx * nz);
    const span = (lo: number, hi: number, origin: number, n: number): [number, number] => [
      Math.max(0, Math.ceil((lo - pad - origin) / cell - 0.5)),
      Math.min(n - 1, Math.floor((hi + pad - origin) / cell - 0.5)),
    ];
    const each = (fn: (column: number, brush: number) => void) => {
      for (let bi = 0; bi < this.brushes.length; bi++) {
        const b = this.brushes[bi]!;
        if (!(b.flags & Flag.Solid) || b.flags & Flag.Door) continue;
        const [i0, i1] = span(b.min.x, b.max.x, min.x, nx);
        const [k0, k1] = span(b.min.z, b.max.z, min.z, nz);
        for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) fn(i + k * nx, bi);
      }
    };
    each((c) => count[c]!++);
    const listStart = new Int32Array(nx * nz + 1);
    for (let c = 0; c < nx * nz; c++) listStart[c + 1] = (listStart[c] as number) + (count[c] as number);
    const list = new Int32Array(listStart[nx * nz] as number);
    count.fill(0);
    each((c, b) => {
      list[(listStart[c] as number) + count[c]!++] = b;
    });
    return { cell, originX: min.x, originZ: min.z, nx, nz, listStart, list };
  }

  /** Plain surface height near y at (x, z) within tol, from this column's brushes. */
  private surfaceNear(c: number, x: number, z: number, y: number, tol: number): number {
    let best = NaN;
    const { listStart, list } = this.cols;
    for (let i = listStart[c] as number; i < (listStart[c + 1] as number); i++) {
      const b = this.brushes[list[i] as number]!;
      if (!walkableBrush(b)) continue;
      const t = restOn(b, x, z, 0);
      if (Number.isNaN(t) || REST.ny < MOVE.walkableNormalY || Math.abs(t - y) > tol) continue;
      if (!(best >= t)) best = t;
    }
    return best;
  }

  /** Where a body standing over surface height y really rests (higher steps nearby carry it). */
  private restAt(c: number, x: number, z: number, y: number): number {
    let best = y;
    const { listStart, list } = this.cols;
    for (let i = listStart[c] as number; i < (listStart[c + 1] as number); i++) {
      const b = this.brushes[list[i] as number]!;
      if (b.max.y < y - 0.01 || b.min.y > y + STEP + 0.5 || !walkableBrush(b)) continue;
      const t = restOn(b, x, z, RADIUS);
      if (Number.isNaN(t) || REST.ny < MOVE.walkableNormalY) continue;
      if (t > best && t <= y + STEP + 0.005) best = t;
    }
    return best;
  }

  /** False when no brush in the column can touch a standing body at (x, y, z). */
  private crowded(c: number, x: number, y: number, z: number): boolean {
    const { listStart, list } = this.cols;
    const margin = RADIUS + 0.05;
    for (let i = listStart[c] as number; i < (listStart[c + 1] as number); i++) {
      const b = this.brushes[list[i] as number]!;
      if (b.max.y <= y + 0.005 || b.min.y >= y + STAND + 0.05) continue;
      if (x < b.min.x - margin || x > b.max.x + margin || z < b.min.z - margin || z > b.max.z + margin) continue;
      return true;
    }
    return false;
  }

  private fit(c: number, x: number, z: number, y: number): { x: number; y: number; z: number; crouch: boolean } | null {
    if (!this.crowded(c, x, y, z) || bodyClear(this.world, x, y, z, STAND)) return { x, y, z, crouch: false };
    if (bodyClear(this.world, x, y, z, CROUCH)) return { x, y, z, crouch: true };
    // Blocked in the middle of the cell: try around it (narrow ledges and doorways).
    const off = this.cols.cell * 0.34;
    let low: { x: number; y: number; z: number; crouch: boolean } | null = null;
    for (const [dx, dz] of JITTER) {
      const px = x + dx * off;
      const pz = z + dz * off;
      const s = this.surfaceNear(c, px, pz, y, 0.45);
      if (Number.isNaN(s)) continue;
      const py = this.restAt(c, px, pz, s);
      if (Math.abs(py - y) > 0.45) continue;
      if (bodyClear(this.world, px, py, pz, STAND)) return { x: px, y: py, z: pz, crouch: false };
      if (!low && bodyClear(this.world, px, py, pz, CROUCH)) low = { x: px, y: py, z: pz, crouch: true };
    }
    return low;
  }

  private nodeFlags(c: number, x: number, y: number, z: number, crouch: boolean): number {
    let f = crouch ? NODE.crouch : 0;
    const margin = RADIUS + this.cols.cell;
    const { listStart, list } = this.cols;
    for (let i = listStart[c] as number; i < (listStart[c + 1] as number); i++) {
      const b = this.brushes[list[i] as number]!;
      if (b.max.y <= y + 0.1 || b.min.y >= y + 1.85) continue;
      if (x < b.min.x - margin || x > b.max.x + margin || z < b.min.z - margin || z > b.max.z + margin) continue;
      f |= NODE.near;
      const wide = vec(x, y + (STEP + STAND) / 2 + 0.02, z);
      if (this.world.overlaps(wide, RADIUS + 0.3, (STAND - STEP) / 2, Flag.Solid)) f |= NODE.tight;
      break;
    }
    return f;
  }

  private addNode(c: number, p: { x: number; y: number; z: number; crouch: boolean }): number {
    const id = this.x.length;
    this.x.push(p.x);
    this.y.push(p.y);
    this.z.push(p.z);
    this.flags.push(this.nodeFlags(c, p.x, p.y, p.z, p.crouch));
    return id;
  }

  private sampleNodes(): void {
    const { cell, originX, originZ, nx, nz, listStart, list } = this.cols;
    const yLo = this.map.killY + 0.5;
    const yHi = this.map.bounds.max.y + 0.5;
    const tops: number[] = [];
    for (let k = 0; k < nz; k++) {
      for (let i = 0; i < nx; i++) {
        const c = i + k * nx;
        this.colStart[c] = this.x.length;
        const x = originX + (i + 0.5) * cell;
        const z = originZ + (k + 0.5) * cell;
        tops.length = 0;
        for (let li = listStart[c] as number; li < (listStart[c + 1] as number); li++) {
          const b = this.brushes[list[li] as number]!;
          if (!walkableBrush(b)) continue;
          const t = restOn(b, x, z, 0);
          if (!Number.isNaN(t) && REST.ny >= MOVE.walkableNormalY && t >= yLo && t <= yHi) tops.push(t);
        }
        if (!tops.length) continue;
        if (tops.length > 1) tops.sort((a, b) => a - b);
        let last = -Infinity;
        for (const top of tops) {
          const rest = this.restAt(c, x, z, top);
          if (rest - last < SAME_LEVEL) continue;
          const spot = this.fit(c, x, z, rest);
          if (!spot || spot.y - last < SAME_LEVEL) continue;
          this.addNode(c, spot);
          last = spot.y;
        }
      }
    }
    this.colStart[nx * nz] = this.x.length;
    this.gridCount = this.x.length;
  }

  private columnNodes(c: number, out: number[]): number[] {
    out.length = 0;
    for (let n = this.colStart[c] as number; n < (this.colStart[c + 1] as number); n++) out.push(n);
    const ex = this.extras.get(c);
    if (ex) for (const n of ex) out.push(n);
    return out;
  }

  private addExtra(p: Vec3): number {
    const c = columnAt(this.cols, p.x, p.z);
    if (c < 0) return -1;
    let crouch = false;
    if (!bodyClear(this.world, p.x, p.y, p.z, STAND)) {
      if (!bodyClear(this.world, p.x, p.y, p.z, CROUCH)) return -1;
      crouch = true;
    }
    const id = this.addNode(c, { x: p.x, y: p.y, z: p.z, crouch });
    let ex = this.extras.get(c);
    if (!ex) this.extras.set(c, (ex = []));
    ex.push(id);
    return id;
  }

  /** Node near (x, z) with height in [lo, hi]: the highest level, then the closest. */
  private nodeIn(x: number, z: number, lo: number, hi: number, maxDist: number): number {
    const { cell, originX, originZ, nx, nz } = this.cols;
    const i0 = Math.max(0, Math.floor((x - maxDist - originX) / cell));
    const i1 = Math.min(nx - 1, Math.floor((x + maxDist - originX) / cell));
    const k0 = Math.max(0, Math.floor((z - maxDist - originZ) / cell));
    const k1 = Math.min(nz - 1, Math.floor((z + maxDist - originZ) / cell));
    let best = -1;
    let bestScore = Infinity;
    const consider = (n: number) => {
      const y = this.y[n]!;
      if (y < lo || y > hi) return;
      const d = Math.hypot(this.x[n]! - x, this.z[n]! - z);
      if (d > maxDist) return;
      const score = d - 4 * y;
      if (score < bestScore) {
        best = n;
        bestScore = score;
      }
    };
    for (let k = k0; k <= k1; k++) {
      for (let i = i0; i <= i1; i++) {
        const c = i + k * nx;
        for (let n = this.colStart[c] as number; n < (this.colStart[c + 1] as number); n++) consider(n);
        const ex = this.extras.get(c);
        if (ex) for (const n of ex) consider(n);
      }
    }
    return best;
  }

  // ------------------------------------------------------------ walking

  private support(x: number, z: number, lo: number, hi: number, radius = 0.3): number {
    return supportAt(this.brushes, this.cols, x, z, lo, hi, radius);
  }

  private sweep(ax: number, ay: number, az: number, bx: number, by: number, bz: number, height: number): boolean {
    return bodySweep(this.world, ax, ay, az, bx, by, bz, height);
  }

  private doorBetween(a: number, b: number): number {
    const near = this.doorColumns.get(columnAt(this.cols, this.x[a]!, this.z[a]!));
    if (!near) return -1;
    for (const d of near) {
      const span = d.axis === 'x';
      const ac = (span ? this.z[a]! : this.x[a]!) - (span ? d.center.z : d.center.x);
      const bc = (span ? this.z[b]! : this.x[b]!) - (span ? d.center.z : d.center.x);
      if ((ac > 0 && bc > 0) || (ac < 0 && bc < 0) || ac === bc) continue;
      const t = ac / (ac - bc);
      const al = span ? this.x[a]! + (this.x[b]! - this.x[a]!) * t : this.z[a]! + (this.z[b]! - this.z[a]!) * t;
      if (Math.abs(al - (span ? d.center.x : d.center.z)) > d.width / 2) continue;
      if (Math.min(this.y[a]!, this.y[b]!) > d.center.y + 1.5 || Math.max(this.y[a]!, this.y[b]!) < d.center.y - 1.5) continue;
      return d.id;
    }
    return -1;
  }

  /** Add walk (or crouch or door) edges both ways if a body can go between the two nodes. */
  private walkLink(a: number, b: number): boolean {
    const ax = this.x[a]!, ay = this.y[a]!, az = this.z[a]!;
    const bx = this.x[b]!, by = this.y[b]!, bz = this.z[b]!;
    const dh = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
    const dy = by - ay;
    if (dh < 0.01 || Math.abs(dy) > Math.max(STEP, dh * 1.05) + 0.02) return false;
    const fa = this.flags[a]!;
    const fb = this.flags[b]!;
    const complex = ((fa | fb) & (NODE.near | NODE.crouch)) !== 0 || Math.abs(dy) > 0.02;
    let act: number = ACT.walk;
    if (complex) {
      // Ground all the way: from the lower end up, never rising more than a step at once.
      const up = dy >= 0;
      const lx = up ? ax : bx, ly = up ? ay : by, lz = up ? az : bz;
      const hx = up ? bx : ax, hy = up ? by : ay, hz = up ? bz : az;
      const n = Math.max(2, Math.ceil(dh / 0.2));
      let prev = ly;
      for (let s = 1; s < n; s++) {
        const y = this.support(lx + ((hx - lx) * s) / n, lz + ((hz - lz) * s) / n, prev - 0.45, prev + STEP + 0.005);
        if (Number.isNaN(y)) return false;
        prev = y;
      }
      if (hy - prev > STEP + 0.005 || prev - hy > 0.45) return false;
      const top = Math.max(ay, by) + 0.02;
      const low = ((fa | fb) & NODE.crouch) !== 0;
      if (low || !this.sweep(ax, top, az, bx, top, bz, STAND)) {
        if (!this.sweep(ax, top, az, bx, top, bz, CROUCH)) return false;
        act = ACT.slide;
      }
    } else if (this.cols.cell > 0.75 && Number.isNaN(this.support((ax + bx) / 2, (az + bz) / 2, ay - 0.45, ay + 0.45))) {
      return false;
    }
    // Door frames are walls, so only nodes near something can be on two sides of one.
    let ref = -1;
    if (complex && this.map.doors.length) {
      ref = this.doorBetween(a, b);
      if (ref >= 0) act = ACT.door;
    }
    const cost = Math.sqrt(dh * dh + dy * dy) * (act === ACT.slide ? 1.35 : 1) + (act === ACT.door ? 0.6 : 0);
    this.edges.add(a, b, cost, act, ref);
    this.edges.add(b, a, cost, act, ref);
    return true;
  }

  private walkEdges(): void {
    const { nx, nz } = this.cols;
    const start = this.colStart;
    for (let k = 0; k < nz; k++) {
      for (let i = 0; i < nx; i++) {
        const c = i + k * nx;
        const from = start[c]!;
        const to = start[c + 1]!;
        if (from === to) continue;
        for (let dir = 0; dir < 4; dir++) {
          // East, south, south-east and south-west: every neighbouring pair once.
          const di = dir === 0 || dir === 2 ? 1 : dir === 1 ? 0 : -1;
          const dk = dir === 0 ? 0 : 1;
          if (i + di < 0 || i + di >= nx || k + dk >= nz) continue;
          const o = c + di + dk * nx;
          for (let a = from; a < to; a++) {
            for (let b = start[o]!; b < start[o + 1]!; b++) {
              // Level neighbours that did not connect in a straight line may still pass a doorway.
              if (!this.walkLink(a, b) && dir < 2) this.sidestep(a, b);
            }
          }
        }
        // Step over a column where no point fitted (very narrow gaps).
        for (let dir = 0; dir < 2; dir++) {
          const di = dir === 0 ? 2 : 0;
          const dk = 2 - di;
          if (i + di >= nx || k + dk >= nz) continue;
          const o = c + di + dk * nx;
          if (start[o] === start[o + 1]) continue;
          const mid = c + di / 2 + (dk / 2) * nx;
          for (let a = from; a < to; a++) {
            let covered = false;
            for (let m = start[mid]!; m < start[mid + 1]!; m++) covered ||= Math.abs(this.y[m]! - this.y[a]!) < 0.45;
            if (!covered) for (let b = start[o]!; b < start[o + 1]!; b++) this.walkLink(a, b);
          }
        }
      }
    }
  }

  /**
   * Two level neighbours near walls with something between them: a doorway may still join them
   * if both are shifted sideways onto its line.
   */
  private sidestep(a: number, b: number): void {
    const fa = this.flags[a]!;
    const fb = this.flags[b]!;
    if (!(fa & fb & NODE.near) || (fa | fb) & NODE.crouch) return;
    const ax = this.x[a]!, ay = this.y[a]!, az = this.z[a]!;
    const bx = this.x[b]!, by = this.y[b]!, bz = this.z[b]!;
    if (Math.abs(by - ay) > 0.02) return;
    const len = Math.hypot(bx - ax, bz - az);
    const px = -(bz - az) / len;
    const pz = (bx - ax) / len;
    for (const shift of [0.25, -0.25, 0.5, -0.5]) {
      const x0 = ax + px * shift, z0 = az + pz * shift;
      const x1 = bx + px * shift, z1 = bz + pz * shift;
      if (!bodyClear(this.world, x0, ay, z0, STAND) || !bodyClear(this.world, x1, by, z1, STAND)) continue;
      const top = ay + 0.02;
      if (!this.sweep(x0, top, z0, x1, top, z1, STAND) || !this.sweep(ax, top, az, x0, top, z0, STAND) ||
          !this.sweep(x1, top, z1, bx, top, bz, STAND)) continue;
      const v = this.viaNode(x0, ay, z0);
      const w = this.viaNode(x1, by, z1);
      if (v < 0 || w < 0) return;
      this.walkLink(a, v);
      this.walkLink(v, w);
      this.walkLink(w, b);
      return;
    }
  }

  /** An extra node at this spot, shared by everything that asks for the same place. */
  private viaNode(x: number, y: number, z: number): number {
    const key = `${Math.round(x * 5)},${Math.round(y * 5)},${Math.round(z * 5)}`;
    let n = this.vias.get(key);
    if (n === undefined) this.vias.set(key, (n = this.addExtra(vec(x, y, z))));
    return n;
  }

  // ------------------------------------------------------------ doors

  private indexDoors(): void {
    const { cell, originX, originZ, nx, nz } = this.cols;
    for (const d of this.map.doors) {
      const reach = d.width / 2 + cell * 2;
      const i0 = Math.max(0, Math.floor((d.center.x - reach - originX) / cell));
      const i1 = Math.min(nx - 1, Math.floor((d.center.x + reach - originX) / cell));
      const k0 = Math.max(0, Math.floor((d.center.z - reach - originZ) / cell));
      const k1 = Math.min(nz - 1, Math.floor((d.center.z + reach - originZ) / cell));
      for (let k = k0; k <= k1; k++) {
        for (let i = i0; i <= i1; i++) {
          const list = this.doorColumns.get(i + k * nx);
          if (list) list.push(d);
          else this.doorColumns.set(i + k * nx, [d]);
        }
      }
    }
  }

  /** A guaranteed straight way through every door, whatever the grid spacing. */
  private doorways(): void {
    for (const d of this.map.doors) {
      const nx = d.axis === 'x' ? 0 : 0.7;
      const nz = d.axis === 'x' ? 0.7 : 0;
      const floor = this.support(d.center.x, d.center.z, d.center.y - 0.5, d.center.y + 0.45);
      const y = Number.isNaN(floor) ? d.center.y : floor;
      const a = this.viaNode(d.center.x - nx, y, d.center.z - nz);
      const b = this.viaNode(d.center.x + nx, y, d.center.z + nz);
      if (a >= 0 && b >= 0) this.walkLink(a, b);
    }
  }

  // ------------------------------------------------------------ drops and gap jumps

  private addSpecial(a: number, b: number, cost: number, act: number, ref = -1, aux = 0): void {
    const key = a * 2 ** 21 + b;
    if (a === b || this.special.has(key)) return;
    this.special.add(key);
    this.edges.add(a, b, cost, act, ref, aux);
  }

  /** Bit d set when no neighbour node at a similar height lies in direction d. */
  private openSides(): Uint8Array {
    const { nx, nz, cell } = this.cols;
    const mask = new Uint8Array(this.gridCount);
    const reach = Math.max(STEP, cell * 1.42) + 0.02;
    for (let k = 0; k < nz; k++) {
      for (let i = 0; i < nx; i++) {
        const c = i + k * nx;
        for (let n = this.colStart[c] as number; n < (this.colStart[c + 1] as number); n++) {
          const y = this.y[n]!;
          for (let d = 0; d < 8; d++) {
            const [di, dk] = DIR8[d]!;
            const ii = i + di;
            const kk = k + dk;
            let found = false;
            if (ii >= 0 && ii < nx && kk >= 0 && kk < nz) {
              const o = ii + kk * nx;
              for (let m = this.colStart[o] as number; m < (this.colStart[o + 1] as number); m++) {
                const dy = this.y[m]! - y;
                if (Math.abs(dy) > reach) continue;
                // More than a step apart is only level across a slope: a ledge has nothing halfway.
                if (Math.abs(dy) > STEP && Number.isNaN(this.support(this.x[n]! + (di * cell) / 2, this.z[n]! + (dk * cell) / 2, y + dy / 2 - 0.2, y + dy / 2 + 0.2, 0))) continue;
                found = true;
                break;
              }
            }
            if (!found) mask[n]! |= 1 << d;
          }
        }
      }
    }
    return mask;
  }

  private gapEdges(): void {
    const open = this.openSides();
    const maxFlight = flightTime(-1.5);
    for (let a = 0; a < this.gridCount; a++) {
      const mask = open[a]!;
      if (!mask) continue;
      const crouch = (this.flags[a]! & NODE.crouch) !== 0;
      for (let d = 0; d < 16; d++) {
        // Only look outward, toward sides without ground.
        const near = d % 2 === 0 ? 1 << (d / 2) : (1 << ((d - 1) / 2)) | (1 << (((d + 1) / 2) % 8));
        if (!(mask & near)) continue;
        const angle = (d * Math.PI) / 8;
        const ux = Math.cos(angle);
        const uz = Math.sin(angle);
        const edge = this.ledge(a, ux, uz);
        if (Number.isNaN(edge)) continue;
        this.tryDrop(a, ux, uz, edge);
        if (!crouch) this.tryJump(a, ux, uz, edge, 0.3 + 0.93 * JUMP_SPEED_H * maxFlight);
      }
    }
  }

  /** How far from node `a`, heading (ux, uz), a clean ledge lies: NaN when there is none. */
  private ledge(a: number, ux: number, uz: number): number {
    const ax = this.x[a]!, ay = this.y[a]!, az = this.z[a]!;
    // Level ground up to the edge (not down a staircase and over its rail).
    let edge = NaN;
    for (let s = 0.1; s <= 1.21; s += 0.1) {
      const y = this.support(ax + ux * s, az + uz * s, ay - 0.45, ay + 0.42, 0);
      if (Number.isNaN(y)) edge = s;
      if (Number.isNaN(y) || Math.abs(y - ay) > 0.12) break;
    }
    if (Number.isNaN(edge)) return NaN;
    const up = ay + this.lift(a);
    return this.sweep(ax, up, az, ax + ux * (edge + 0.35), up, az + uz * (edge + 0.35), CROUCH) ? edge : NaN;
  }

  /** How far off the floor the way out over a ledge is tested: barely, where the roof only lets a crouch by. */
  private lift(a: number): number {
    return this.flags[a]! & NODE.crouch ? 0.02 : 0.45;
  }

  /**
   * Places added after the ledge pass (the top of a wall too thin for the grid to stand on, say)
   * need ways down of their own, or whoever climbs up there stays.
   */
  private extraDrops(): void {
    for (let a = this.gridCount; a < this.x.length; a++) {
      for (let d = 0; d < 8; d++) {
        const ux = Math.cos((d * Math.PI) / 4);
        const uz = Math.sin((d * Math.PI) / 4);
        const edge = this.ledge(a, ux, uz);
        if (!Number.isNaN(edge)) this.tryDrop(a, ux, uz, edge);
      }
    }
  }

  private tryDrop(a: number, ux: number, uz: number, edge: number): void {
    const ax = this.x[a]!, ay = this.y[a]!, az = this.z[a]!;
    for (const s of [0.45, 0.85, 1.35, 2.0]) {
      const b = this.nodeIn(ax + ux * (edge + s), az + uz * (edge + s), ay - MAX_DROP, ay - STEP - 0.01, 0.5);
      if (b < 0) continue;
      const bx = this.x[b]!, by = this.y[b]!, bz = this.z[b]!;
      // Walk out level, then fall.
      const up = ay + this.lift(a);
      if (!this.sweep(ax, up, az, bx, up, bz, CROUCH) || !this.sweep(bx, up, bz, bx, by + 0.02, bz, CROUCH)) continue;
      const fall = ay - by;
      // Something low overhead on the way out (a lintel, a windscreen): go crouched.
      const low = this.sweep(ax, up, az, bx, up, bz, STAND - 0.3) ? 0 : 1;
      this.addSpecial(a, b, Math.hypot(bx - ax, bz - az) + 0.6 + fall * 0.2 + (fall > 5.3 ? 3 : 0), ACT.drop, -1, low);
      return;
    }
  }

  private tryJump(a: number, ux: number, uz: number, edge: number, maxGap: number): void {
    const ax = this.x[a]!, ay = this.y[a]!, az = this.z[a]!;
    for (let s = edge + 0.15; s - edge <= maxGap; s += 0.15) {
      const land = this.support(ax + ux * s, az + uz * s, ay - 1.5, ay + 0.95, 0);
      if (Number.isNaN(land)) continue;
      const gap = s - edge;
      if (gap < 0.55) return; // A crack: walking covers it.
      if (gap > 0.3 + 0.93 * JUMP_SPEED_H * flightTime(land - ay)) return;
      let b = -1;
      for (const past of [0.25, 0.6]) {
        b = this.nodeIn(ax + ux * (s + past), az + uz * (s + past), land - 0.3, land + 0.4, 0.45);
        if (b >= 0) break;
      }
      if (b < 0 || !this.arcClear(a, b, edge)) return;
      const dist = Math.hypot(this.x[b]! - ax, this.z[b]! - az);
      this.addSpecial(a, b, dist + 1.2 + (gap > 3.5 ? 0.8 : 0), ACT.jump, -1, edge - 0.05);
      return;
    }
  }

  /** Does a jump from just short of the edge reach node b without hitting anything on the way? */
  private arcClear(a: number, b: number, edge: number): boolean {
    const bx = this.x[b]!, by = this.y[b]!, bz = this.z[b]!;
    const dx = bx - this.x[a]!, dz = bz - this.z[a]!;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) return false;
    const ux = dx / len, uz = dz / len;
    const start = Math.max(0, edge - 0.1);
    const x0 = this.x[a]! + ux * start, z0 = this.z[a]! + uz * start, y0 = this.y[a]! + 0.03;
    const time = flightTime(by - y0);
    if (Number.isNaN(time)) return false;
    const speed = Math.min(7.5, Math.hypot(bx - x0, bz - z0) / time);
    const half = STAND / 2;
    let px = x0, py = y0, pz = z0;
    for (let t = 0.05; t <= time + 0.3; t += 0.05) {
      const x = x0 + ux * speed * t;
      const z = z0 + uz * speed * t;
      const y = y0 + MOVE.jumpSpeed * t - 0.5 * MOVE.gravity * t * t;
      const hit = this.world.trace(vec(px, py + half, pz), vec(x, y + half, z), RADIUS - 0.02, half - 0.01, Flag.Solid);
      if (hit.startSolid) return false;
      if (hit.fraction < 1) {
        const feet = hit.point.y - half;
        return hit.normal.y >= 0.7 && Math.abs(feet - by) < 0.35 && Math.hypot(hit.point.x - bx, hit.point.z - bz) < 1.5;
      }
      px = x;
      py = y;
      pz = z;
    }
    return false;
  }

  // ------------------------------------------------------------ mantles and vaults

  private mantleEdges(): void {
    const { listStart, list } = this.cols;
    const reach = RADIUS + MOVE.mantleProbe;
    const near: Brush[] = [];
    for (let a = 0; a < this.gridCount; a++) {
      const flags = this.flags[a]!;
      if (!(flags & NODE.near) || flags & NODE.crouch) continue;
      const ax = this.x[a]!, ay = this.y[a]!, az = this.z[a]!;
      const c = columnAt(this.cols, ax, az);
      near.length = 0;
      for (let li = listStart[c] as number; li < (listStart[c + 1] as number); li++) {
        const b = this.brushes[list[li] as number]!;
        const top = b.max.y - ay;
        if (b.flags & Flag.NoMantle || top < MOVE.mantleMinHeight - 0.01 || top > MOVE.mantleMaxHeight + 0.05) continue;
        if (ax < b.min.x - reach || ax > b.max.x + reach || az < b.min.z - reach || az > b.max.z + reach) continue;
        near.push(b);
      }
      if (!near.length) continue;
      for (let d = 0; d < 8; d++) {
        const yaw = (d * Math.PI) / 4;
        const f = flatForward(yaw);
        if (!near.some((b) => segmentTouches(b, ax, az, ax + f.x * reach, az + f.z * reach, 0.02))) continue;
        const move = this.probeMantle(vec(ax, ay, az), yaw);
        if (!move) continue;
        const land = this.mantleLanding(move, f);
        if (!land) continue;
        const rise = land.y - ay;
        const high = Math.max(ay, land.y) + 0.02;
        if (Math.abs(rise) <= STEP && this.sweep(ax, high, az, land.x, high, land.z, STAND)) continue;
        let b = this.nodeIn(land.x, land.z, land.y - 0.35, land.y + 0.35, 0.6);
        if (b < 0) b = this.addExtra(land);
        if (b < 0) continue;
        const cost = Math.hypot(this.x[b]! - ax, this.z[b]! - az) + 2.5 + Math.max(0, rise) * 0.6;
        this.addSpecial(a, b, cost, ACT.mantle, -1, yaw);
      }
    }
  }

  /** What pressing jump here, facing `yaw`, would mantle or vault (run by the movement code). */
  private probeMantle(pos: Vec3, yaw: number): MantleState | null {
    const actor = {
      pos, yaw, vel: vec(), life: 'alive',
      move: { mantleBlockedUntil: 0, mantle: null as MantleState | null },
    };
    return startMantle(this.probeSim, actor as unknown as Actor, MOVE.mantleMaxHeight) ? actor.move.mantle : null;
  }

  private mantleLanding(m: MantleState, f: Vec3): Vec3 | null {
    if (m.kind === 'vault') return vec(m.to.x, m.to.y - 0.01, m.to.z);
    const half = (m.endCrouched ? CROUCH : STAND) / 2;
    const top = vec(m.to.x, m.to.y + half, m.to.z);
    const down = this.world.trace(top, vec(top.x, top.y - MOVE.groundSnap, top.z), RADIUS, half, Flag.Solid);
    if (!down.startSolid && down.fraction < 1 && down.normal.y >= MOVE.walkableNormalY) {
      return vec(m.to.x, down.point.y - half, m.to.z);
    }
    // Over a thin wall: the body keeps a little speed and drops down the far side.
    return this.fall(m.to, f.x * 2, 0, f.z * 2);
  }

  /** Ballistic fall of a standing body; returns where it lands. */
  private fall(from: Vec3, vx: number, vy: number, vz: number): Vec3 | null {
    const half = STAND / 2;
    let p = vec(from.x, from.y + half, from.z);
    const dt = 1 / 30;
    for (let i = 0; i < 75; i++) {
      vy -= MOVE.gravity * dt;
      const next = vec(p.x + vx * dt, p.y + vy * dt, p.z + vz * dt);
      const hit = this.world.trace(p, next, RADIUS, half, Flag.Solid);
      if (hit.startSolid) return null;
      if (hit.fraction < 1) {
        if (hit.normal.y >= MOVE.walkableNormalY) return vec(hit.point.x, hit.point.y - half, hit.point.z);
        vx = 0;
        vz = 0;
        if (hit.normal.y < -0.5) vy = 0;
        p = hit.point;
      } else p = next;
      if (p.y < this.map.killY) return null;
    }
    return null;
  }

  // ------------------------------------------------------------ cables

  private cableEdges(): void {
    for (const cable of this.map.cables) {
      const len = distance(cable.a, cable.b);
      if (len < 2) continue;
      const u = vec((cable.b.x - cable.a.x) / len, (cable.b.y - cable.a.y) / len, (cable.b.z - cable.a.z) / len);
      const hang = (t: number) => {
        const p = lerp(cable.a, cable.b, t);
        p.y -= MOVE.cableHang;
        return p;
      };
      const samples = [0.3 / len];
      for (let s = 3; s < len - 1; s += 3) samples.push(s / len);
      samples.push(1 - 0.3 / len);
      const best = new Map<number, { a: number; b: number; cost: number; exit: number }>();
      for (const t0 of samples) {
        const board = this.boardingNode(lerp(cable.a, cable.b, t0));
        if (!board) continue;
        const a = board.node;
        const hand = vec(this.x[a]!, this.y[a]! + MOVE.cableHang + (board.jump ? 0.7 : 0), this.z[a]!);
        const t = closestSegmentT(cable.a, cable.b, hand);
        const start = hang(t);
        if (!bodyClear(this.world, start.x, start.y, start.z, STAND)) continue;
        for (const dir of [1, -1] as const) {
          // How far the ride gets before it ends or something knocks the rider off.
          let end = dir > 0 ? 1 : 0;
          for (let s = 0.25; ; s += 0.25) {
            const at = t + (dir * s) / len;
            if (at >= 1 || at <= 0) break;
            const p = hang(at);
            if (!bodyClear(this.world, p.x, p.y, p.z, STAND)) {
              end = t + (dir * Math.max(0, s - 0.25)) / len;
              break;
            }
          }
          const exits: number[] = [];
          for (let s = 3; dir * (t + (dir * s) / len - end) < -0.5 / len; s += 3) exits.push(t + (dir * s) / len);
          exits.push(end);
          for (const exit of exits) {
            const ride = Math.abs(exit - t) * len;
            if (ride < 2) continue;
            const feet = hang(exit);
            const land = this.fall(feet, u.x * dir * MOVE.cableSpeed, u.y * dir * MOVE.cableSpeed, u.z * dir * MOVE.cableSpeed);
            if (!land) continue;
            const b = this.nodeIn(land.x, land.z, land.y - 0.35, land.y + 0.35, 1.0);
            if (b < 0 || b === a) continue;
            const cost = 2 + ride * 0.7 + hdistance(feet, land) * 0.5 + (board.jump ? 0.5 : 0);
            const key = a * 2 ** 21 + b;
            const old = best.get(key);
            if (!old || cost < old.cost) best.set(key, { a, b, cost, exit });
          }
        }
      }
      for (const e of best.values()) this.addSpecial(e.a, e.b, e.cost, ACT.cable, cable.id, e.exit);
    }
  }

  /** A node from which the cable point can be grabbed, standing or with a jump. */
  private boardingNode(p: Vec3): { node: number; jump: boolean } | null {
    const { cell, originX, originZ, nx, nz } = this.cols;
    let found: { node: number; jump: boolean } | null = null;
    let bestScore = Infinity;
    const reach = Math.ceil(1 / cell);
    const ci = Math.floor((p.x - originX) / cell);
    const ck = Math.floor((p.z - originZ) / cell);
    const list: number[] = [];
    for (let k = Math.max(0, ck - reach); k <= Math.min(nz - 1, ck + reach); k++) {
      for (let i = Math.max(0, ci - reach); i <= Math.min(nx - 1, ci + reach); i++) {
        for (const n of this.columnNodes(i + k * nx, list)) {
          const hd = Math.hypot(this.x[n]! - p.x, this.z[n]! - p.z);
          if (hd > 1) continue;
          const dy = p.y - (this.y[n]! + MOVE.cableHang);
          if (dy < -0.85 || dy > 1.6 || this.flags[n]! & NODE.crouch) continue;
          const jump = dy > 0.8;
          if (jump && !bodyClear(this.world, this.x[n]!, this.y[n]! + 0.7, this.z[n]!, STAND)) continue;
          const score = hd + (jump ? 1 : 0);
          if (score < bestScore) {
            bestScore = score;
            found = { node: n, jump };
          }
        }
      }
    }
    return found;
  }

  // ------------------------------------------------------------ authored links

  private anchorFor(p: Vec3): number {
    const n = this.nodeIn(p.x, p.z, p.y - 0.4, p.y + 0.4, 0.75);
    return n >= 0 ? n : this.addExtra(p);
  }

  private linkEdges(): void {
    for (const link of this.map.navLinks) {
      const a = this.anchorFor(link.from);
      const b = this.anchorFor(link.to);
      if (a < 0 || b < 0) continue;
      this.authored(a, b, link.action);
      if (link.twoWay) {
        const up = this.y[b]! - this.y[a]!;
        // Coming back down a mantle is just a drop.
        this.authored(b, a, link.action === 'mantle' && up > STEP ? 'drop' : link.action === 'drop' && up < -STEP ? 'mantle' : link.action);
      }
    }
  }

  private authored(a: number, b: number, action: NavLink['action']): void {
    const dx = this.x[b]! - this.x[a]!, dy = this.y[b]! - this.y[a]!, dz = this.z[b]! - this.z[a]!;
    const dh = Math.hypot(dx, dz);
    const length = Math.hypot(dh, dy);
    if (action === 'jump') {
      let edge = 0;
      for (let s = 0.1; s < dh; s += 0.1) {
        if (Number.isNaN(this.support(this.x[a]! + (dx / dh) * s, this.z[a]! + (dz / dh) * s, this.y[a]! - 0.45, this.y[a]! + 0.42, 0))) {
          edge = s - 0.05;
          break;
        }
      }
      this.edges.add(a, b, length + 1, ACT.jump, -1, edge);
    } else if (action === 'mantle') this.edges.add(a, b, length + 2.5, ACT.mantle, -1, yawFromDir(vec(dx, 0, dz)));
    else if (action === 'drop') this.edges.add(a, b, length + 0.5, ACT.drop);
    else this.edges.add(a, b, length * (action === 'slide' ? 1.2 : 0.95), action === 'slide' ? ACT.slide : ACT.walk);
    this.special.add(a * 2 ** 21 + b);
  }

  private connectExtras(): void {
    const { nx, nz } = this.cols;
    const list: number[] = [];
    for (const [c, ids] of this.extras) {
      const i = c % nx;
      const k = (c - i) / nx;
      for (const e of ids) {
        for (let kk = Math.max(0, k - 1); kk <= Math.min(nz - 1, k + 1); kk++) {
          for (let ii = Math.max(0, i - 1); ii <= Math.min(nx - 1, i + 1); ii++) {
            for (const n of this.columnNodes(ii + kk * nx, list)) {
              if (n < this.gridCount || n < e) this.walkLink(e, n);
            }
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ packing

  private pack(): GraphData {
    const n = this.x.length;
    const { from, to, cost, act, ref, aux, n: m } = this.edges;
    const eStart = new Int32Array(n + 1);
    for (let i = 0; i < m; i++) eStart[from[i]! + 1]!++;
    for (let v = 0; v < n; v++) eStart[v + 1]! += eStart[v]!;
    const fill = Int32Array.from(eStart);
    const eTo = new Int32Array(m);
    const eCost = new Float32Array(m);
    const eAct = new Uint8Array(m);
    const eRef = new Int32Array(m);
    const eAux = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      const at = fill[from[i]!]!++;
      const dest = to[i]!;
      const kind = act[i]!;
      let c = cost[i]!;
      // Stay off walls and ledges when walking.
      if (kind === ACT.walk || kind === ACT.slide || kind === ACT.door) {
        c *= this.flags[dest]! & NODE.tight ? 1.3 : 1;
      }
      eTo[at] = dest;
      eCost[at] = c;
      eAct[at] = kind;
      eRef[at] = ref[i]!;
      eAux[at] = aux[i]!;
    }
    return {
      ...this.cols, count: n, px: Float64Array.from(this.x), py: Float64Array.from(this.y), pz: Float64Array.from(this.z),
      flags: Uint8Array.from(this.flags), colStart: this.colStart, extras: this.extras, eStart, eTo, eCost, eAct, eRef, eAux,
    };
  }
}

export function bake(map: MapDef): NavMesh {
  return new Builder(map).build();
}

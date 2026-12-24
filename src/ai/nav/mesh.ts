/**
 * The baked navigation graph and its queries: point snapping, A* (with an optional danger
 * cost and, on big maps, a coarse corridor), reachability and straight-line smoothing.
 */
import { MOVE } from '../../config/tuning';
import type { Vec3 } from '../../core/math';
import { vec } from '../../core/math';
import type { Sim } from '../../sim/sim';
import { Flag } from '../../world/brush';
import type { Brush } from '../../world/brush';
import type { CollisionWorld } from '../../world/collision';
import type { MapDef } from '../../world/map';
import { REST, restOn } from './geom';
import type { NavAction, NavGraph, PathOptions, Waypoint } from './types';

export const ACT = { walk: 0, slide: 1, drop: 2, jump: 3, mantle: 4, cable: 5, door: 6 } as const;
export const ACTION_NAMES: readonly NavAction[] = ['walk', 'slide', 'drop', 'jump', 'mantle', 'cable', 'door'];

/** Node flags. */
export const NODE = { crouch: 1, near: 2, tight: 4, ledge: 8 } as const;

export const RADIUS = MOVE.radius;
export const STEP = MOVE.stepHeight;
/** Footprint radius used to decide whether a point is supported by ground. */
const SUPPORT_RADIUS = 0.3;
const MAX_PLANS_PER_TICK = 3;
/** No further plan starts in a tick once searches have expanded this many nodes. */
const MAX_NODES_PER_TICK = 6000;
/** Above this node count, long queries first plan a coarse corridor. */
const COARSE_FROM = 120_000;
const COARSE_CHUNK = 16;
const MAX_EXPANSIONS = 250_000;

export type Avoid = (p: Vec3) => number;

/** Grid columns and the brushes near each one. */
export interface ColumnIndex {
  cell: number;
  originX: number;
  originZ: number;
  nx: number;
  nz: number;
  /** Brushes near column c: list[listStart[c] .. listStart[c + 1] - 1]. */
  listStart: Int32Array;
  list: Int32Array;
}

export interface GraphData extends ColumnIndex {
  count: number;
  px: Float64Array;
  py: Float64Array;
  pz: Float64Array;
  flags: Uint8Array;
  /** Grid nodes of column c are colStart[c] .. colStart[c + 1] - 1. */
  colStart: Int32Array;
  /** Off-grid nodes (ledge tops, link ends), by column. */
  extras: Map<number, number[]>;
  eStart: Int32Array;
  eTo: Int32Array;
  eCost: Float32Array;
  eAct: Uint8Array;
  eRef: Int32Array;
  eAux: Float32Array;
}

export class NavMesh implements NavGraph {
  readonly map: MapDef;
  /** Static geometry with doors open. */
  readonly world: CollisionWorld;
  readonly d: GraphData;
  /** Strongly connected component of each node. */
  readonly comp: Int32Array;
  private readonly mainComp: number;
  private readonly reach: Uint32Array | null;
  private readonly reachWords: number;
  private coarse: Coarse | null = null;

  private readonly g: Float64Array;
  private readonly seen: Int32Array;
  private readonly done: Int32Array;
  private readonly parent: Int32Array;
  private readonly parentEdge: Int32Array;
  private readonly danger: Float32Array;
  private readonly dangerSeen: Int32Array;
  private stamp = 0;
  private heapId = new Int32Array(1024);
  private heapKey = new Float64Array(1024);
  private heapSize = 0;
  private readonly probe = vec();

  private budgetSim: Sim | null = null;
  private budgetTick = -1;
  private budgetUsed = 0;
  private budgetNodes = 0;
  /** Nodes expanded by the last search (profiling). */
  lastExpanded = 0;

  constructor(map: MapDef, world: CollisionWorld, d: GraphData) {
    this.map = map;
    this.world = world;
    this.d = d;
    const n = d.count;
    this.g = new Float64Array(n);
    this.seen = new Int32Array(n);
    this.done = new Int32Array(n);
    this.parent = new Int32Array(n);
    this.parentEdge = new Int32Array(n);
    this.danger = new Float32Array(n);
    this.dangerSeen = new Int32Array(n);
    const { comp, count } = components(d);
    this.comp = comp;
    const size = new Int32Array(count);
    for (let i = 0; i < n; i++) size[comp[i] as number]!++;
    let main = 0;
    for (let c = 1; c < count; c++) if ((size[c] as number) > (size[main] as number)) main = c;
    this.mainComp = main;
    this.reachWords = Math.ceil(count / 32);
    this.reach = count <= 8192 ? reachability(d, comp, count) : null;
    if (n >= COARSE_FROM) this.coarse = buildCoarse(d);
  }

  get nodeCount(): number {
    return this.d.count;
  }

  get edgeCount(): number {
    return this.d.eTo.length;
  }

  // ------------------------------------------------------------ geometry queries

  /** Highest walkable height in [lo, hi] that would support a body at (x, z), or NaN. */
  support(x: number, z: number, lo: number, hi: number, radius = SUPPORT_RADIUS): number {
    return supportAt(this.map.brushes, this.d, x, z, lo, hi, radius);
  }

  /** Is there room for a body of this height with its feet at (x, y, z)? */
  clear(x: number, y: number, z: number, height: number): boolean {
    return bodyClear(this.world, x, y, z, height);
  }

  sweep(ax: number, ay: number, az: number, bx: number, by: number, bz: number, height: number, radius?: number): boolean {
    return bodySweep(this.world, ax, ay, az, bx, by, bz, height, radius);
  }

  /**
   * Can a body go straight from a to b: ground under it all the way (with a margin from
   * ledges) and nothing in the way, keeping a little distance from walls?
   */
  lineOpen(a: Vec3, b: Vec3, crouch = false, avoid?: Avoid, avoidLimit = 0): boolean {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) return Math.abs(b.y - a.y) <= STEP;
    if (len > 60) return false;
    const n = Math.ceil(len / 0.25);
    const sx = (-dz / len) * 0.3;
    const sz = (dx / len) * 0.3;
    let prev = a.y;
    for (let s = 1; s <= n; s++) {
      const x = a.x + (dx * s) / n;
      const z = a.z + (dz * s) / n;
      const y = this.support(x, z, prev - 0.45, prev + STEP + 0.01);
      // The ground must rise or fall evenly: a shortcut may not cut across the foot of stairs.
      if (Number.isNaN(y) || Math.abs(y - a.y - ((b.y - a.y) * s) / n) > 0.36) return false;
      if (s % 2 === 0 && s < n) {
        if (Number.isNaN(this.support(x + sx, z + sz, y - 0.45, y + STEP))) return false;
        if (Number.isNaN(this.support(x - sx, z - sz, y - 0.45, y + STEP))) return false;
      }
      if (avoid && s % 4 === 0) {
        this.probe.x = x;
        this.probe.y = y;
        this.probe.z = z;
        if (avoid(this.probe) > avoidLimit + 0.05) return false;
      }
      prev = y;
    }
    if (Math.abs(prev - b.y) > 0.25) return false;
    // Sweep the body above step height so stairs and curbs do not count as walls.
    const lift = 0.45;
    const height = (crouch ? MOVE.crouchHeight : MOVE.standHeight) - lift;
    return this.sweep(a.x, a.y + lift, a.z, b.x, b.y + lift, b.z, height, crouch ? RADIUS : RADIUS + 0.12);
  }

  // ------------------------------------------------------------ snapping

  private nodeScore(n: number, p: Vec3, hd: number): number {
    const d = this.d;
    const dy = (d.py[n] as number) - p.y;
    return hd + 1.2 * Math.abs(dy) + (dy > 0.7 ? 2 : 0) + (this.comp[n] !== this.mainComp ? 0.8 : 0);
  }

  /** Closest node index to p (-1 if none within ~8 m). `start` prefers a straight line to it. */
  snap(p: Vec3, start = false): number {
    const d = this.d;
    const ci = Math.floor((p.x - d.originX) / d.cell);
    const ck = Math.floor((p.z - d.originZ) / d.cell);
    const maxRing = Math.ceil(8 / d.cell);
    const found: { n: number; s: number }[] = [];
    let best = Infinity;
    const visit = (i: number, k: number) => {
      if (i < 0 || k < 0 || i >= d.nx || k >= d.nz) return;
      const c = i + k * d.nx;
      const consider = (n: number) => {
        const hd = Math.hypot((d.px[n] as number) - p.x, (d.pz[n] as number) - p.z);
        const s = this.nodeScore(n, p, hd);
        if (s < best + 1.5) {
          found.push({ n, s });
          if (s < best) best = s;
        }
      };
      for (let n = d.colStart[c] as number; n < (d.colStart[c + 1] as number); n++) consider(n);
      const ex = d.extras.get(c);
      if (ex) for (const n of ex) consider(n);
    };
    for (let r = 0; r <= maxRing; r++) {
      if ((r - 1) * d.cell > best + (start ? 0.6 : 0)) break;
      if (r === 0) visit(ci, ck);
      else {
        for (let i = -r; i <= r; i++) {
          visit(ci + i, ck - r);
          visit(ci + i, ck + r);
        }
        for (let k = -r + 1; k < r; k++) {
          visit(ci - r, ck + k);
          visit(ci + r, ck + k);
        }
      }
    }
    if (!found.length) return -1;
    found.sort((a, b) => a.s - b.s || a.n - b.n);
    if (!start) return found[0]!.n;
    for (let i = 0; i < Math.min(found.length, 10); i++) {
      const n = found[i]!.n;
      const y = Math.max(p.y, d.py[n] as number) + 0.45;
      if (this.sweep(p.x, y, p.z, d.px[n] as number, y, d.pz[n] as number, 1.0, 0.25)) return n;
    }
    return found[0]!.n;
  }

  nodePos(n: number): Vec3 {
    return vec(this.d.px[n] as number, this.d.py[n] as number, this.d.pz[n] as number);
  }

  nearest(p: Vec3): Vec3 | null {
    const n = this.snap(p);
    return n < 0 ? null : this.nodePos(n);
  }

  private canReach(a: number, b: number): boolean {
    const ca = this.comp[a] as number;
    const cb = this.comp[b] as number;
    if (ca === cb || !this.reach) return true;
    return (((this.reach[ca * this.reachWords + (cb >>> 5)] as number) >>> (cb & 31)) & 1) === 1;
  }

  reachable(from: Vec3, to: Vec3): boolean {
    const s = this.snap(from, true);
    const g = this.snap(to);
    return s >= 0 && g >= 0 && this.canReach(s, g);
  }

  /** Spread planning over ticks: false when this tick's budget is spent. */
  allowPlan(sim: Sim): boolean {
    if (this.budgetSim !== sim || this.budgetTick !== sim.tick) {
      this.budgetSim = sim;
      this.budgetTick = sim.tick;
      this.budgetUsed = 0;
      this.budgetNodes = 0;
    }
    if (this.budgetUsed >= MAX_PLANS_PER_TICK || this.budgetNodes >= MAX_NODES_PER_TICK) return false;
    this.budgetUsed++;
    return true;
  }

  // ------------------------------------------------------------ search

  findPath(from: Vec3, to: Vec3, avoid?: Avoid, opts?: PathOptions): Waypoint[] | null {
    const s = this.snap(from, true);
    const g = this.snap(to);
    if (s < 0 || g < 0 || !this.canReach(s, g)) return null;
    const walkOnly = opts?.walkOnly === true;
    let edges: number[] | null = null;
    const d = this.d;
    if (this.coarse && Math.hypot((d.px[g] as number) - (d.px[s] as number), (d.pz[g] as number) - (d.pz[s] as number)) > 48) {
      const allowed = coarseCorridor(this.coarse, s, g);
      if (allowed) edges = this.search(s, g, avoid, walkOnly, allowed, opts?.maxNodes);
    }
    edges ??= this.search(s, g, avoid, walkOnly, null, opts?.maxNodes);
    if (!edges) return null;
    return this.waypoints(from, to, s, g, edges, avoid);
  }

  private push(n: number, key: number): void {
    if (this.heapSize === this.heapId.length) {
      const id = new Int32Array(this.heapSize * 2);
      const k = new Float64Array(this.heapSize * 2);
      id.set(this.heapId);
      k.set(this.heapKey);
      this.heapId = id;
      this.heapKey = k;
    }
    const ids = this.heapId;
    const keys = this.heapKey;
    let i = this.heapSize++;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if ((keys[up] as number) <= key) break;
      ids[i] = ids[up] as number;
      keys[i] = keys[up] as number;
      i = up;
    }
    ids[i] = n;
    keys[i] = key;
  }

  private pop(): number {
    const ids = this.heapId;
    const keys = this.heapKey;
    const top = ids[0] as number;
    const last = --this.heapSize;
    const id = ids[last] as number;
    const key = keys[last] as number;
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      if (child >= last) break;
      if (child + 1 < last && (keys[child + 1] as number) < (keys[child] as number)) child++;
      if ((keys[child] as number) >= key) break;
      ids[i] = ids[child] as number;
      keys[i] = keys[child] as number;
      i = child;
    }
    ids[i] = id;
    keys[i] = key;
    return top;
  }

  private dangerAt(n: number, avoid: Avoid): number {
    if (this.dangerSeen[n] !== this.stamp) {
      this.dangerSeen[n] = this.stamp;
      const d = this.d;
      this.probe.x = d.px[n] as number;
      this.probe.y = d.py[n] as number;
      this.probe.z = d.pz[n] as number;
      const v = avoid(this.probe);
      this.danger[n] = v > 0 ? v : 0;
    }
    return this.danger[n] as number;
  }

  /** Edge indices from s to g, or null. */
  private search(
    s: number, g: number, avoid: Avoid | undefined, walkOnly: boolean, allowed: Uint8Array | null, limit = MAX_EXPANSIONS,
  ): number[] | null {
    const d = this.d;
    const stamp = ++this.stamp;
    const weight = d.cell >= 0.9 ? 1.2 : 1.05;
    const gx = d.px[g] as number;
    const gy = d.py[g] as number;
    const gz = d.pz[g] as number;
    this.heapSize = 0;
    this.g[s] = 0;
    this.seen[s] = stamp;
    this.parent[s] = -1;
    this.push(s, 0);
    let expanded = 0;
    const coarseOf = this.coarse?.nodeChunk;
    while (this.heapSize > 0) {
      const u = this.pop();
      if (this.done[u] === stamp) continue;
      this.done[u] = stamp;
      if (u === g) {
        this.lastExpanded = expanded;
        this.budgetNodes += expanded;
        const path: number[] = [];
        for (let v = g; v !== s; v = this.parent[v] as number) path.push(this.parentEdge[v] as number);
        return path.reverse();
      }
      if (++expanded > limit) break;
      const gu = this.g[u] as number;
      for (let e = d.eStart[u] as number; e < (d.eStart[u + 1] as number); e++) {
        const v = d.eTo[e] as number;
        if (this.done[v] === stamp) continue;
        if (walkOnly) {
          const a = d.eAct[e] as number;
          if (a !== ACT.walk && a !== ACT.slide && a !== ACT.door) continue;
        }
        if (allowed && !allowed[coarseOf![v] as number]) continue;
        let cost = d.eCost[e] as number;
        if (avoid) {
          const danger = this.dangerAt(v, avoid);
          if (danger === Infinity) continue;
          cost *= 1 + danger;
        }
        const nd = gu + cost;
        if (this.seen[v] !== stamp || nd < (this.g[v] as number)) {
          this.seen[v] = stamp;
          this.g[v] = nd;
          this.parent[v] = u;
          this.parentEdge[v] = e;
          const hx = (d.px[v] as number) - gx;
          const hy = (d.py[v] as number) - gy;
          const hz = (d.pz[v] as number) - gz;
          this.push(v, nd + Math.sqrt(hx * hx + hy * hy + hz * hz) * weight);
        }
      }
    }
    this.lastExpanded = expanded;
    this.budgetNodes += expanded;
    return null;
  }

  // ------------------------------------------------------------ path output

  private waypoints(from: Vec3, to: Vec3, s: number, g: number, edges: number[], avoid?: Avoid): Waypoint[] {
    const d = this.d;
    const raw: Waypoint[] = [];
    const startPos = this.nodePos(s);
    const firstSpecial = edges.length > 0 && (d.eAct[edges[0] as number] as number) !== ACT.walk;
    if (!edges.length || firstSpecial || Math.hypot(startPos.x - from.x, startPos.z - from.z) > 0.2) {
      raw.push({ pos: startPos, action: 'walk' });
    }
    for (const e of edges) {
      const act = d.eAct[e] as number;
      const wp: Waypoint = { pos: this.nodePos(d.eTo[e] as number), action: ACTION_NAMES[act]! };
      if (act === ACT.door) wp.ref = d.eRef[e] as number;
      else if (act === ACT.cable) {
        wp.ref = d.eRef[e] as number;
        wp.exit = d.eAux[e] as number;
      } else if (act === ACT.jump) wp.takeoff = d.eAux[e] as number;
      else if (act === ACT.mantle) wp.yaw = d.eAux[e] as number;
      else if (act === ACT.drop && d.eAux[e]) wp.crouch = true;
      raw.push(wp);
    }
    // Finish exactly at the destination when it is a short straight walk away.
    const end = this.nodePos(g);
    const near = Math.hypot(to.x - end.x, to.z - end.z);
    if (near > 0.05 && near < 1.5 && Math.abs(to.y - end.y) < 0.6) {
      const y = this.support(to.x, to.z, end.y - 0.45, end.y + STEP);
      if (!Number.isNaN(y) && this.clear(to.x, y, to.z, MOVE.standHeight) && this.sweep(end.x, end.y + 0.45, end.z, to.x, y + 0.45, to.z, 1.3)) {
        raw.push({ pos: vec(to.x, y, to.z), action: 'walk' });
      }
    }
    return this.smooth(from, raw, avoid);
  }

  /** Drop intermediate walk (or crouch) waypoints that a straight line covers. */
  private smooth(from: Vec3, raw: Waypoint[], avoid?: Avoid): Waypoint[] {
    const out: Waypoint[] = [];
    let anchor = from;
    let i = 0;
    // A shortcut may not pass through more danger than the waypoints it replaces.
    const danger = avoid ? raw.map((w) => avoid(w.pos)) : null;
    while (i < raw.length) {
      const act = raw[i]!.action;
      if (act !== 'walk' && act !== 'slide') {
        out.push(raw[i]!);
        anchor = raw[i]!.pos;
        i++;
        continue;
      }
      let end = i;
      while (end + 1 < raw.length && raw[end + 1]!.action === act) end++;
      const crouch = act === 'slide';
      let k = i;
      while (k <= end) {
        const open = (m: number) => {
          let limit = 0;
          if (danger) for (let j = k; j <= m; j++) limit = Math.max(limit, danger[j] as number);
          return this.lineOpen(anchor, raw[m]!.pos, crouch, avoid, limit);
        };
        let best = k;
        let step = 1;
        let fail = end + 1;
        while (best + step <= end) {
          if (!open(best + step)) {
            fail = best + step;
            break;
          }
          best += step;
          step *= 2;
        }
        while (fail - best > 1) {
          const mid = (best + fail) >> 1;
          if (mid <= end && open(mid)) best = mid;
          else fail = mid;
        }
        out.push(raw[best]!);
        anchor = raw[best]!.pos;
        k = best + 1;
      }
      i = end + 1;
    }
    return out;
  }
}

// -------------------------------------------------------------- shared geometry

/** Brushes whose tops may be walked on (railings are too thin; doors are handled apart). */
export function walkableBrush(b: Brush): boolean {
  return (b.flags & Flag.Solid) !== 0 && (b.flags & Flag.Door) === 0 && b.tag !== 'rail';
}

export function columnAt(d: ColumnIndex, x: number, z: number): number {
  const i = Math.floor((x - d.originX) / d.cell);
  const k = Math.floor((z - d.originZ) / d.cell);
  return i < 0 || k < 0 || i >= d.nx || k >= d.nz ? -1 : i + k * d.nx;
}

/**
 * Highest walkable rest height in [lo, hi] for a footprint of `radius` at (x, z), or NaN when
 * there is none, or when something there rises past `hi` (a wall, or the side of a staircase).
 */
export function supportAt(brushes: readonly Brush[], d: ColumnIndex, x: number, z: number, lo: number, hi: number, radius: number): number {
  const c = columnAt(d, x, z);
  if (c < 0) return NaN;
  let best = NaN;
  /** Underside of the lowest thing standing higher than `hi` here. */
  let blocked = Infinity;
  for (let i = d.listStart[c] as number; i < (d.listStart[c + 1] as number); i++) {
    const b = brushes[d.list[i] as number] as Brush;
    if (b.max.y < lo - 0.05 || !walkableBrush(b) || b.min.y > hi + 0.3) continue;
    const y = restOn(b, x, z, radius);
    if (Number.isNaN(y)) continue;
    if (y > hi) {
      if (b.min.y < blocked) blocked = b.min.y;
    } else if (y >= lo && REST.ny >= MOVE.walkableNormalY && !(best >= y)) best = y;
  }
  return blocked < best + 0.3 ? NaN : best;
}

const probe = vec();

export function bodyClear(world: CollisionWorld, x: number, y: number, z: number, height: number): boolean {
  probe.x = x;
  probe.y = y + height / 2 + 0.02;
  probe.z = z;
  return !world.overlaps(probe, RADIUS + 0.005, height / 2, Flag.Solid);
}

/** Capsule sweep between two feet positions (same convention as movement). */
export function bodySweep(
  world: CollisionWorld, ax: number, ay: number, az: number, bx: number, by: number, bz: number, height: number,
  radius = RADIUS,
): boolean {
  const half = height / 2;
  const h = world.trace(vec(ax, ay + half, az), vec(bx, by + half, bz), radius, half - 0.01, Flag.Solid);
  return h.fraction >= 1 && !h.startSolid;
}

// -------------------------------------------------------------- connectivity

/** Strongly connected components (iterative Tarjan). Sinks get the lowest ids. */
function components(d: GraphData): { comp: Int32Array; count: number } {
  const n = d.count;
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const comp = new Int32Array(n).fill(-1);
  const onStack = new Uint8Array(n);
  const stack = new Int32Array(n);
  const work = new Int32Array(n);
  const iter = new Int32Array(n);
  let sp = 0;
  let wp = 0;
  let next = 0;
  let count = 0;
  for (let root = 0; root < n; root++) {
    if (index[root] !== -1) continue;
    work[wp++] = root;
    index[root] = low[root] = next++;
    stack[sp++] = root;
    onStack[root] = 1;
    iter[root] = d.eStart[root] as number;
    while (wp > 0) {
      const v = work[wp - 1] as number;
      const e = iter[v] as number;
      if (e < (d.eStart[v + 1] as number)) {
        iter[v] = e + 1;
        const w = d.eTo[e] as number;
        if (index[w] === -1) {
          index[w] = low[w] = next++;
          stack[sp++] = w;
          onStack[w] = 1;
          iter[w] = d.eStart[w] as number;
          work[wp++] = w;
        } else if (onStack[w]) low[v] = Math.min(low[v] as number, index[w] as number);
      } else {
        wp--;
        if (wp > 0) {
          const u = work[wp - 1] as number;
          low[u] = Math.min(low[u] as number, low[v] as number);
        }
        if (low[v] === index[v]) {
          let w: number;
          do {
            w = stack[--sp] as number;
            onStack[w] = 0;
            comp[w] = count;
          } while (w !== v);
          count++;
        }
      }
    }
  }
  return { comp, count };
}

/** Bitset per component of the components reachable from it. */
function reachability(d: GraphData, comp: Int32Array, count: number): Uint32Array {
  const words = Math.ceil(count / 32);
  const bits = new Uint32Array(count * words);
  const out: number[][] = Array.from({ length: count }, () => []);
  const marked = new Int32Array(count).fill(-1);
  const byComp: number[][] = Array.from({ length: count }, () => []);
  for (let v = 0; v < d.count; v++) byComp[comp[v] as number]!.push(v);
  for (let c = 0; c < count; c++) {
    for (const v of byComp[c]!) {
      for (let e = d.eStart[v] as number; e < (d.eStart[v + 1] as number); e++) {
        const t = comp[d.eTo[e] as number] as number;
        if (t !== c && marked[t] !== c) {
          marked[t] = c;
          out[c]!.push(t);
        }
      }
    }
  }
  // Successors have lower ids, so one pass in id order is enough.
  for (let c = 0; c < count; c++) {
    const at = c * words;
    bits[at + (c >>> 5)]! |= 1 << (c & 31);
    for (const t of out[c]!) for (let w = 0; w < words; w++) bits[at + w]! |= bits[t * words + w] as number;
  }
  return bits;
}

// -------------------------------------------------------------- coarse corridor

interface Coarse {
  /** Coarse node of each fine node (connected walkable piece of one chunk). */
  nodeChunk: Int32Array;
  count: number;
  x: Float64Array;
  z: Float64Array;
  next: number[][];
}

function buildCoarse(d: GraphData): Coarse {
  const n = d.count;
  const chunkOf = new Int32Array(n);
  const size = d.cell * COARSE_CHUNK;
  for (let v = 0; v < n; v++) {
    const i = Math.floor(((d.px[v] as number) - d.originX) / size);
    const k = Math.floor(((d.pz[v] as number) - d.originZ) / size);
    chunkOf[v] = i + k * 65536;
  }
  const root = new Int32Array(n);
  for (let v = 0; v < n; v++) root[v] = v;
  const find = (v: number) => {
    while (root[v] !== v) {
      root[v] = root[root[v] as number] as number;
      v = root[v] as number;
    }
    return v;
  };
  for (let v = 0; v < n; v++) {
    for (let e = d.eStart[v] as number; e < (d.eStart[v + 1] as number); e++) {
      const w = d.eTo[e] as number;
      const a = d.eAct[e] as number;
      if ((a !== ACT.walk && a !== ACT.slide) || chunkOf[v] !== chunkOf[w]) continue;
      const rv = find(v);
      const rw = find(w);
      if (rv !== rw) root[rv] = rw;
    }
  }
  const id = new Int32Array(n).fill(-1);
  const nodeChunk = new Int32Array(n);
  let count = 0;
  for (let v = 0; v < n; v++) {
    const r = find(v);
    if (id[r] === -1) id[r] = count++;
    nodeChunk[v] = id[r] as number;
  }
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  const num = new Int32Array(count);
  for (let v = 0; v < n; v++) {
    const c = nodeChunk[v] as number;
    x[c]! += d.px[v] as number;
    z[c]! += d.pz[v] as number;
    num[c]!++;
  }
  for (let c = 0; c < count; c++) {
    x[c]! /= num[c] as number;
    z[c]! /= num[c] as number;
  }
  const next: number[][] = Array.from({ length: count }, () => []);
  for (let v = 0; v < n; v++) {
    const c = nodeChunk[v] as number;
    for (let e = d.eStart[v] as number; e < (d.eStart[v + 1] as number); e++) {
      const t = nodeChunk[d.eTo[e] as number] as number;
      if (t !== c && !next[c]!.includes(t)) next[c]!.push(t);
    }
  }
  return { nodeChunk, count, x, z, next };
}

/** Coarse nodes along the best coarse route (plus neighbours), or null. */
function coarseCorridor(c: Coarse, s: number, g: number): Uint8Array | null {
  const start = c.nodeChunk[s] as number;
  const goal = c.nodeChunk[g] as number;
  const best = new Float64Array(c.count).fill(Infinity);
  const from = new Int32Array(c.count).fill(-1);
  const open: number[] = [start];
  const closed = new Uint8Array(c.count);
  best[start] = 0;
  const h = (v: number) => Math.hypot((c.x[v] as number) - (c.x[goal] as number), (c.z[v] as number) - (c.z[goal] as number));
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (best[open[i]!]! + h(open[i]!) < best[open[bi]!]! + h(open[bi]!)) bi = i;
    const u = open[bi]!;
    open[bi] = open[open.length - 1]!;
    open.pop();
    if (closed[u]) continue;
    closed[u] = 1;
    if (u === goal) break;
    for (const v of c.next[u]!) {
      const nd = best[u]! + Math.hypot((c.x[v] as number) - (c.x[u] as number), (c.z[v] as number) - (c.z[u] as number));
      if (nd < best[v]!) {
        best[v] = nd;
        from[v] = u;
        open.push(v);
      }
    }
  }
  if (goal !== start && from[goal] === -1) return null;
  const allowed = new Uint8Array(c.count);
  for (let v = goal; v !== -1; v = from[v] as number) {
    allowed[v] = 1;
    for (const w of c.next[v]!) {
      allowed[w] = 1;
      for (const u of c.next[w]!) allowed[u] = 1;
    }
    if (v === start) break;
  }
  return allowed;
}

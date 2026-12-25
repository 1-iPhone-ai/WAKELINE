import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNav } from '../src/ai/nav';
import type { Waypoint } from '../src/ai/nav';
import { ACT, bodyClear } from '../src/ai/nav/mesh';
import { MOVE } from '../src/config/tuning';
import { vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { DISTRICTS, LANES, STATIONS, buildBasinMap } from '../src/maps/basin';
import { RIM } from '../src/maps/basin/ground';
import { Btn, emptyCommand } from '../src/sim/commands';
import { testRules } from '../src/sim/modes/test';
import { Sim } from '../src/sim/sim';
import { Flag } from '../src/world/brush';
import { CollisionWorld } from '../src/world/collision';
import { cpuMs } from './helpers';

const map = buildBasinMap();
const world = new CollisionWorld(map.brushes);
const bakeStart = cpuMs();
const nav = buildNav(map);
const bakeMs = cpuMs() - bakeStart;

const at = (p: Vec3) => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})`;
const flat = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
const stations = map.stations.map((s) => s.pos);
const centres = map.areas.map((a) => a.center);
const spots = [...map.lootSpots, ...map.crateSpots].map((s) => s.pos);

/** Solid floor under `p` at its own height. */
function grounded(p: Vec3): boolean {
  const g = world.groundAt(p.x, p.y + 0.4, p.z, 0.8);
  return !!g && Math.abs(g.y - p.y) < 0.06;
}

/** Floor at the same height and nothing in the way, `r` metres to every side. */
function roomAround(p: Vec3, r: number): boolean {
  for (let i = 0; i < 8; i++) {
    const q = vec(p.x + Math.cos((i * Math.PI) / 4) * r, p.y, p.z + Math.sin((i * Math.PI) / 4) * r);
    if (!grounded(q) || !world.lineClear(vec(p.x, p.y + 0.5, p.z), vec(q.x, q.y + 0.5, q.z), Flag.Solid)) return false;
  }
  return true;
}

test('the basin is 550 m across, deterministic and within its brush budget', () => {
  assert.equal(map.bounds.max.x - map.bounds.min.x, 550);
  assert.equal(map.bounds.max.z - map.bounds.min.z, 550);
  assert.equal(map.killY, -12);
  assert.deepEqual(map.areas.map((a) => a.name), ['Breakwater Yard', 'Kiln Row', 'Sluice Nine', 'Dry Market', 'Salt Fans', 'Cradle']);
  assert.ok(map.brushes.length < 4000, `${map.brushes.length} brushes`);
  assert.ok(map.doors.length >= 30, `${map.doors.length} doors`);
  const shape = (m: typeof map) => m.brushes.map((b) => `${b.min.x},${b.min.y},${b.min.z},${b.max.x},${b.max.y},${b.max.z}`).join(';');
  assert.equal(shape(buildBasinMap()), shape(map));
});

test('every district has loot and crates of its own, and the salt has launch stations', () => {
  for (const d of DISTRICTS) {
    const own = (list: typeof map.lootSpots) => list.filter((s) => s.district === d.name);
    assert.ok(own(map.lootSpots).length >= 8, `${d.name}: ${own(map.lootSpots).length} loot spots`);
    assert.ok(own(map.crateSpots).length >= 3, `${d.name}: ${own(map.crateSpots).length} crates`);
    const f = d.footprint;
    for (const s of [...own(map.lootSpots), ...own(map.crateSpots)]) {
      assert.ok(s.pos.x > f.x0 && s.pos.x < f.x1 && s.pos.z > f.z0 && s.pos.z < f.z1, `${d.name}: ${at(s.pos)} lies outside it`);
    }
  }
  const named = new Set(DISTRICTS.map((d) => d.name));
  assert.ok([...map.lootSpots, ...map.crateSpots].every((s) => named.has(s.district)));
  assert.ok(map.stations.length >= 5 && map.stations.length === STATIONS.length);
});

test('loot, crates and stations stand on solid ground with room around them', () => {
  for (const s of map.lootSpots) {
    assert.ok(grounded(s.pos), `loot ${at(s.pos)} has no floor`);
    assert.ok(bodyClear(world, s.pos.x, s.pos.y, s.pos.z, MOVE.crouchHeight), `loot ${at(s.pos)} is buried`);
    assert.ok(roomAround(s.pos, 0.5), `loot ${at(s.pos)} is against a wall or a drop`);
  }
  for (const s of map.crateSpots) {
    assert.ok(grounded(s.pos), `crate ${at(s.pos)} has no floor`);
    assert.ok(bodyClear(world, s.pos.x, s.pos.y, s.pos.z, MOVE.standHeight), `crate ${at(s.pos)} is buried`);
    assert.ok(roomAround(s.pos, 1.1), `crate ${at(s.pos)} has no room to scatter into`);
  }
  for (const p of stations) {
    assert.ok(grounded(p) && p.y === 0, `station ${at(p)} has no floor`);
    assert.ok(roomAround(p, 2.5), `station ${at(p)} is crowded`);
    // Open sky: a returned player drops in from above, and the beam has to show.
    assert.ok(world.lineClear(vec(p.x, 2, p.z), vec(p.x, 60, p.z), Flag.Solid), `station ${at(p)} is roofed`);
  }
});

test('bots can get from every district to every pickup and station, and back', () => {
  const home = nav.comp[nav.snap(centres[0]!)];
  for (const c of centres) assert.equal(nav.comp[nav.snap(c)], home, `area centre ${at(c)} is cut off`);
  for (const p of [...spots, ...stations]) {
    const n = nav.snap(p);
    const node = nav.nodePos(n);
    assert.ok(flat(node, p) < 1.2 && Math.abs(node.y - p.y) < 0.5, `${at(p)} has no node: nearest is ${at(node)}`);
    assert.equal(nav.comp[n], home, `${at(p)} is not connected both ways`);
  }
  for (const s of map.lootSpots) {
    const node = nav.nodePos(nav.snap(s.pos));
    assert.ok(world.lineClear(vec(node.x, node.y + MOVE.eyeStand, node.z), vec(s.pos.x, s.pos.y + 0.25, s.pos.z), Flag.Solid), `loot ${at(s.pos)} cannot be seen from where a bot stands`);
  }
});

test('every pickup and station can be walked to, without a climb or a jump', () => {
  const d = nav.d;
  const seen = new Uint8Array(d.count);
  const queue = [nav.snap(centres[0]!)];
  seen[queue[0]!] = 1;
  for (let h = 0; h < queue.length; h++) {
    const u = queue[h]!;
    for (let e = d.eStart[u]!; e < d.eStart[u + 1]!; e++) {
      const act = d.eAct[e]!;
      const v = d.eTo[e]!;
      if (seen[v] || (act !== ACT.walk && act !== ACT.slide && act !== ACT.door)) continue;
      seen[v] = 1;
      queue.push(v);
    }
  }
  for (const p of [...centres, ...stations, ...spots]) {
    assert.ok(seen[nav.snap(p)], `${at(p)} cannot be walked to`);
  }
});

test('long crossings find a sensible path', () => {
  const trips: [Vec3, Vec3][] = [];
  for (let i = 0; i < 3; i++) trips.push([centres[i]!, centres[i + 3]!], [centres[i + 3]!, stations[i]!]);
  trips.push([vec(-250, 0, -250), vec(250, 0, 250)], [vec(250, 0, -250), vec(-250, 0, 250)]);
  for (const [from, to] of trips) {
    const path = nav.findPath(from, to);
    assert.ok(path, `no path ${at(from)} to ${at(to)}`);
    assert.ok(flat(path[path.length - 1]!.pos, to) < 2, `path stops short of ${at(to)}`);
    const straight = flat(from, to);
    assert.ok(length(from, path) < straight * 1.5 + 20, `${at(from)} to ${at(to)} winds: ${length(from, path).toFixed(0)} m for ${straight.toFixed(0)} m`);
  }
});

const length = (from: Vec3, path: Waypoint[]) => path.reduce((sum, w, i) => sum + flat(i ? path[i - 1]!.pos : from, w.pos), 0);

/** Points along the part of a path that is off the floor but not yet at `top`. */
function climb(from: Vec3, path: Waypoint[], top: number): Vec3[] {
  const out: Vec3[] = [];
  let prev = from;
  for (const w of path) {
    const steps = Math.max(1, Math.ceil(flat(prev, w.pos) / 0.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = vec(prev.x + (w.pos.x - prev.x) * t, prev.y + (w.pos.y - prev.y) * t, prev.z + (w.pos.z - prev.z) * t);
      if (p.y > 0.4 && p.y < top - 0.4) out.push(p);
    }
    prev = w.pos;
  }
  return out;
}

test('high ground in every district has at least two ways up', () => {
  const perches: [string, Vec3][] = [
    ['yard control room', vec(60, 4, -135)],
    ['yard walkway', vec(56, 3.2, -192.5)],
    ['kiln middle roof', vec(170, 5.5, -30)],
    ['sluice control roof', vec(115, 4, 124)],
    ['market hall roof', vec(-70, 4.3, 172.5)],
    ['salt ridge', vec(-170, 6, 2)],
    ['salt terrace', vec(-138, 3, 30)],
    ['cradle deck', vec(-110, 3, -135)],
    ['cradle side platform', vec(-134, 5, -134)],
    ['hulk deck', vec(0, 3.2, 0)],
    ['gallery roof', vec(112, 3.35, -190)],
  ];
  for (const [name, high] of perches) {
    const from = vec(high.x * 0.7, 0, high.z * 0.7);
    const first = nav.findPath(from, high);
    assert.ok(first, `no way up to the ${name}`);
    const used = climb(from, first, high.y);
    assert.ok(used.length > 0, `${name} is not high ground`);
    const near = (p: Vec3) => used.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 3 && Math.abs(p.y - q.y) < 2);
    const second = nav.findPath(from, high, (p) => (near(p) ? 200 : 0));
    assert.ok(second, `no second way up to the ${name}`);
    const other = climb(from, second, high.y);
    const shared = other.filter(near).length;
    assert.ok(other.length > 0 && shared < other.length * 0.25, `only one way up to the ${name}`);
  }
});

test('no part of the open salt is far from something to stand behind', () => {
  const cover = map.brushes.filter((b) => b.flags & Flag.Shot && b.max.y >= 1 && b.min.y <= 0.5);
  let worst = 0;
  let where = vec();
  for (let x = -252; x <= 252; x += 6) {
    for (let z = -252; z <= 252; z += 6) {
      const g = world.groundAt(x, 0.4, z, 0.8);
      if (!g || Math.abs(g.y) > 0.05 || !bodyClear(world, x, 0, z, MOVE.standHeight)) continue;
      let best = Infinity;
      for (const b of cover) best = Math.min(best, Math.hypot(Math.max(b.min.x - x, 0, x - b.max.x), Math.max(b.min.z - z, 0, z - b.max.z)));
      if (best > worst) {
        worst = best;
        where = vec(x, 0, z);
      }
    }
  }
  assert.ok(worst <= 18, `${at(where)} is ${worst.toFixed(1)} m from cover`);
});

test('the wake lanes run straight and clear', () => {
  assert.ok(LANES.length >= 4);
  for (const { a, b } of LANES) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    assert.ok(len > 60);
    const nx = -(b[1] - a[1]) / len;
    const nz = (b[0] - a[0]) / len;
    for (const side of [-2, 0, 2]) {
      const from = vec(a[0] + nx * side, 1, a[1] + nz * side);
      const to = vec(b[0] + nx * side, 1, b[1] + nz * side);
      assert.ok(world.lineClear(from, to, Flag.Solid), `lane from ${at(from)} is blocked`);
      for (let t = 0; t <= 1; t += 2 / len) {
        assert.ok(grounded(vec(from.x + (to.x - from.x) * t, 0, from.z + (to.z - from.z) * t)), `lane from ${at(from)} crosses a pit`);
      }
    }
  }
});

test('navigation bakes quickly enough to do at match start', () => {
  // Processor time, so a busy machine does not count: the bound is several times what the bake takes.
  assert.ok(bakeMs < 12_000, `bake took ${bakeMs.toFixed(0)} ms`);
  assert.ok(nav.nodeCount > 200_000);
});

test('the cliffs round the rim cannot be walked or jumped up', () => {
  // Sprint and hop into each side and into two corners, from just inside the rim.
  for (const [x, z, dx, dz] of [[252, 7, 1, 0], [-252, 33, -1, 0], [91, -255, 0, -1], [-91, 252, 0, 1], [256, -256, 1, -1], [-256, 256, -1, 1]] as const) {
    const sim = new Sim(map, testRules([{ pos: vec(x, 0.01, z), yaw: Math.atan2(-dx, -dz), squad: 0 }]), 1);
    const a = sim.actors[0]!;
    let highest = 0;
    let farthest = 0;
    for (let t = 0; t < 600; t++) {
      const c = emptyCommand();
      c.moveY = 1;
      c.held = t % 50 === 0 ? Btn.Sprint | Btn.Jump : Btn.Sprint;
      c.pressed = t % 50 === 0 ? Btn.Jump : 0;
      sim.step(new Map([[0, c]]));
      highest = Math.max(highest, a.pos.y);
      farthest = Math.max(farthest, Math.abs(a.pos.x), Math.abs(a.pos.z));
    }
    assert.ok(highest > 0.5 && highest < 1.2, `at ${at(a.pos)} a jump reached ${highest.toFixed(2)} m`);
    assert.ok(farthest < RIM, `${at(a.pos)}: got ${farthest.toFixed(1)} m out, past the foot of the cliff`);
    for (let t = 0; t < 60; t++) sim.step(new Map());
    assert.ok(a.move.grounded, `left in the air at ${at(a.pos)}`);
  }
  for (let n = 0; n < nav.d.count; n++) {
    const p = nav.nodePos(n);
    assert.ok(Math.max(Math.abs(p.x), Math.abs(p.z)) < RIM || p.y < 0.6, `a bot can stand on the cliff at ${at(p)}`);
  }
});

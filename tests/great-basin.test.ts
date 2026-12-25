import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNav } from '../src/ai/nav';
import type { Waypoint } from '../src/ai/nav';
import { ACT, bodyClear } from '../src/ai/nav/mesh';
import { MOVE } from '../src/config/tuning';
import { WEAPONS } from '../src/config/weapons';
import { vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { DISTRICTS, STATIONS, buildBasinMap } from '../src/maps/basin';
import { HULK } from '../src/maps/basin/layout';
import type { Rect } from '../src/maps/basin/layout';
import { GREAT_DISTRICTS, buildGreatBasinMap } from '../src/maps/great-basin';
import { GREAT_RIM, OUTER_STATIONS } from '../src/maps/great-basin/layout';
import { Btn, emptyCommand } from '../src/sim/commands';
import { testRules } from '../src/sim/modes/test';
import { createTriosRules } from '../src/sim/modes/trios';
import { Sim } from '../src/sim/sim';
import { Flag } from '../src/world/brush';
import { CollisionWorld } from '../src/world/collision';
import type { MapDef } from '../src/world/map';
import { cpuMs } from './helpers';

const basin = buildBasinMap();
const map = buildGreatBasinMap();
const world = new CollisionWorld(map.brushes);
const bakeStart = cpuMs();
const nav = buildNav(map);
const bakeMs = cpuMs() - bakeStart;

const at = (p: Vec3) => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})`;
const flat = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
const stations = map.stations.map((s) => s.pos);
const centres = map.areas.map((a) => a.center);
const spots = [...map.lootSpots, ...map.crateSpots].map((s) => s.pos);
const outer = GREAT_DISTRICTS.slice(DISTRICTS.length);
const inside = (p: Vec3, r: Rect) => p.x > r.x0 && p.x < r.x1 && p.z > r.z0 && p.z < r.z1;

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

// ---------------------------------------------------------------- the 550 m basin

/** A digest of plain data, every number to a micrometre so the last bit of a sine does not matter. */
const digest = (value: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(value, (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)))
    .digest('hex');

test('the 550 m basin builds exactly what is pinned here, apart from the wide map', () => {
  // Pinned again when the basin's rim got the upright foot and sheer cliffs of the wide basin's,
  // and when faces that flickered in one plane were parted (market hall walls, sluice footbridges,
  // two pipe posts, a crane beam). Loot, crates and the rest of the places are as at 0d7043d.
  // Change these only with a deliberate change to that map.
  const brushes = basin.brushes.map((b) => [b.id, b.mat, b.flags, b.tag ?? null, b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, b.planes]);
  assert.equal(basin.brushes.length, 2479);
  assert.equal(digest(brushes), 'ce76d664fa2bf53eefe2435b17f6fb073639244ec9e33909a298763a2c908dfc', 'brush list');
  const places = [basin.lootSpots, basin.crateSpots, basin.stations, basin.doors, basin.cables, basin.areas].map((list: readonly object[]) => list.map((x) => JSON.stringify(x)));
  assert.equal(digest(places), 'baee27d57d0932a9237132db9d8dde5f499d19db660f557ac39ecfea0aa83ced', 'loot, crates, stations, doors, cables and areas');
  assert.equal(digest(basin.decor), '3376fe1e0fa31ef713086e59944b6bed09114e55c17b497e9814349fa9246558', 'decor');
});

test('the six districts and the barge in the middle are the basin unchanged', () => {
  // Floor slabs are cut where any district or pit has an edge, so they are left out.
  const standing = (m: MapDef, r: Rect) =>
    m.brushes
      .filter((b) => b.min.y > -3.9 && b.min.x >= r.x0 && b.max.x <= r.x1 && b.min.z >= r.z0 && b.max.z <= r.z1)
      .map((b) => digest([b.mat, b.flags, b.min, b.max]))
      .sort();
  for (const r of [...DISTRICTS.map((d) => d.footprint), HULK]) {
    const before = standing(basin, r);
    assert.ok(before.length > 20);
    assert.deepEqual(standing(map, r), before);
  }
  const names = new Set(DISTRICTS.map((d) => d.name));
  const placed = (list: MapDef['lootSpots']) => list.filter((s) => names.has(s.district));
  assert.deepEqual(placed(map.lootSpots), basin.lootSpots);
  assert.deepEqual(placed(map.crateSpots), basin.crateSpots);
  assert.deepEqual(map.stations.slice(0, STATIONS.length).map((s) => s.pos), basin.stations.map((s) => s.pos));
});

// ---------------------------------------------------------------- the wide basin

test('the wide basin is 800 m across with twelve districts, deterministic and within its brush budget', () => {
  assert.equal(map.id, 'great-basin');
  assert.notEqual(map.name, basin.name);
  assert.equal(map.bounds.max.x - map.bounds.min.x, 800);
  assert.equal(map.bounds.max.z - map.bounds.min.z, 800);
  assert.equal(map.killY, -12);
  assert.deepEqual(map.areas.map((a) => a.name), GREAT_DISTRICTS.map((d) => d.name));
  assert.equal(new Set(map.areas.map((a) => a.name)).size, 12);
  assert.ok(map.brushes.length < 6000, `${map.brushes.length} brushes`);
  assert.ok(map.doors.length >= 60, `${map.doors.length} doors`);
  const shape = (m: MapDef) => m.brushes.map((b) => `${b.min.x},${b.min.y},${b.min.z},${b.max.x},${b.max.y},${b.max.z}`).join(';');
  assert.equal(shape(buildGreatBasinMap()), shape(map));
});

test('every district has loot and crates of its own, and there are launch stations all round', () => {
  for (const d of GREAT_DISTRICTS) {
    const own = (list: MapDef['lootSpots']) => list.filter((s) => s.district === d.name);
    assert.ok(own(map.lootSpots).length >= 8, `${d.name}: ${own(map.lootSpots).length} loot spots`);
    assert.ok(own(map.crateSpots).length >= 3, `${d.name}: ${own(map.crateSpots).length} crates`);
    for (const s of [...own(map.lootSpots), ...own(map.crateSpots)]) assert.ok(inside(s.pos, d.footprint), `${d.name}: ${at(s.pos)} lies outside it`);
  }
  const named = new Set(GREAT_DISTRICTS.map((d) => d.name));
  assert.ok([...map.lootSpots, ...map.crateSpots].every((s) => named.has(s.district)));
  assert.equal(map.stations.length, STATIONS.length + OUTER_STATIONS.length);
  // Nowhere in the ring is a long way from a station.
  for (const d of outer) assert.ok(stations.some((p) => Math.hypot(p.x - d.x, p.z - d.z) < 100), `${d.name} has no station near it`);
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

/** Every node reached from the first district by edges of the allowed kinds, forwards or backwards. */
function flood(allowed: (act: number) => boolean, backwards = false): Uint8Array {
  const d = nav.d;
  let start = d.eStart;
  let to: ArrayLike<number> = d.eTo;
  let acts: ArrayLike<number> = d.eAct;
  if (backwards) {
    start = new Int32Array(d.count + 1);
    for (let e = 0; e < d.eTo.length; e++) start[d.eTo[e]! + 1]!++;
    for (let v = 0; v < d.count; v++) start[v + 1]! += start[v]!;
    const fill = Int32Array.from(start);
    const from = new Int32Array(d.eTo.length);
    const kind = new Uint8Array(d.eTo.length);
    for (let u = 0; u < d.count; u++) {
      for (let e = d.eStart[u]!; e < d.eStart[u + 1]!; e++) {
        const i = fill[d.eTo[e]!]!++;
        from[i] = u;
        kind[i] = d.eAct[e]!;
      }
    }
    to = from;
    acts = kind;
  }
  const seen = new Uint8Array(d.count);
  const queue = [nav.snap(centres[0]!)];
  seen[queue[0]!] = 1;
  for (let h = 0; h < queue.length; h++) {
    const u = queue[h]!;
    for (let e = start[u]!; e < start[u + 1]!; e++) {
      const v = to[e]!;
      if (seen[v] || !allowed(acts[e]!)) continue;
      seen[v] = 1;
      queue.push(v);
    }
  }
  return seen;
}

const onFoot = (act: number): boolean => act === ACT.walk || act === ACT.slide || act === ACT.door;
const onFootOrDown = (act: number): boolean => onFoot(act) || act === ACT.drop;

test('every pickup and station can be walked to, without a climb or a jump', () => {
  const seen = flood(onFoot);
  for (const p of [...centres, ...stations, ...spots]) assert.ok(seen[nav.snap(p)], `${at(p)} cannot be walked to`);
});

test('there is nowhere a walker can fall into and not leave', () => {
  const reached = flood(onFootOrDown);
  const leaves = flood(() => true, true);
  const walksOut = flood(onFootOrDown, true);
  const stranded: string[] = [];
  const sunk: string[] = [];
  for (let n = 0; n < nav.d.count; n++) {
    if (!reached[n]) continue;
    if (!leaves[n]) stranded.push(at(nav.nodePos(n)));
    // Pits and trenches must have ramps: a climb out is not enough below ground.
    else if (!walksOut[n] && nav.d.py[n]! < -0.05) sunk.push(at(nav.nodePos(n)));
  }
  assert.deepEqual(stranded.slice(0, 5), []);
  assert.deepEqual(sunk.slice(0, 5), []);
});

test('the cliffs round the rim cannot be walked or jumped up', () => {
  // Sprint and hop into each side and into a corner: on the floor side of the foot, always.
  for (const [x, z, dx, dz] of [[370, 7, 1, 0], [-370, 33, -1, 0], [91, -370, 0, -1], [-91, 370, 0, 1], [370, -370, 1, -1]] as const) {
    const sim = new Sim(map, testRules([{ pos: vec(x, 0.01, z), yaw: Math.atan2(-dx, -dz), squad: 0 }]), 1);
    const a = sim.actors[0]!;
    let highest = 0;
    for (let t = 0; t < 600; t++) {
      const c = emptyCommand();
      c.moveY = 1;
      c.held = t % 50 === 0 ? Btn.Sprint | Btn.Jump : Btn.Sprint;
      c.pressed = t % 50 === 0 ? Btn.Jump : 0;
      sim.step(new Map([[0, c]]));
      highest = Math.max(highest, a.pos.y);
    }
    assert.ok(highest > 0.5 && highest < 1.2, `at ${at(a.pos)} a jump reached ${highest.toFixed(2)} m`);
    assert.ok(Math.max(Math.abs(a.pos.x), Math.abs(a.pos.z)) < GREAT_RIM, `${at(a.pos)} is up the cliff`);
    for (let t = 0; t < 60; t++) sim.step(new Map());
    assert.ok(a.move.grounded, `left in the air at ${at(a.pos)}`);
  }
  for (let n = 0; n < nav.d.count; n++) {
    const p = nav.nodePos(n);
    assert.ok(Math.max(Math.abs(p.x), Math.abs(p.z)) < GREAT_RIM || p.y < 0.6, `a bot can stand on the cliff at ${at(p)}`);
  }
});

const length = (from: Vec3, path: Waypoint[]) => path.reduce((sum, w, i) => sum + flat(i ? path[i - 1]!.pos : from, w.pos), 0);

test('long crossings find a sensible path', () => {
  const trips: [Vec3, Vec3][] = [];
  const ring = centres.slice(DISTRICTS.length);
  for (let i = 0; i < 3; i++) trips.push([ring[i]!, ring[i + 3]!], [ring[i + 3]!, centres[i]!]);
  trips.push([vec(-370, 0, -370), vec(370, 0, 370)], [vec(370, 0, -370), vec(-370, 0, 370)]);
  for (const [from, to] of trips) {
    const path = nav.findPath(from, to);
    assert.ok(path, `no path ${at(from)} to ${at(to)}`);
    assert.ok(flat(path[path.length - 1]!.pos, to) < 2, `path stops short of ${at(to)}`);
    const straight = flat(from, to);
    assert.ok(length(from, path) < straight * 1.5 + 20, `${at(from)} to ${at(to)} winds: ${length(from, path).toFixed(0)} m for ${straight.toFixed(0)} m`);
  }
});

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

test('high ground in every outer district has at least two ways up', () => {
  const perches: [string, Vec3][] = [
    ['quay crane walk', vec(253, 5.2, -222.5)],
    ['brine tank top', vec(316, 4.2, 127)],
    ['sail loft roof', vec(56, 5, 277)],
    ['blade hub deck', vec(-258, 4, 181)],
    ['stepwell summit', vec(-292, 8.2, -104)],
    ['tug wheelhouse roof', vec(-23.5, 5.2, -291)],
  ];
  for (const [i, [name, high]] of perches.entries()) {
    const d = outer[i]!;
    // Come from the open side of the district that faces the middle of the map.
    const from = vec(d.x * 0.8, 0, d.z * 0.8);
    const first = nav.findPath(from, high);
    assert.ok(first && flat(first[first.length - 1]!.pos, high) < 2, `no way up to the ${name}`);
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
  for (let x = -378; x <= 378; x += 6) {
    for (let z = -378; z <= 378; z += 6) {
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

test('the Trios stocking leaves guns, their ammunition, a shield, healing and crates in every district', () => {
  const home = nav.comp[nav.snap(centres[0]!)];
  for (const seed of [3, 11]) {
    const sim = new Sim(map, createTriosRules({ specialist: 'skiff', human: false, thirdParty: false, squads: 20, drill: false, round: 1, score: [] }), seed);
    assert.equal(sim.actors.length, 60);
    for (const d of GREAT_DISTRICTS) {
      const items = sim.items.filter((g) => inside(g.pos, d.footprint)).map((g) => g.item);
      const guns = new Set(items.flatMap((i) => (i.type === 'weapon' ? [i.weapon.id] : [])));
      const ammo = new Set(items.flatMap((i) => (i.type === 'ammo' ? [i.ammo] : [])));
      assert.ok(guns.size >= 3, `${d.name} has ${guns.size} kinds of gun`);
      for (const id of guns) assert.ok(ammo.has(WEAPONS[id].ammo), `${d.name} has no ammunition for its ${id}`);
      assert.ok(items.some((i) => i.type === 'shield'), `${d.name} has a shield`);
      assert.ok(items.some((i) => i.type === 'consumable'), `${d.name} has healing`);
      assert.ok(sim.crates.filter((c) => inside(c.pos, d.footprint)).length >= 3, `${d.name} has crates`);
    }
    for (const g of sim.items) assert.equal(nav.comp[nav.snap(g.pos)], home, `item at ${at(g.pos)} cannot be reached`);
  }
});

test('navigation bakes quickly enough to do at match start', () => {
  // Processor time, so a busy machine does not count: the bound is several times what the bake takes.
  assert.ok(bakeMs < 16_000, `bake took ${bakeMs.toFixed(0)} ms`);
  assert.ok(nav.nodeCount > 500_000);
});

/** Breakwater and the skirmish rules: geometry, routes on foot, rounds, drill and third squad. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { DT } from '../src/config/game';
import { SPECIALIST_IDS, SPECIALISTS } from '../src/config/specialists';
import { MOVE, SALT_FRONT } from '../src/config/tuning';
import { hdistance, sub, vec, yawFromDir } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { buildBreakwaterMap, FRONT_CENTERS } from '../src/maps/breakwater';
import { Btn } from '../src/sim/commands';
import type { RulesSetup } from '../src/sim/mode';
import { createSkirmishRules, SKIRMISH } from '../src/sim/modes/skirmish';
import { downActor } from '../src/sim/combat/damage';
import { canStand } from '../src/sim/movement';
import { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import { Flag } from '../src/world/brush';
import { CollisionWorld } from '../src/world/collision';
import type { MapDef } from '../src/world/map';
import { makeSim, run, seconds } from './helpers';
import type { Ctl } from './helpers';

const map = buildBreakwaterMap();
const world = new CollisionWorld(map.brushes);

const setup = (over: Partial<RulesSetup> = {}): RulesSetup => ({
  specialist: 'skiff', human: false, thirdParty: false, squads: 2, drill: false, round: 1, score: [], ...over,
});
const match = (over: Partial<RulesSetup> = {}, seed = 7): Sim => new Sim(map, createSkirmishRules(setup(over)), seed);

// ---------------------------------------------------------------- geometry helpers

function fits(p: Vec3, height = MOVE.standHeight, lift = 0): boolean {
  const h = height - lift;
  return !world.overlaps(vec(p.x, p.y + lift + h / 2 + 0.02, p.z), MOVE.radius - 0.02, h / 2, Flag.Solid);
}

function standable(p: Vec3): boolean {
  const g = world.groundAt(p.x, p.y + 0.3, p.z, 0.6);
  return g !== null && Math.abs(g.y - p.y) < 0.05 && g.normal.y >= MOVE.walkableNormalY && fits(p);
}

/** Can anything at `from` (eye height) see or shoot any part of a body standing at `at`? */
function exposed(from: Vec3, at: Vec3, mask: number): boolean {
  const eye = vec(from.x, from.y + MOVE.eyeStand, from.z);
  for (const h of [0.2, 1.1, 1.66]) {
    for (const [dx, dz] of [[0, 0], [0.32, 0], [-0.32, 0], [0, 0.32], [0, -0.32]] as const) {
      if (world.lineClear(eye, vec(at.x + dx, at.y + h, at.z + dz), mask)) return true;
    }
  }
  return false;
}

/** Surface heights a standing body could use at (x, z). */
function levels(x: number, z: number, buckets: Map<string, MapDef['brushes']>): number[] {
  const out: number[] = [];
  for (const b of buckets.get(`${Math.floor(x / 4)},${Math.floor(z / 4)}`) ?? []) {
    if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z) continue;
    const g = world.groundAt(x, b.max.y + 0.01, z, b.max.y - b.min.y + 0.05);
    if (!g || g.normal.y < MOVE.walkableNormalY || out.some((y) => Math.abs(y - g.y) < 0.05)) continue;
    if (fits(vec(x, g.y, z), MOVE.standHeight, MOVE.stepHeight)) out.push(g.y);
  }
  return out;
}

/** Walk-only connectivity (no jumping, crouching or cables): steps up, drops down. */
function walkGraph(cell = 0.25) {
  const buckets = new Map<string, MapDef['brushes']>();
  for (const b of map.brushes) {
    if (!(b.flags & Flag.Solid)) continue;
    for (let i = Math.floor(b.min.x / 4); i <= Math.floor(b.max.x / 4); i++) {
      for (let k = Math.floor(b.min.z / 4); k <= Math.floor(b.max.z / 4); k++) {
        const key = `${i},${k}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push(b);
      }
    }
  }
  const nx = Math.round((map.bounds.max.x - map.bounds.min.x) / cell);
  const nz = Math.round((map.bounds.max.z - map.bounds.min.z) / cell);
  const at = (i: number, k: number) => vec(map.bounds.min.x + (i + 0.5) * cell, 0, map.bounds.min.z + (k + 0.5) * cell);
  const pos: Vec3[] = [];
  const column: number[][] = Array.from({ length: nx * nz }, () => []);
  const cellOf: [number, number][] = [];
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      const p = at(i, k);
      for (const y of levels(p.x, p.z, buckets)) {
        column[i + k * nx]!.push(pos.length);
        cellOf.push([i, k]);
        pos.push(vec(p.x, y, p.z));
      }
    }
  }
  const canStep = (a: number, b: number): boolean => {
    const from = pos[a]!;
    const to = pos[b]!;
    const dy = to.y - from.y;
    if (dy > MOVE.stepHeight + 0.01) return false;
    // Walking off a ledge: there must be room above the landing at the height we leave from.
    return dy >= -MOVE.stepHeight || fits(vec(to.x, from.y, to.z), MOVE.standHeight, MOVE.stepHeight);
  };
  const flood = (start: number, reverse: boolean): Uint8Array => {
    const seen = new Uint8Array(pos.length);
    const queue = [start];
    seen[start] = 1;
    while (queue.length) {
      const u = queue.pop()!;
      const [i, k] = cellOf[u]!;
      for (let di = -1; di <= 1; di++) {
        for (let dk = -1; dk <= 1; dk++) {
          if ((!di && !dk) || i + di < 0 || i + di >= nx || k + dk < 0 || k + dk >= nz) continue;
          for (const v of column[i + di + (k + dk) * nx]!) {
            if (!seen[v] && (reverse ? canStep(v, u) : canStep(u, v))) {
              seen[v] = 1;
              queue.push(v);
            }
          }
        }
      }
    }
    return seen;
  };
  const nodeNear = (p: Vec3, radius: number, keep: (n: number) => boolean, dy = 1.2): boolean =>
    pos.some((q, n) => Math.abs(q.y - p.y) <= dy && hdistance(p, q) <= radius && keep(n));
  const nearest = (p: Vec3): number => {
    let best = -1;
    let d = Infinity;
    pos.forEach((q, n) => {
      const e = hdistance(p, q) + Math.abs(p.y - q.y) * 3;
      if (e < d) [best, d] = [n, e];
    });
    return best;
  };
  return { pos, flood, nodeNear, nearest };
}

// ---------------------------------------------------------------- scripted walking

/** Steer actor 0 toward a point (running), until within `stop` meters or out of time. */
function walkTo(sim: Sim, to: Vec3, ctl: (a: Actor) => Ctl = () => ({}), stop = 0.4, limit = 8): boolean {
  const a = sim.actors[0]!;
  for (let i = 0; i < seconds(limit); i++) {
    if (hdistance(a.pos, to) <= stop) return true;
    a.yaw = yawFromDir(sub(to, a.pos));
    run(sim, 1, (x) => (x.id === 0 ? { move: [0, 1], ...ctl(x) } : null));
  }
  return false;
}

const lone = (pos: Vec3, to: Vec3): Sim => makeSim([{ pos, yaw: yawFromDir(sub(to, pos)) }], {}, undefined, map);

// ---------------------------------------------------------------- map

test('Breakwater has the landmarks, spawn groups and size of the brief', () => {
  assert.equal(map.bounds.max.x - map.bounds.min.x, 110);
  assert.equal(map.bounds.max.z - map.bounds.min.z, 85);
  const names = map.areas.map((a) => a.name);
  for (const n of ['Intake Ramp', 'Pipe', 'Drainage Gap', 'Winch', 'Control Room', 'Turbine Deck', 'Service Tunnel', 'Upper Walkway', 'Cable Basin']) {
    assert.ok(names.includes(n), n);
  }
  for (const g of ['a', 'b', 'third', 'drillAllies', 'drillEnemies']) assert.equal(map.spawns[g]?.length, 3, g);
  assert.equal(map.cables.length, 1);
  for (const c of FRONT_CENTERS) assert.ok(Math.abs(c.x) < 55 && Math.abs(c.z) < 42.5);
});

test('every spawn has room and ground, and no side can see another from spawn', () => {
  for (const [group, list] of Object.entries(map.spawns)) {
    for (const s of list) assert.ok(standable(s.pos), `${group} ${s.pos.x},${s.pos.z}`);
  }
  for (const [g1, g2] of [['a', 'b'], ['a', 'third'], ['b', 'third']] as const) {
    for (const s of map.spawns[g1]!) {
      for (const t of map.spawns[g2]!) {
        assert.ok(!exposed(s.pos, t.pos, Flag.Sight) && !exposed(t.pos, s.pos, Flag.Sight), `${g1} sees ${g2}`);
      }
    }
  }
});

test('walking only: every area and spawn is reachable from a team spawn and back', () => {
  const graph = walkGraph();
  const start = graph.nearest(map.spawns.a![0]!.pos);
  const out = graph.flood(start, false);
  const back = graph.flood(start, true);
  const both = (n: number) => out[n] === 1 && back[n] === 1;
  for (const area of map.areas) assert.ok(graph.nodeNear(area.center, area.radius, both), `area ${area.name}`);
  for (const [group, list] of Object.entries(map.spawns)) {
    for (const s of list) assert.ok(graph.nodeNear(s.pos, 0.3, both, 0.3), `${group} ${s.pos.x},${s.pos.z}`);
  }
  // Nowhere you can walk into is a trap, and nobody can walk up onto a roof.
  graph.pos.forEach((p, n) => {
    if (!out[n]) return;
    assert.ok(back[n], `no way back from ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`);
    assert.ok(p.y < 4.7, `on a roof at ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`);
  });
  // No position in the middle of the yard can see into either dock. Sampled every 2 m.
  let checked = 0;
  graph.pos.forEach((p, n) => {
    if (!out[n] || Math.abs(p.x) > 30 || Math.round((p.x + 55 - 0.125) * 4) % 8 || Math.round((p.z + 42.5 - 0.125) * 4) % 8) return;
    checked++;
    for (const g of ['a', 'b']) {
      for (const s of map.spawns[g]!) assert.ok(!exposed(p, s.pos, Flag.Sight), `${g} spawn visible from ${p.x},${p.y},${p.z}`);
    }
  });
  assert.ok(checked > 500, `${checked} positions`);
});

test('every nav link starts and ends on standable ground', () => {
  assert.ok(map.navLinks.length >= 8);
  for (const l of map.navLinks) {
    assert.ok(standable(l.from), `${l.action} from ${l.from.x},${l.from.y},${l.from.z}`);
    assert.ok(standable(l.to), `${l.action} to ${l.to.x},${l.to.y},${l.to.z}`);
  }
});

/** Perform a link with real movement, from `from` to `to`. */
function performLink(action: string, from: Vec3, to: Vec3, sprint = true): Actor {
  const sim = lone(from, to);
  const a = sim.actors[0]!;
  const north = to.z < from.z;
  let jumped = false;
  walkTo(sim, to, () => {
    if (action === 'slide') return { held: Btn.Crouch };
    if (action === 'mantle') {
      const press = !jumped;
      jumped = true;
      return { pressed: press ? Btn.Jump : 0 };
    }
    if (action !== 'jump') return {};
    // Take off at the lip of the drainage channel.
    const takeoff = !jumped && (north ? a.pos.z <= -3.35 : a.pos.z >= -8.05);
    jumped ||= takeoff;
    return { held: sprint ? Btn.Sprint : 0, pressed: takeoff ? Btn.Jump : 0 };
  }, 0.5, 4);
  // Let a fall finish.
  run(sim, 6);
  for (let i = 0; i < 60 && !a.move.grounded; i++) run(sim, 1);
  return a;
}

test('nav links work with real movement, both ways when two-way', () => {
  for (const l of map.navLinks) {
    const ways = l.twoWay ? [[l.from, l.to], [l.to, l.from]] : [[l.from, l.to]];
    for (const [from, to] of ways as [Vec3, Vec3][]) {
      const a = performLink(l.action, from, to);
      const label = `${l.action} (${from.x},${from.z}) to (${to.x},${to.z}) ended (${a.pos.x.toFixed(2)},${a.pos.y.toFixed(2)},${a.pos.z.toFixed(2)})`;
      assert.ok(Math.abs(a.pos.y - to.y) < 0.15, label);
      assert.ok(hdistance(a.pos, to) < 2.5, label);
    }
  }
});

test('the drainage gap needs a sprint and the pipe needs a crouch', () => {
  for (const l of map.navLinks.filter((n) => n.action === 'jump')) {
    for (const [from, to] of [[l.from, l.to], [l.to, l.from]] as const) {
      const a = performLink('jump', from, to, false);
      assert.ok(a.pos.y < -1, `walked the gap at x ${from.x}`);
    }
  }
  const pipe = performLink('walk', vec(0, 0.01, 1.2), vec(0, 0.01, -2.2));
  assert.ok(pipe.pos.z > -0.4, `walked through the pipe to z ${pipe.pos.z}`);
});

test('the cable carries a rider across the dry basin, both ways', () => {
  for (const side of [-1, 1]) {
    const start = vec(side * 18.5, 4.01, 34);
    const sim = lone(start, vec(-side * 18.5, 4.01, 34));
    const a = sim.actors[0]!;
    assert.ok(standable(start));
    run(sim, 1, () => ({ pressed: Btn.Interact }));
    assert.ok(a.move.cable, 'attached');
    run(sim, seconds(6));
    assert.ok(!a.move.cable && a.move.grounded, 'landed');
    assert.ok(a.pos.x * side < -16.9 && a.pos.y > 1.5, `ended at ${a.pos.x.toFixed(1)},${a.pos.y.toFixed(1)}`);
  }
});

// ---------------------------------------------------------------- rules

test('3 v 3 with one of each specialist, fixed kits, full shields and stable ids', () => {
  const sim = match({ specialist: 'gauge', human: true });
  assert.deepEqual(sim.actors.map((a) => a.id), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(sim.actors.map((a) => a.squad), [0, 0, 0, 1, 1, 1]);
  assert.deepEqual(sim.actors.map((a) => a.human), [true, false, false, false, false, false]);
  assert.equal(sim.actors[0]!.specialist, 'gauge');
  assert.equal(new Set(sim.actors.map((a) => a.name)).size, 6);
  for (const squad of [0, 1]) {
    assert.deepEqual(sim.actors.filter((a) => a.squad === squad).map((a) => a.specialist).sort(), [...SPECIALIST_IDS].sort());
  }
  for (const a of sim.actors) {
    assert.equal(a.health, 100);
    assert.equal(a.shield, 75);
    assert.deepEqual(a.weapons.map((w) => w?.id), ['latch', 'bellows']);
    assert.deepEqual(a.items, { cell: SKIRMISH.loadout.cells, pack: SKIRMISH.loadout.packs, dressing: SKIRMISH.loadout.dressings });
    assert.deepEqual([a.frags, a.clouds], [SKIRMISH.loadout.frags, SKIRMISH.loadout.clouds]);
  }
  assert.equal(match().actors[0]!.human, false);
});

test('sides swap after every decided round and stay put after a draw', () => {
  const side = (score: number[]) => Math.sign(match({ score }).actors[0]!.pos.x);
  assert.equal(side([]), -1);
  assert.equal(side([1]), 1);
  // Sessions copy a sparse score array, which leaves undefined entries behind.
  assert.equal(side([...Object.assign([] as number[], { 1: 1 })]), 1);
  assert.equal(side([1, 1]), -1);
  assert.equal(side([1, 1]), side([1, 1]));
  const sim = match({ score: [1] });
  assert.ok(sim.actors[3]!.pos.x < 0, 'the other squad takes the other side');
});

test('an idle round is closed out by the salt front', () => {
  const sim = match();
  const rules = sim.rules;
  let closedAt = 0;
  let firstDps = 0;
  let result = null;
  while (sim.time < SKIRMISH.timeCap + 1 && !result) {
    sim.step(new Map());
    for (const e of sim.events) if (e.t === 'zone' && e.phase === 0) closedAt = sim.time;
    if (!firstDps && sim.zone!.dps > 0) firstDps = sim.zone!.dps;
    result = rules.outcome!(sim);
    if (sim.time < SALT_FRONT.startTime) assert.equal(sim.zone!.dps, 0);
  }
  assert.ok(result, 'round ended');
  assert.ok(Math.abs(closedAt - SALT_FRONT.startTime) < 0.1, `front closed at ${closedAt}`);
  assert.ok(sim.zone!.dps > firstDps, 'damage escalates');
  assert.ok(sim.time > SALT_FRONT.startTime && sim.time < SKIRMISH.timeCap, `ended at ${sim.time.toFixed(1)}`);
});

test('the hard time cap ends the round in a draw', () => {
  const sim = match();
  let result = null;
  while (sim.time < SKIRMISH.timeCap + 1 && !result) {
    for (const a of sim.actors) a.health = 100;
    sim.step(new Map());
    result = sim.rules.outcome!(sim);
  }
  assert.deepEqual(result, { winner: null, reason: 'Time limit' });
  assert.ok(Math.abs(sim.time - SKIRMISH.timeCap) < 2 * DT);
});

test('outcome names the last squad standing', () => {
  const sim = match();
  assert.equal(sim.rules.outcome!(sim), null);
  for (const a of sim.actors.filter((x) => x.squad === 0)) a.life = 'out';
  assert.equal(sim.rules.outcome!(sim)?.winner, 1);
  for (const a of sim.actors) a.life = 'out';
  assert.equal(sim.rules.outcome!(sim)?.winner, null);
});

test('rescue drill: a prepared start on normal rules', () => {
  const sim = match({ drill: true, human: true, specialist: 'spool' });
  const [player, downed, cover] = sim.actors as [Actor, Actor, Actor];
  assert.equal(sim.actors.length, 6);
  assert.equal(sim.rules.scriptedCommand, undefined);
  assert.equal(downed.life, 'downed');
  assert.ok(downed.down && downed.down.bleed > 20);
  assert.equal(player.life, 'alive');
  assert.equal(cover.life, 'alive');
  assert.deepEqual([player.health, player.shield, cover.health, cover.shield], [100, 75, 100, 75]);
  for (const enemy of sim.actors.slice(3)) assert.deepEqual([enemy.health, enemy.shield, enemy.frags], [100, 0, 0]);
  // Downed just south of the winch; the player up at the intake, short of the control room.
  assert.ok(hdistance(downed.pos, vec(3, 0, -16)) < 1.5);
  assert.ok(player.pos.z > 12 && player.pos.z < 20 && player.pos.y > 2);
  for (const enemy of sim.actors.slice(3)) {
    for (const ally of [player, cover]) assert.ok(!exposed(enemy.pos, ally.pos, Flag.Shot), `${enemy.name} can shoot ${ally.name}`);
    const eye = vec(enemy.pos.x, enemy.pos.y + MOVE.eyeStand, enemy.pos.z);
    for (const h of [0.3, 0.6]) assert.ok(!world.lineClear(eye, vec(downed.pos.x, h, downed.pos.z), Flag.Shot), `${enemy.name} has the downed ally`);
  }
  sim.step(new Map());
  assert.ok(sim.events.some((e) => e.t === 'down' && e.victim === downed.id));
  const hud = sim.rules.hud!(sim, 0);
  assert.equal(hud.squadsLeft, 2);
  assert.match(hud.objective!, /Revive/);
  assert.ok(hud.lines.some((l) => l.includes(downed.name) && l.includes('{interact}') && /\(\d+s\)/.test(l)));
  assert.equal(sim.rules.outcome!(sim), null);
});

test('drill route on foot: down the intake, slide the pipe, jump the gap, revive', () => {
  const sim = match({ drill: true, human: true });
  const a = sim.actors[0]!;
  const ally = sim.actors[1]!;
  assert.ok(walkTo(sim, vec(0, 2.4, 15)), 'to the head of the ramp');
  a.yaw = 0;
  run(sim, 1, () => null);
  run(sim, 1, (x) => (x === a ? { pressed: Btn.Holster } : null));
  let slid = false;
  let jumped = false;
  let landedZ: number | null = null;
  let underPipeCrouched = true;
  const start = sim.time;
  while (a.pos.z > -11 && sim.time - start < 8) {
    const slide: boolean = !slid && a.pos.z <= 3.5;
    const jump: boolean = slid && !jumped && a.pos.z <= -2.6 && canStand(sim, a);
    run(sim, 1, (x) => (x !== a ? null : {
      move: [0, 1],
      held: slid && !jumped ? Btn.Crouch : Btn.Sprint,
      pressed: (slide ? Btn.Crouch : 0) | (jump ? Btn.Jump : 0),
    }));
    slid ||= slide;
    jumped ||= jump;
    if (a.pos.z < -0.2 && a.pos.z > -1) underPipeCrouched &&= a.move.crouched;
    if (jumped && landedZ === null && a.move.grounded && a.pos.z < -4) landedZ = a.pos.z;
  }
  assert.ok(slid && jumped && underPipeCrouched, 'slid under the pipe and jumped');
  assert.ok(landedZ !== null && landedZ < -8 && Math.abs(a.pos.y) < 0.1, `landed at ${landedZ} y ${a.pos.y}`);
  assert.ok(sim.wakes.length >= 1, 'the slide-jump launched a wake');
  assert.ok(sim.wakes[0]!.points.at(-1)!.z < -10, 'the wake carries on across the deck');
  assert.ok(walkTo(sim, vec(ally.pos.x, 0, ally.pos.z + 1.2)), 'reached the downed ally');
  a.yaw = yawFromDir(sub(ally.pos, a.pos));
  const reached = sim.time - start;
  run(sim, seconds(5), (x) => (x === a ? { held: Btn.Interact } : null));
  assert.equal(ally.life, 'alive');
  assert.ok(reached < 6, `took ${reached.toFixed(1)}s`);

  // The rescue is won by keeping them up, not the moment they stand.
  assert.equal(sim.rules.outcome!(sim), null);
  assert.match(sim.rules.hud!(sim, 0).objective!, /keep them standing/);
  run(sim, seconds(SKIRMISH.rescueHold));
  assert.deepEqual(sim.rules.outcome!(sim), { winner: 0, reason: 'Rescue complete' });
});

test('drill: a rescued ally who goes down again restarts the rescue', () => {
  const sim = match({ drill: true, human: true });
  const ally = sim.actors[1]!;
  ally.life = 'alive';
  ally.down = null;
  ally.health = 35;
  run(sim, seconds(SKIRMISH.rescueHold - 1));
  downActor(sim, ally, null, 'latch');
  run(sim, seconds(2));
  assert.equal(sim.rules.outcome!(sim), null);
});

test('the third squad arrives once, mid-round, from its own gate', () => {
  const sim = match({ thirdParty: true, squads: 3 });
  let arrived = 0;
  while (sim.time < SKIRMISH.thirdTo + 2) {
    sim.step(new Map());
    if (!arrived && sim.actors.length > 6) {
      arrived = sim.time;
      assert.match(sim.rules.hud!(sim, 0).banner!, /third squad/);
    }
  }
  assert.ok(arrived >= SKIRMISH.thirdFrom && arrived <= SKIRMISH.thirdTo, `arrived at ${arrived}`);
  assert.equal(sim.actors.length, 9);
  assert.deepEqual(sim.actors.slice(6).map((a) => a.id), [6, 7, 8]);
  assert.ok(sim.actors.slice(6).every((a) => a.squad === 2 && a.life === 'alive' && hdistance(a.pos, map.spawns.third![0]!.pos) < 4));
  assert.equal(sim.metrics.thirdParty, 1);
  assert.equal(sim.rules.hud!(sim, 0).squadsLeft, 3);
  const without = match();
  while (without.time < SKIRMISH.thirdTo + 2) without.step(new Map());
  assert.equal(without.actors.length, 6);
});

test('every squad enters with the same ultimate charge: three quarters in a round, their own figure in the drill', () => {
  for (const drill of [false, true]) {
    const sim = match({ drill, human: true, thirdParty: true, squads: 3 });
    const charge = (a: Actor, entered: number): number => 1 - (a.ability.ultimateReadyAt - entered) / SPECIALISTS[a.specialist].ultimate.cooldown;
    const want = (a: Actor): number => (drill ? SPECIALISTS[a.specialist].ultimateStartCharge : SKIRMISH.ultimateStartCharge);
    for (const a of sim.actors) assert.ok(Math.abs(charge(a, 0) - want(a)) < 1e-9, `${a.name}: ${charge(a, 0)}`);
    while (sim.actors.length === 6 && sim.time < SKIRMISH.thirdTo + 2) sim.step(new Map());
    const third = sim.actors.slice(6);
    assert.equal(third.length, 3, drill ? 'drill' : 'round');
    for (const a of third) assert.ok(Math.abs(charge(a, sim.time) - want(a)) < 1e-6, `${a.name}: ${charge(a, sim.time)}`);
  }
});

test('the same seed plays the same round', () => {
  const play = () => {
    const sim = match({ thirdParty: true }, 99);
    let at = 0;
    while (sim.time < 40) {
      sim.step(new Map());
      if (!at && sim.actors.length > 6) at = sim.tick;
    }
    return [at, sim.zone!.next.x, sim.zone!.next.z];
  };
  assert.deepEqual(play(), play());
});

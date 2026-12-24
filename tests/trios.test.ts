import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOVE, TRIOS } from '../src/config/tuning';
import { distance, hdistance, vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { newMoveState, newWeapon } from '../src/sim/actor';
import { Btn, emptyCommand } from '../src/sim/commands';
import type { Command, CommandAction } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import { backpackStacks } from '../src/sim/items/inventory';
import { spawnItem } from '../src/sim/items/loot';
import type { RulesSetup } from '../src/sim/mode';
import { createTriosRules } from '../src/sim/modes/trios';
import { Sim } from '../src/sim/sim';
import { candidates, currentTarget } from '../src/sim/squad/interact';
import type { Actor, Item } from '../src/sim/types';
import { Flag } from '../src/world/brush';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { aimAt, run, seconds } from './helpers';
import type { Ctl } from './helpers';

// ---------------------------------------------------------------- fixture

const DISTRICTS = [['North', 0, -35], ['East', 35, 0], ['South', 0, 35], ['West', -35, 0]] as const;
const ROOFS = [[-25, -25], [25, -25], [-25, 25], [25, 25]] as const;

/** A 120 m square with four districts, four flat-roofed blocks and two launch stations. */
function fixture(): MapDef {
  const b = new MapBuilder('trios-fixture', 'Trios fixture', { min: vec(-60, -10, -60), max: vec(60, 40, 60) }, -8);
  b.box(-60, -1, -60, 60, 0, 60, 'salt');
  for (const [x, z] of ROOFS) b.box(x - 6, 0, z - 6, x + 6, 4, z + 6, 'ceramic');
  for (const [name, x, z] of DISTRICTS) {
    b.area(name, x, 0, z, 16);
    for (let i = 0; i < 6; i++) b.loot(x + Math.cos((i * Math.PI) / 3) * 6, 0, z + Math.sin((i * Math.PI) / 3) * 6, name);
    b.crate(x, 0, z, name);
  }
  b.station(-12, 0, 0);
  b.station(12, 0, 0);
  return b.build();
}
/** Shared, so bot navigation is baked once. */
const MAP = fixture();

function trios(setup: Partial<RulesSetup> = {}, seed = 7): Sim {
  const rules = createTriosRules({ specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill: false, round: 1, score: [], ...setup });
  return new Sim(MAP, rules, seed);
}

/** Step and collect every event. */
function play(sim: Sim, ticks: number, fn: (a: Actor, t: number) => Ctl | null = () => null): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    run(sim, 1, (a) => fn(a, t));
    events.push(...sim.events);
  }
  return events;
}

function land(sim: Sim): void {
  for (let i = 0; i < seconds(90) && sim.actors.some((a) => a.dive); i++) run(sim, 1);
  assert.ok(sim.actors.every((a) => !a.dive), 'everyone is down');
}

/** A landed match: the drop is over and everybody stands on the floor. */
function landed(setup: Partial<RulesSetup> = {}): Sim {
  const sim = trios(setup);
  land(sim);
  // Park everyone far apart so tests only meet what they place.
  sim.actors.forEach((a, i) => place(sim, a, -55 + a.squad * 100 + (i % 3) * 2, 50));
  sim.items = sim.items.filter((g) => hdistance(g.pos, vec()) > 25);
  return sim;
}

function place(sim: Sim, a: Actor, x: number, z: number, y = 0.01): void {
  a.pos = vec(x, y, z);
  a.prevPos = vec(x, y, z);
  a.vel = vec();
  a.move = newMoveState(a.pos);
}

function act(sim: Sim, a: Actor, ...actions: CommandAction[]): void {
  const c: Command = { ...emptyCommand(), actions };
  sim.step(new Map([[a.id, c]]));
}

function kill(sim: Sim, ...victims: Actor[]): void {
  // One blow downs, the next one finishes.
  for (let blow = 0; blow < 2; blow++) {
    for (const v of victims) sim.damage({ victim: v.id, attacker: null, amount: 1000, source: 'zone', part: 'body', pos: v.pos, from: null });
  }
  run(sim, 1);
}

/** Look at a point and hold the interact key for `ticks`. */
function interact(sim: Sim, a: Actor, at: Vec3, ticks = 1): GameEvent[] {
  aimAt(a, at);
  const events = play(sim, ticks, (x) => (x === a ? { held: Btn.Interact } : null));
  events.push(...play(sim, 1));
  return events;
}

/** Stand `a` beside the first station, facing it. */
function atStation(sim: Sim, a: Actor): Vec3 {
  const s = sim.map.stations[0]!;
  place(sim, a, s.pos.x + 1.5, s.pos.z);
  return vec(s.pos.x, s.pos.y + 1.2, s.pos.z);
}

/** Every piece of gear in the world, in crates and on actors. Shields are counted by size. */
function census(sim: Sim): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (k: string, n: number) => n && (out[k] = (out[k] ?? 0) + n);
  const item = (i: Item) => {
    if (i.type === 'weapon') {
      add(`gun:${i.weapon.id}`, 1);
      add('loaded', i.weapon.ammo);
      for (const v of Object.values(i.weapon.att)) add(`att:${v}`, 1);
    } else if (i.type === 'ammo') add(i.ammo, i.count);
    else if (i.type === 'consumable' || i.type === 'throwable') add(i.kind, i.count);
    else if (i.type === 'shield') add(`shield:${i.max}`, 1);
    else if (i.type === 'attachment') add(`att:${i.value}`, 1);
    else add(`pack:${i.size}`, 1);
  };
  for (const g of sim.items) item(g.item);
  for (const c of sim.crates) c.contents.forEach(item);
  for (const a of sim.actors) {
    for (const w of a.weapons) if (w) item({ type: 'weapon', weapon: w });
    for (const s of backpackStacks(a)) add(s.kind, s.count);
    if (a.maxShield > 0) add(`shield:${a.maxShield}`, 1);
    if (a.backpack > 8) add(`pack:${a.backpack}`, 1);
  }
  return out;
}

const clearOfGeometry = (sim: Sim, a: Actor): boolean =>
  !sim.world.overlaps(vec(a.pos.x, a.pos.y + MOVE.standHeight / 2 + 0.02, a.pos.z), MOVE.radius - 0.03, MOVE.standHeight / 2 - 0.03, Flag.Solid);

// ---------------------------------------------------------------- the drop

test('the match opens with every squad on the launch rail with the start kit', () => {
  const sim = trios({ squads: 6 });
  assert.equal(sim.actors.length, 18);
  assert.equal(new Set(sim.actors.map((a) => a.name)).size, 18);
  assert.ok(sim.rail);
  for (let squad = 0; squad < 6; squad++) {
    assert.deepEqual(sim.squadMembers(squad).map((a) => a.specialist).sort(), ['gauge', 'skiff', 'spool']);
  }
  assert.equal(sim.actors[0]!.human, true);
  assert.equal(sim.actors[0]!.specialist, 'skiff');
  for (const a of sim.actors) {
    assert.equal(a.dive?.phase, 'rail');
    assert.deepEqual(a.weapons.map((w) => w && [w.id, w.ammo]), [['dart', 14], null]);
    assert.equal(a.ammo.light, 28);
    assert.deepEqual([a.shield, a.maxShield, a.backpack], [50, 50, 8]);
    assert.deepEqual(backpackStacks(a), [{ kind: 'light', count: 28 }]);
  }
  const hud = sim.rules.hud!(sim, 0);
  assert.equal(hud.squadsLeft, 6);
  assert.ok(hud.lines.some((l) => l.includes('{jump}')) && hud.lines.some((l) => l.includes('{map}')));
});

test('twenty squads get distinct names', () => {
  const sim = trios({ squads: 20, human: false });
  assert.equal(sim.actors.length, 60);
  assert.equal(new Set(sim.actors.map((a) => a.name)).size, 60);
  assert.equal(sim.actors.some((a) => a.human), false);
});

test('everyone lands safely, inside the map and clear of geometry, whenever they jump', () => {
  for (const seed of [1, 2, 3]) {
    const sim = trios({ squads: 6 }, seed);
    const jumpAt = sim.squadMembers(0).map(() => seed * 25);
    const events = play(sim, seconds(40), (a, t) => (a.human && t === jumpAt[0] ? { pressed: Btn.Jump } : null));
    assert.equal(sim.rail, null);
    for (const a of sim.actors) {
      assert.equal(a.dive, null, `${a.name} landed`);
      assert.equal(a.health, 100);
      assert.equal(a.life, 'alive');
      assert.ok(a.pos.y > -0.1 && a.pos.y < 4.2, `${a.name} is on a floor or a roof (${a.pos.y})`);
      assert.ok(Math.abs(a.pos.x) < 60 && Math.abs(a.pos.z) < 60);
      assert.ok(clearOfGeometry(sim, a), `${a.name} is not inside anything`);
      assert.equal(a.move.grounded, true);
    }
    assert.equal(events.some((e) => e.t === 'hit'), false);
  }
});

test('a marked roof is landed on, a mark off the map stays inside it, and divers cannot be hurt', () => {
  const sim = trios();
  const me = sim.actors[0]!;
  act(sim, me, { type: 'jumpOff' }, { type: 'markLanding', x: 25, z: 25 });
  assert.equal(me.dive?.phase, 'fall');
  assert.ok(distance(me.dive!.target!, vec(25, 4, 25)) < 0.01, 'the mark is on the roof');
  sim.damage({ victim: me.id, attacker: null, amount: 500, source: 'zone', part: 'body', pos: me.pos, from: null });
  run(sim, 1);
  assert.equal(me.health, 100);
  land(sim);
  assert.ok(hdistance(me.pos, vec(25, 0, 25)) < 2, `landed near the mark (${me.pos.x}, ${me.pos.z})`);
  assert.ok(Math.abs(me.pos.y - 4) < 0.05, 'on the roof');

  const far = trios();
  act(far, far.actors[0]!, { type: 'jumpOff' }, { type: 'markLanding', x: 500, z: -500 });
  land(far);
  for (const a of far.actors) assert.ok(Math.abs(a.pos.x) < 60 && Math.abs(a.pos.z) < 60);
});

test('followers leave the rail with their leader and fly beside them until split off', () => {
  const sim = trios();
  const [me, ally, other] = sim.squadMembers(0) as [Actor, Actor, Actor];
  act(sim, me, { type: 'jumpOff' }, { type: 'markLanding', x: -35, z: 8 });
  run(sim, 1);
  assert.deepEqual([ally.dive?.phase, other.dive?.phase], ['fall', 'fall']);
  assert.deepEqual(ally.dive?.target, me.dive?.target);
  land(sim);
  assert.ok(hdistance(me.pos, ally.pos) < 8 && hdistance(me.pos, other.pos) < 8, 'together');

  const split = trios();
  const [lead, two, three] = split.squadMembers(0) as [Actor, Actor, Actor];
  act(split, lead, { type: 'jumpOff' }, { type: 'markLanding', x: -35, z: 8 });
  run(split, 1, (a) => (a === lead ? { pressed: Btn.Interact | Btn.Use } : null));
  assert.equal(lead.dive?.follow, false);
  assert.equal(lead.reload, null);
  land(split);
  assert.ok(hdistance(lead.pos, two.pos) > 15, 'the squad went another way');
  assert.ok(hdistance(two.pos, three.pos) < 8, 'and stayed together');
});

// ---------------------------------------------------------------- loot

test('every district is stocked with guns, ammunition, a shield and healing', () => {
  const sim = trios();
  assert.equal(sim.crates.length, 4);
  for (const [name, x, z] of DISTRICTS) {
    const near = sim.items.filter((g) => hdistance(g.pos, vec(x, 0, z)) < 10).map((g) => g.item);
    const guns = near.flatMap((i) => (i.type === 'weapon' ? [i.weapon.id] : []));
    assert.ok(new Set(guns).size >= 3, `${name} has three kinds of gun`);
    assert.ok(near.filter((i) => i.type === 'ammo').length >= 3, `${name} has ammunition`);
    assert.ok(near.some((i) => i.type === 'shield'), `${name} has a shield`);
    assert.ok(near.some((i) => i.type === 'consumable'), `${name} has healing`);
  }
});

test('two grabs at one item in the same tick resolve once', () => {
  const sim = landed();
  const [a, b] = sim.actors as [Actor, Actor];
  sim.items = [];
  place(sim, a, -0.7, 0);
  place(sim, b, 0.7, 0);
  const gun = spawnItem(sim, vec(0, 0, -1), { type: 'weapon', weapon: newWeapon('latch') });
  const before = census(sim);
  aimAt(a, gun.pos);
  aimAt(b, gun.pos);
  assert.ok(candidates(sim, a).some((c) => c.kind === 'loot' && c.label === 'Take Latch'));
  const events = play(sim, 1, (x) => (x === a || x === b ? { pressed: Btn.Interact } : null));
  assert.equal(events.filter((e) => e.t === 'pickup').length, 1);
  assert.equal(sim.actors.filter((x) => x.weapons.some((w) => w?.id === 'latch')).length, 1);
  assert.equal(sim.items.length, 0);
  assert.deepEqual(census(sim), before);
});

test('"cycle target" holds on to the chosen thing on the move, and gives way to a new revive', () => {
  const sim = landed();
  const [a, b] = sim.actors as [Actor, Actor];
  sim.items = [];
  place(sim, a, 0, 0);
  spawnItem(sim, vec(-0.4, 0, -0.9), { type: 'weapon', weapon: newWeapon('latch') });
  spawnItem(sim, vec(0.4, 0, -1), { type: 'weapon', weapon: newWeapon('bristle') });
  aimAt(a, vec(0, 0.2, -0.95));
  const target = () => currentTarget(sim, a)!.label;
  const top = target();
  act(sim, a, { type: 'cycleTarget' });
  const chosen = target();
  assert.notEqual(chosen, top);

  play(sim, 8, (x) => (x === a ? { move: [0, -1] } : null));
  assert.ok(Math.hypot(a.vel.x, a.vel.z) > 2.5, 'stepping back briskly');
  assert.equal(candidates(sim, a).length, 2, 'both still in reach');
  assert.equal(target(), chosen);

  play(sim, seconds(0.5));
  assert.equal(target(), chosen, 'still chosen after stopping');
  // The old choice must not survive as a mere position in the longer list.
  place(sim, b, a.pos.x + 1, a.pos.z - 0.3);
  sim.damage({ victim: b.id, attacker: null, amount: 1000, source: 'zone', part: 'body', pos: b.pos, from: null });
  // Damage lands at the end of a tick, so the choice is reviewed on the next one.
  run(sim, 2);
  assert.equal(b.life, 'downed');
  assert.equal(target(), `Revive ${b.name}`);
});

test('crates open from the interact button, and inventory actions move gear without copying it', () => {
  const sim = landed();
  const [a, b] = sim.actors as [Actor, Actor];
  const crate = sim.crates[0]!;
  place(sim, a, crate.pos.x, crate.pos.z + 1.4);
  const before = census(sim);
  interact(sim, a, vec(crate.pos.x, 0.4, crate.pos.z));
  assert.equal(crate.opened, true);
  assert.deepEqual(census(sim), before);

  place(sim, a, 0, 0);
  place(sim, b, 1.2, 0);
  sim.items = [];
  const gun = spawnItem(sim, vec(0, 0, -1), { type: 'weapon', weapon: newWeapon('bristle') });
  const stocked = census(sim);
  act(sim, a, { type: 'inventory', inv: { op: 'pickup', itemId: gun.id } });
  assert.equal(a.weapons[1]?.id, 'bristle');
  act(sim, a, { type: 'inventory', inv: { op: 'equip', index: 1 } });
  assert.equal(a.active, 1);
  act(sim, a, { type: 'inventory', inv: { op: 'transfer', slot: 0, to: b.id } });
  assert.equal(b.ammo.light, 56);
  act(sim, a, { type: 'inventory', inv: { op: 'dropWeapon', slot: 1 } });
  act(sim, b, { type: 'inventory', inv: { op: 'drop', slot: 0 } });
  assert.equal(a.weapons[1], null);
  assert.equal(b.ammo.light, 0);
  assert.deepEqual(census(sim), stocked);
});

// ---------------------------------------------------------------- flight logs and returns

/** Squad 0 loses its second member at (0, -20); the first stands over the log. */
function fallen(): { sim: Sim; carrier: Actor; victim: Actor } {
  const sim = landed();
  const [carrier, victim] = sim.actors as [Actor, Actor];
  victim.weapons[1] = newWeapon('sounder');
  victim.items.cell = 3;
  victim.frags = 1;
  place(sim, victim, 0, -20);
  kill(sim, victim);
  place(sim, carrier, 0, -19);
  return { sim, carrier, victim };
}

const logAt = (sim: Sim, victim: Actor) => sim.logs.find((l) => l.actor === victim.id);

test('the fallen drop everything once and leave a flight log that fades', () => {
  const sim = landed();
  const victim = sim.actors[1]!;
  victim.weapons[1] = newWeapon('kiln');
  victim.items.pack = 2;
  const before = census(sim);
  kill(sim, victim);
  assert.equal(victim.life, 'out');
  assert.deepEqual(census(sim), before);
  assert.deepEqual([victim.weapons, backpackStacks(victim), victim.maxShield], [[null, null], [], 0]);
  const log = logAt(sim, victim)!;
  assert.equal(log.holder, null);
  assert.ok(Math.abs(log.expiresAt - sim.time - 60) < 0.1);
  run(sim, seconds(61));
  assert.equal(sim.logs.length, 0);
});

test('a recovered log does not fade, and falls again with its carrier', () => {
  const { sim, carrier, victim } = fallen();
  const events = interact(sim, carrier, logAt(sim, victim)!.pos);
  assert.equal(logAt(sim, victim)!.holder, carrier.id);
  assert.ok(events.some((e) => e.t === 'logTaken' && e.actor === carrier.id && e.target === victim.id));
  run(sim, seconds(70));
  assert.equal(logAt(sim, victim)!.holder, carrier.id);
  place(sim, carrier, 10, -20);
  run(sim, 1);
  assert.equal(logAt(sim, victim)!.pos.x, carrier.pos.x);
  kill(sim, carrier);
  const dropped = logAt(sim, victim)!;
  assert.equal(dropped.holder, null);
  assert.ok(hdistance(dropped.pos, carrier.pos) < 0.1);
  assert.ok(Math.abs(dropped.expiresAt - sim.time - 30) < 0.1);
  run(sim, seconds(31));
  assert.equal(logAt(sim, victim), undefined);
});

test('letting go of a launch station cancels the call and keeps the log', () => {
  const { sim, carrier, victim } = fallen();
  interact(sim, carrier, logAt(sim, victim)!.pos);
  const console = atStation(sim, carrier);
  const events = interact(sim, carrier, console, seconds(2));
  assert.deepEqual(events.flatMap((e) => (e.t === 'station' ? [e.phase] : [])), ['start', 'cancel']);
  assert.equal(carrier.interaction, null);
  assert.equal(victim.life, 'out');
  assert.equal(logAt(sim, victim)!.holder, carrier.id);
  assert.equal(sim.metrics.returns, 0);
});

test('one channel returns a squadmate with a pistol and no duplicated gear, once per match', () => {
  const { sim, carrier, victim } = fallen();
  interact(sim, carrier, logAt(sim, victim)!.pos);
  const before = census(sim);
  const console = atStation(sim, carrier);
  assert.equal(candidates(sim, carrier)[0]?.kind, 'station');
  const events = interact(sim, carrier, console, seconds(5.2));
  assert.deepEqual(events.flatMap((e) => (e.t === 'station' ? [e.phase] : [])), ['start', 'done']);
  assert.ok(events.some((e) => e.t === 'returned' && e.actor === victim.id && e.by === carrier.id));

  assert.equal(victim.life, 'alive');
  assert.equal(victim.returned, true);
  assert.deepEqual([victim.health, victim.shield, victim.maxShield, victim.backpack], [100, 0, 50, 8]);
  assert.deepEqual(victim.weapons.map((w) => w?.id), ['dart', undefined]);
  assert.deepEqual(backpackStacks(victim), [{ kind: 'light', count: 28 }]);
  assert.equal(victim.dive?.phase, 'fall');
  const station = sim.map.stations[0]!;
  assert.ok(victim.pos.y > station.pos.y + 15 && hdistance(victim.pos, station.pos) < 4);
  const expected = { ...before };
  for (const [k, n] of Object.entries({ 'gun:dart': 1, loaded: 14, light: 28, 'shield:50': 1 })) expected[k] = (expected[k] ?? 0) + n;
  assert.deepEqual(census(sim), expected);
  assert.equal(sim.logs.length, 0);
  assert.equal(sim.metrics.returns, 1);
  assert.equal(carrier.stats.returns, 1);
  land(sim);
  assert.ok(clearOfGeometry(sim, victim));
  assert.equal(victim.health, 100);

  // A second death leaves no log, and a forged one is refused.
  place(sim, victim, 0, -20);
  kill(sim, victim);
  assert.equal(victim.life, 'out');
  assert.equal(sim.logs.length, 0);
  sim.logs.push({ id: sim.id(), actor: victim.id, squad: 0, pos: vec(), expiresAt: sim.time + 60, holder: carrier.id });
  atStation(sim, carrier);
  assert.equal(candidates(sim, carrier).some((c) => c.kind === 'station'), false);
  sim.rules.completeInteraction!(sim, carrier, { kind: 'station', targetId: 0, priority: 80, duration: 5, label: '', progress: 5, button: Btn.Interact });
  assert.equal(sim.metrics.illegalReturns, 1);
  assert.equal(victim.life, 'out');
});

test('a station serves one caller at a time', () => {
  const sim = landed();
  const [one, two, three] = sim.actors as [Actor, Actor, Actor];
  place(sim, three, 0, -20);
  kill(sim, three);
  const console = atStation(sim, one);
  place(sim, two, sim.map.stations[0]!.pos.x - 1.5, 0);
  const offered = () => candidates(sim, two).some((c) => c.kind === 'station');
  aimAt(one, console);
  aimAt(two, console);
  sim.logs[0]!.holder = two.id;
  assert.equal(offered(), true);
  sim.logs[0]!.holder = one.id;
  run(sim, 2, (a) => (a === one ? { held: Btn.Interact } : null));
  assert.equal(one.interaction?.kind, 'station');
  sim.logs[0]!.holder = two.id;
  assert.equal(offered(), false);
});

// ---------------------------------------------------------------- how it ends

test('a mutual wipe resolves once, as a draw', () => {
  const sim = landed();
  for (const v of sim.actors) sim.damage({ victim: v.id, attacker: null, amount: 1000, source: 'zone', part: 'body', pos: v.pos, from: null });
  const wipe = play(sim, 1);
  assert.equal(wipe.filter((e) => e.t === 'squadOut').length, 2);
  assert.equal(wipe.filter((e) => e.t === 'elim').length, 6);
  assert.equal(sim.outSquads.size, 2);
  const outcome = sim.rules.outcome!(sim);
  assert.deepEqual(outcome, { winner: null, reason: 'Last squads fell together' });
  assert.equal(sim.logs.length, 0);
  assert.equal(sim.rules.hud!(sim, 0).squadsLeft, 0);
  const events = play(sim, 30);
  assert.equal(events.some((e) => e.t === 'squadOut' || e.t === 'elim'), false);
  assert.equal(sim.rules.outcome!(sim), outcome);
});

/** Place on whatever is underneath. */
function stand(sim: Sim, a: Actor, x: number, z: number): void {
  place(sim, a, x, z, (sim.world.groundAt(x, 3, z, 12)?.y ?? 4) + 0.01);
}

test('five circles close, each inside the last, and the final squeeze decides the match', () => {
  const sim = landed();
  const events: GameEvent[] = [];
  const jump = (to: number) => {
    sim.tick = seconds(to) - 1;
    events.push(...play(sim, 2));
  };
  TRIOS.zone.phases.forEach((p, i) => {
    const prev = { ...sim.zone!.current };
    jump(p.announce);
    const z = sim.zone!;
    assert.equal(z.phase, i + 1);
    assert.equal(z.final, i === 4);
    assert.ok(Math.hypot(z.next.x - prev.x, z.next.z - prev.z) + z.next.r <= prev.r + 0.01, `circle ${i + 1} is inside`);
    assert.deepEqual([z.shrinkStart, z.shrinkEnd], [p.start, p.end]);
    // Stay alive while the schedule runs ahead.
    for (const a of sim.actors) stand(sim, a, z.next.x + (a.id % 3), z.next.z + a.squad);
    jump(p.end);
    for (const a of sim.actors) a.health = 100;
  });
  assert.deepEqual(events.flatMap((e) => (e.t === 'zone' ? [e.phase] : [])), [1, 2, 3, 4, 5]);
  assert.deepEqual(sim.metrics.squadsByPhase, [2, 2, 2, 2, 2]);
  assert.equal(sim.rules.outcome!(sim), null);
  const z = sim.zone!;
  assert.ok(z.current.r < 0.1 && z.dps >= 25);
  for (const a of sim.actors) stand(sim, a, z.current.x + (a.squad ? 20 + a.id : a.id), z.current.z);
  for (let i = 0; i < seconds(20) && !sim.rules.outcome!(sim); i++) run(sim, 1);
  assert.deepEqual(sim.rules.outcome!(sim), { winner: 0, reason: 'Last squad standing' });
  assert.ok(sim.metrics.zoneDeaths >= 3);
  assert.ok(sim.metrics.duration > 600 && sim.metrics.duration < TRIOS.hardCap);
});

test('nothing runs past the hard cap', () => {
  const sim = landed();
  sim.tick = seconds(TRIOS.hardCap) - 2;
  run(sim, 1);
  assert.equal(sim.rules.outcome!(sim), null);
  run(sim, 1);
  assert.deepEqual(sim.rules.outcome!(sim), { winner: null, reason: 'Time limit' });
});

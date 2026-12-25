/** Bot decisions: fights resolve, perception is honest, rescues happen, difficulty and cost. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { createBotDirector } from '../src/ai/director';
import type { Difficulty } from '../src/ai/director';
import { DT } from '../src/config/game';
import { SPECIALIST_IDS } from '../src/config/specialists';
import { distance, hdistance, vec, wrapAngle } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { testMap } from '../src/maps/testmap';
import type { ActorSpec, Loadout } from '../src/sim/actor';
import { eyePos } from '../src/sim/actor';
import { headPos } from '../src/sim/combat/hitbox';
import { downActor } from '../src/sim/combat/damage';
import { emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import { testRules, TEST_LOADOUT } from '../src/sim/modes/test';
import { Sim } from '../src/sim/sim';
import { newZone } from '../src/sim/zone';
import { Flag } from '../src/world/brush';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { aimAt, cpuMs } from './helpers';

type Director = ReturnType<typeof createBotDirector>;

function drive(
  sim: Sim, director: Director, limit: number, stop: () => boolean = () => false, onTick: (e: GameEvent[]) => void = () => {},
  player: (cmds: Map<number, Command>) => void = () => {},
): void {
  const cmds = new Map<number, Command>();
  for (let i = 0; i < Math.round(limit / DT); i++) {
    cmds.clear();
    director.think(sim, cmds);
    player(cmds);
    sim.step(cmds);
    onTick(sim.events);
    if (stop()) return;
  }
}

const START = { ground: 0.01 };
const at = (x: number, z: number): Vec3 => vec(x, START.ground, z);

function threes(zA: number, zB: number): Partial<ActorSpec>[] {
  const squad = (id: number, z: number, yaw: number): Partial<ActorSpec>[] =>
    SPECIALIST_IDS.map((specialist, i) => ({ squad: id, specialist, pos: at(-6 + i * 6, z), yaw }));
  return [...squad(0, zA, 0), ...squad(1, zB, Math.PI)];
}

/** Flat floor with whatever extra boxes a test needs. */
function yard(extra: (b: MapBuilder) => void): MapDef {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-30, -5, -30), max: vec(30, 20, 30) });
  b.box(-30, -1, -30, 30, 0, 30, 'concrete');
  extra(b);
  b.spawn('a', 0, 0.01, 10, 0);
  return b.build();
}

test('all-bot 3v3 fights end in eliminations within the time limit across seeds', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const sim = new Sim(testMap(), testRules(threes(32, -14)), seed);
    const director = createBotDirector({ difficulty: 'normal', seed });
    drive(sim, director, 150, () => sim.outSquads.size > 0);
    const downs = sim.actors.reduce((n, a) => n + a.stats.downs, 0);
    console.log(`  seed ${seed}: ${sim.time.toFixed(1)} s, downs ${downs}, revives ${sim.metrics.revives}, nav stalls ${director.navStats.stalls}`);
    assert.ok(sim.outSquads.size > 0, `seed ${seed}: nobody was eliminated in 150 s`);
  }
});

test('a bot learns nothing about an enemy sealed behind solid walls', () => {
  const map = yard((b) => {
    b.box(-3.2, 0, -13.2, 3.2, 3.5, -13, 'concrete');
    b.box(-3.2, 0, -7, 3.2, 3.5, -6.8, 'concrete');
    b.box(-3.2, 0, -13, -3, 3.5, -7, 'concrete');
    b.box(3, 0, -13, 3.2, 3.5, -7, 'concrete');
    b.box(-3.2, 3.5, -13.2, 3.2, 3.7, -6.8, 'concrete');
  });
  const sim = new Sim(map, testRules([{ squad: 0, pos: at(0, 8) }, { squad: 1, human: true, pos: at(0, -10) }]), 7);
  const director = createBotDirector({ difficulty: 'hard', seed: 7 });
  let seen = 0;
  drive(sim, director, 20, undefined, () => {
    seen += director.debug(0)!.sees.length;
  });
  assert.equal(seen, 0);
  assert.equal(sim.actors[0]!.stats.shots, 0);
});

test('a bot does not track or shoot an enemy once cover is between them', () => {
  const map = yard((b) => b.box(-2, 0, -5.2, 24, 4, -4.8, 'concrete'));
  const sim = new Sim(map, testRules([{ squad: 0, pos: at(0, 5) }, { squad: 1, human: true, pos: at(-6, -8) }]), 3);
  const director = createBotDirector({ difficulty: 'hard', seed: 3 });
  const [bot, enemy] = [sim.actors[0]!, sim.actors[1]!];
  enemy.health = 1e6;
  drive(sim, director, 6, () => bot.stats.shots > 0);
  assert.ok(bot.stats.shots > 0, 'the visible enemy was engaged');

  Object.assign(enemy.pos, at(14, -12));
  Object.assign(enemy.prevPos, enemy.pos);
  let ticks = 0;
  let shots = bot.stats.shots;
  let blockedShots = 0;
  drive(sim, director, 2, undefined, () => {
    const blocked = !sim.world.lineClear(eyePos(bot), headPos(enemy), Flag.Sight);
    if (++ticks > 6 && blocked) {
      const d = director.debug(0)!;
      assert.ok(!d.sees.includes(1), 'still "sees" a hidden enemy');
      if (d.target) assert.ok(distance(d.target, enemy.pos) > 3, 'watching the hidden position');
      blockedShots += bot.stats.shots - shots;
    }
    shots = bot.stats.shots;
  });
  assert.equal(blockedShots, 0);
});

test('a bot reaches and revives a downed human when it is safe', () => {
  // The thin wall at z = -5 is between them, so the bot has to path around it.
  const sim = new Sim(testMap(), testRules([
    { squad: 0, human: true, pos: at(30, -12) },
    { squad: 0, specialist: 'spool', pos: at(30, 14) },
  ]), 11);
  const director = createBotDirector({ difficulty: 'normal', seed: 11 });
  downActor(sim, sim.actors[0]!, null, 'latch');
  drive(sim, director, 25, () => sim.metrics.revives > 0 || sim.actors[0]!.life === 'out');
  console.log(`  revived after ${sim.time.toFixed(1)} s; bot: ${director.debug(1)!.reason}`);
  assert.equal(sim.metrics.revives, 1);
  assert.equal(sim.actors[0]!.life, 'alive');
  assert.ok(sim.time < 20);
});

/** A downed human in an enemy's sights, with or without a wall the rescuer can work from. */
function threatenedRescue(specialist: 'skiff' | 'spool', loadout: Loadout, map: MapDef) {
  const sim = new Sim(map, testRules([
    { squad: 0, human: true, pos: at(0, 0) },
    { squad: 0, specialist, pos: at(0, 12) },
    { squad: 1, human: true, pos: at(-22, 0), yaw: -Math.PI / 2 },
  ], loadout), 5);
  const director = createBotDirector({ difficulty: 'normal', seed: 5 });
  const ally = sim.actors[0]!;
  const enemy = sim.actors[2]!;
  enemy.health = 1e6;
  downActor(sim, ally, null, 'latch');
  // The downed player marks who shot them: that is how the rescuer learns of the threat.
  ally.yaw = Math.PI / 2;
  let marked = false;
  const mark = (cmds: Map<number, Command>): void => {
    if (!marked) cmds.set(0, { ...emptyCommand(), actions: [{ type: 'ping', kind: 'auto' }] });
    marked = true;
  };
  const tools: string[] = [];
  let exposedAtStart = false;
  drive(sim, director, 26, () => sim.metrics.revives > 0 || ally.life === 'out', (events) => {
    for (const e of events) {
      if (e.t === 'ability' && e.actor === 1) tools.push(e.name);
      if (e.t === 'throw' && e.actor === 1) tools.push(e.kind);
      if (e.t === 'reviveStart') exposedAtStart = sim.world.lineClear(eyePos(enemy), headPos(ally), Flag.Shot);
    }
  }, mark);
  return { tools, revived: sim.metrics.revives > 0, time: sim.time, exposedAtStart };
}

test('with an enemy holding a clear shot, a Spool tows the ally into cover before kneeling', () => {
  const wall = yard((b) => b.box(-4, 0, 4, -3, 3.5, 22, 'concrete'));
  const r = threatenedRescue('spool', { ...TEST_LOADOUT, frags: 0, clouds: 0 }, wall);
  console.log(`  tools: ${r.tools.join(', ') || 'none'}; revived=${r.revived} at ${r.time.toFixed(1)} s`);
  assert.ok(r.tools.length > 0, 'the tow was not used');
  assert.ok(r.revived);
  assert.equal(r.exposedAtStart, false, 'knelt in the open');
});

test('with no cover, the rescuer screens the ally with a cloud and still gets there', () => {
  const r = threatenedRescue('skiff', TEST_LOADOUT, yard(() => {}));
  console.log(`  tools: ${r.tools.join(', ') || 'none'}; revived=${r.revived} at ${r.time.toFixed(1)} s`);
  assert.ok(r.tools.includes('cloud'), 'no screening cloud');
  assert.ok(r.revived);
});

function firstShot(difficulty: Difficulty, seed: number): number {
  const sim = new Sim(testMap(), testRules([{ squad: 0, pos: at(-45, 30) }, { squad: 1, human: true, pos: at(-45, 10) }]), seed);
  const director = createBotDirector({ difficulty, seed });
  sim.actors[1]!.health = 1e6;
  drive(sim, director, 6, () => sim.actors[0]!.stats.shots > 0);
  return sim.time;
}

test('hard bots react faster than easy ones, with identical weapons and health', () => {
  const mean = (d: Difficulty): number => [1, 2, 3, 4, 5, 6, 7, 8].reduce((n, seed) => n + firstShot(d, seed), 0) / 8;
  const easy = mean('easy');
  const normal = mean('normal');
  const hard = mean('hard');
  console.log(`  first shot: easy ${easy.toFixed(2)} s, normal ${normal.toFixed(2)} s, hard ${hard.toFixed(2)} s`);
  assert.ok(hard < normal && normal < easy);
  assert.ok(easy - hard > 0.25);
});

/** Average milliseconds of processor time spent in think() per tick, and the p99 by the clock. */
function thinkCost(sim: Sim, seed: number, secondsRun: number): { mean: number; p99: number; bots: number } {
  const director = createBotDirector({ difficulty: 'normal', seed });
  const cmds = new Map<number, Command>();
  const samples: number[] = [];
  let cpu = 0;
  director.think(sim, cmds);
  sim.step(cmds);
  for (let i = 0; i < Math.round(secondsRun / DT); i++) {
    cmds.clear();
    const t0 = performance.now();
    const c0 = cpuMs();
    director.think(sim, cmds);
    cpu += cpuMs() - c0;
    samples.push(performance.now() - t0);
    sim.step(cmds);
  }
  samples.sort((a, b) => a - b);
  const mean = cpu / samples.length;
  return { mean, p99: samples[Math.floor(samples.length * 0.99)]!, bots: sim.actors.length };
}

test('think() stays cheap for 6 and 60 bots', () => {
  const small = thinkCost(new Sim(testMap(), testRules(threes(32, -14)), 21), 21, 30);
  const specs: Partial<ActorSpec>[] = [];
  for (let s = 0; s < 20; s++) {
    for (let i = 0; i < 3; i++) {
      specs.push({ squad: s, specialist: SPECIALIST_IDS[i], pos: at(-42 + (s % 5) * 21 + i * 1.5, -16 + Math.floor(s / 5) * 20) });
    }
  }
  const big = thinkCost(new Sim(testMap(), testRules(specs), 22), 22, 10);
  for (const r of [small, big]) {
    console.log(`  ${r.bots} bots: ${r.mean.toFixed(3)} ms of processor time/tick (p99 ${r.p99.toFixed(2)} ms by the clock), ${((r.mean / r.bots) * 1000).toFixed(0)} us per bot`);
  }
  assert.ok(small.mean < 3);
  assert.ok(big.mean < 16);
});

test('bots answer the player’s calls, follow them and turn down reckless ones', () => {
  const sim = new Sim(testMap(), testRules([
    { squad: 0, human: true, pos: at(-40, 34) },
    { squad: 0, specialist: 'spool', pos: at(-44, 37) },
    { squad: 0, specialist: 'gauge', pos: at(-36, 37) },
  ]), 9);
  const director = createBotDirector({ difficulty: 'normal', seed: 9 });
  const player = sim.actors[0]!;
  const call = (kind: 'hold' | 'push', target: Vec3): string[] => {
    aimAt(player, target);
    const answers: string[] = [];
    let sent = false;
    drive(sim, director, 9, undefined, (events) => {
      for (const e of events) if (e.t === 'ack') answers.push(e.text);
    }, (cmds) => {
      if (!sent) cmds.set(0, { ...emptyCommand(), actions: [{ type: 'ping', kind }] });
      sent = true;
    });
    return answers;
  };
  const spot = vec(-40, 0, 14);
  const held = call('hold', spot);
  console.log(`  hold: ${held.join(' | ')}`);
  assert.equal(held.filter((t) => t.startsWith('Holding')).length, 2);
  for (const bot of [sim.actors[1]!, sim.actors[2]!]) assert.ok(hdistance(bot.pos, spot) < 7, `${bot.name} did not go`);

  sim.zone = newZone({ x: -40, z: 30, r: 22 });
  const push = call('push', vec(-40, 0, -5));
  console.log(`  push into the salt: ${push.join(' | ')}`);
  assert.equal(push.filter((t) => t.startsWith('Salt')).length, 2);
  for (const bot of [sim.actors[1]!, sim.actors[2]!]) assert.ok(bot.pos.z > 6, `${bot.name} walked into the salt`);
});

test('a downed bot raises its guard toward the threat and asks for help', () => {
  const sim = new Sim(testMap(), testRules([
    { squad: 0, pos: at(-45, 20) },
    { squad: 0, human: true, pos: at(-45, 45) },
    { squad: 1, human: true, pos: at(-45, 4) },
  ]), 4);
  const director = createBotDirector({ difficulty: 'normal', seed: 4 });
  const bot = sim.actors[0]!;
  downActor(sim, bot, null, 'latch');
  drive(sim, director, 3);
  assert.equal(bot.down!.guardUp, true);
  assert.ok(Math.abs(wrapAngle(bot.yaw)) < 0.3, 'not facing the enemy to the north');
  assert.ok(sim.pings.some((p) => p.kind === 'revive' && p.author === 0), 'no call for help');
});

test('a bot jumps a trip thread it can see', () => {
  const sim = new Sim(testMap(), testRules([{ squad: 0, pos: at(-45, 30) }]), 2);
  sim.devices.push({
    id: 999, kind: 'thread', owner: 5, squad: 1, pos: vec(-50, 0.5, 22), end: vec(-10, 0.5, 22), dir: null,
    hp: 30, born: 0, until: 100, footprints: [],
  });
  const director = createBotDirector({ difficulty: 'normal', seed: 2 });
  let trips = 0;
  drive(sim, director, 6, undefined, (events) => {
    trips += events.filter((e) => e.t === 'trip').length;
  });
  assert.ok(sim.actors[0]!.pos.z < 20, 'never crossed the line');
  assert.equal(trips, 0);
});

test('full Breakwater skirmishes reach a result', async () => {
  const { createSkirmishRules } = await import('../src/sim/modes/skirmish');
  const { buildBreakwaterMap } = await import('../src/maps/breakwater');
  const map = buildBreakwaterMap();
  let decided = 0;
  const runs = [1, 2, 3, 4, 5, 6];
  for (const seed of runs) {
    const thirdParty = seed % 2 === 0;
    const sim = new Sim(map, createSkirmishRules({
      specialist: 'skiff', human: false, thirdParty, squads: 2, drill: false, round: 1, score: [0, 0, 0],
    }), seed);
    const director = createBotDirector({ difficulty: 'normal', seed });
    drive(sim, director, 125, () => !!sim.rules.outcome!(sim));
    const out = sim.rules.outcome!(sim);
    const sum = (k: 'downs' | 'shots' | 'hits'): number => sim.actors.reduce((n, a) => n + a.stats[k], 0);
    console.log(`  seed ${seed}${thirdParty ? ' +third' : ''}: ${sim.time.toFixed(0)} s, ${out?.reason} (squad ${out?.winner}), downs ${sum('downs')}, `
      + `revives ${sim.metrics.revives}, hits ${sum('hits')}/${sum('shots')}, stalls ${director.navStats.stalls}, falls ${director.navStats.unexpectedFalls}`);
    assert.ok(out, `seed ${seed}: no result`);
    if (out.winner !== null) decided++;
  }
  assert.ok(decided >= runs.length - 1, `only ${decided} of ${runs.length} rounds had a winner`);
});

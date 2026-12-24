/** A call to cover a place, made to the bot that is then left to watch it while the caller revives. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBotDirector } from '../src/ai/director';
import * as T from '../src/ai/tactics';
import { clone, hdistance, sub, vec, wrapAngle, yawFromDir } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { eyePos } from '../src/sim/actor';
import { downActor } from '../src/sim/combat/damage';
import { emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import { sightClear } from '../src/sim/combat/vision';
import { createSkirmishRules } from '../src/sim/modes/skirmish';
import { testRules } from '../src/sim/modes/test';
import { Sim } from '../src/sim/sim';
import { MapBuilder } from '../src/world/map';
import { aimAt, seconds } from './helpers';

test('in the drill, pinging the upper walkway gets the other teammate covering the walkway', () => {
  const map = buildBreakwaterMap();
  let atWalkway = 0;
  let elsewhere = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const sim = new Sim(map, createSkirmishRules({
      specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill: true, round: 1, score: [],
    }), seed);
    const director = createBotDirector({ difficulty: 'normal', seed });
    const [player, , mate] = sim.actors;
    const cmds = new Map<number, Command>();
    const step = (c?: Command): void => {
      cmds.clear();
      director.think(sim, cmds);
      if (c) cmds.set(player!.id, c);
      sim.step(cmds);
    };
    for (let i = 0; i < seconds(0.5); i++) step();
    aimAt(player!, vec(2, 4.1, -26.05));
    step({ ...emptyCommand(), actions: [{ type: 'ping', kind: 'auto' }] });
    const mark = sim.pings.find((p) => p.author === player!.id)!;
    assert.equal(mark.kind, 'route');
    const spot = vec(mark.pos.x, mark.pos.y + 1, mark.pos.z);
    const answers: string[] = [];
    let watched = false;
    for (let i = 0; i < seconds(8) && mate!.life === 'alive'; i++) {
      step();
      for (const e of sim.events) {
        if (e.t === 'ack' && e.actor === mate!.id) answers.push(e.text);
        if (e.t !== 'shot' || e.actor !== mate!.id) continue;
        const at = director.debug(mate!.id)!.target;
        if (at && at.y > 2.5 && at.z < -24) atWalkway++;
        else elsewhere++;
      }
      const off = Math.abs(wrapAngle(yawFromDir(sub(spot, eyePos(mate!))) - mate!.yaw));
      watched ||= off < 0.2 && sightClear(sim, eyePos(mate!), spot);
    }
    assert.ok(answers.some((t) => t === 'Covering upper walkway, you get Marlo'), `seed ${seed}: ${answers.join(' | ')}`);
    assert.ok(watched, `seed ${seed}: never turned to the walkway`);
  }
  assert.ok(atWalkway > elsewhere, `${atWalkway} shots at the walkway, ${elsewhere} elsewhere`);
});

test('a radial hold or defend stands when a wake toward the casualty appears; a plain mark lets it be taken', () => {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-60, -5, -60), max: vec(60, 20, 60) });
  b.box(-60, -1, -60, 60, 0, 60, 'concrete');
  b.spawn('a', 0, 0.01, 10, 0);
  const map = b.build();
  for (const kind of ['hold', 'defend', 'auto'] as const) {
    const sim = new Sim(map, testRules([
      { squad: 0, human: true, pos: vec(0, 0.01, 12) }, { squad: 0, pos: vec(0, 0.01, -16) }, { squad: 0, pos: vec(6, 0.01, 14) },
    ]), 5);
    const director = createBotDirector({ difficulty: 'normal', seed: 5 });
    const cmds = new Map<number, Command>();
    const step = (c?: Command): void => {
      cmds.clear();
      director.think(sim, cmds);
      if (c) cmds.set(0, c);
      sim.step(cmds);
    };
    const [player, ally, mate] = sim.actors;
    for (let i = 0; i < seconds(0.5); i++) step();
    downActor(sim, ally!, null, 'latch');
    for (let i = 0; i < seconds(0.3); i++) step();
    aimAt(player!, vec(24, 0, 12));
    step({ ...emptyCommand(), actions: [{ type: 'ping', kind }] });
    for (let i = 0; i < seconds(1.5); i++) step();
    assert.equal(director.debug(mate!.id)!.goal, 'order', kind);
    // A ribbon from beside the bot to the casualty, heard by the squad.
    const from = mate!.pos;
    sim.wakes.push({
      id: 900, creator: player!.id, squad: 0, points: [vec(from.x, 0, from.z), vec(2, 0, 0), vec(0, 0, -12)],
      born: sim.time, until: sim.time + 4, growing: false, length: 24, riders: [],
    });
    sim.emit({ t: 'wakeStart', wake: 900, creator: player!.id, pos: clone(from) });
    const goals = new Set<string>();
    for (let i = 0; i < seconds(1); i++) {
      step();
      goals.add(director.debug(mate!.id)!.goal);
    }
    assert.equal(goals.has('follow'), kind === 'auto', `${kind}: ${[...goals].join(' > ')}`);
  }
});

/**
 * A downed bot, a standing bot beside the player, and the player calling a mark `far` metres
 * behind themselves before walking `walk` (1 toward the casualty, -1 toward the mark, 0 not at all).
 */
function called(far: number, walk: -1 | 0 | 1): { said: string[]; up: number | null; back: number | null } {
  const b = new MapBuilder('field', 'Field', { min: vec(-150, -5, -150), max: vec(150, 20, 150) });
  b.box(-150, -1, -150, 150, 0, 150, 'concrete');
  b.spawn('a', 0, 0.01, 10, 0);
  const sim = new Sim(b.build(), testRules([
    { squad: 0, human: true, pos: vec(0, 0.01, 12) }, { squad: 0, pos: vec(0, 0.01, -16) }, { squad: 0, pos: vec(4, 0.01, 4) },
  ]), 5);
  const director = createBotDirector({ difficulty: 'normal', seed: 5 });
  const cmds = new Map<number, Command>();
  const step = (c?: Command): void => {
    cmds.clear();
    director.think(sim, cmds);
    if (c) cmds.set(0, c);
    sim.step(cmds);
  };
  const [player, ally, mate] = sim.actors;
  for (let i = 0; i < seconds(0.5); i++) step();
  downActor(sim, ally!, null, 'latch');
  for (let i = 0; i < seconds(0.3); i++) step();
  const mark = vec(0, 0.01, player!.pos.z + far);
  aimAt(player!, mark);
  step({ ...emptyCommand(), actions: [{ type: 'ping', kind: 'auto' }] });
  const said: string[] = [];
  let up: number | null = null;
  let back: number | null = null;
  const called = sim.time;
  for (let i = 0; i < seconds(26) && up === null; i++) {
    const target = walk > 0 ? ally!.pos : mark;
    const c = emptyCommand();
    c.dYaw = wrapAngle(yawFromDir(sub(target, player!.pos)) - player!.yaw);
    // A careful approach: never close enough to start the revive, never stopped for long.
    c.moveY = walk === 0 || hdistance(player!.pos, target) < 3 ? 0 : walk > 0 ? 0.3 : 1;
    step(c);
    for (const e of sim.events) {
      if (e.t === 'ack' && e.actor === mate!.id) said.push(e.text);
      if (e.t === 'ack' && e.text === "I'll get T1") back = sim.time - called;
      if (e.t === 'revived') up = sim.time - called;
    }
  }
  return { said, up, back };
}

test('a call far from a casualty is a call to move on, not to cover: the bot keeps the pickup', () => {
  const { said, up } = called(70, -1);
  assert.ok(said.includes('Reviving first'), said.join(' | '));
  assert.ok(!said.some((t) => t.startsWith('Covering')), said.join(' | '));
  assert.ok(up !== null && up < 9, `revived after ${up}`);
});

test('a bot takes the pickup back, and says so, when the player walks away from it', () => {
  const { said, up } = called(20, -1);
  assert.ok(said.some((t) => t.startsWith('Covering')), said.join(' | '));
  assert.ok(said.includes("I'll get T1"), said.join(' | '));
  assert.ok(up !== null && up < 10, `revived after ${up}`);
});

test('a bot keeps covering while the player is on the way, and not when they just stand there', () => {
  // Walking up to them without ever starting the revive: the bot steps in only near the deadline.
  const coming = called(20, 1);
  assert.ok(coming.said.some((t) => t.startsWith('Covering')), coming.said.join(' | '));
  assert.ok(coming.back === null || coming.back > 11, `taken back after ${coming.back}`);
  assert.ok(coming.up !== null, 'left to bleed out');
  // Standing still: a casualty crawling over does not count as the player coming for them.
  const standing = called(20, 0);
  assert.ok(standing.back !== null && standing.back < 12, `taken back after ${standing.back}`);
  assert.ok(standing.up !== null && standing.up < 20, `revived after ${standing.up}`);
});

test('a reviver goes round a teammate standing over the casualty', () => {
  const b = new MapBuilder('field', 'Field', { min: vec(-60, -5, -60), max: vec(60, 20, 60) });
  b.box(-60, -1, -60, 60, 0, 60, 'concrete');
  b.spawn('a', 0, 0.01, 10, 0);
  const map = b.build();
  // The bystander stands on the side the reviver comes from, just off the straight line.
  for (const off of [0, 0.4, -0.4]) {
    const sim = new Sim(map, testRules([
      { squad: 0, human: true, pos: vec(off, 0.01, 1.2) }, { squad: 0, pos: vec(0, 0.01, 0) }, { squad: 0, pos: vec(0.5, 0.01, 9) },
    ]), 5);
    const director = createBotDirector({ difficulty: 'normal', seed: 5 });
    const cmds = new Map<number, Command>();
    downActor(sim, sim.actors[1]!, null, 'latch');
    let up = false;
    for (let i = 0; i < seconds(9) && !up; i++) {
      cmds.clear();
      director.think(sim, cmds);
      cmds.set(0, emptyCommand());
      cmds.delete(1);
      sim.step(cmds);
      up = sim.actors[1]!.life === 'alive';
    }
    assert.ok(up, `bystander at ${off}: not revived, reviver ${hdistance(sim.actors[2]!.pos, sim.actors[1]!.pos).toFixed(2)} m away`);
  }
});

test('a firing spot for one place keeps out of the sight of a flanker when it can', () => {
  const b = new MapBuilder('flank', 'Flank', { min: vec(-40, -5, -40), max: vec(40, 20, 40) });
  b.box(-40, -1, -40, 40, 0, 40, 'concrete');
  // A screen to the west that hides the ground a few metres south of the start, not the start itself.
  b.box(-4.2, 0, 1, -3.8, 3, 8, 'concrete');
  b.spawn('a', 0, 0.01, 10, 0);
  const sim = new Sim(b.build(), testRules([{ squad: 0, pos: vec(0, 0.01, 0) }]), 5);
  const from = vec(0, 0.01, 0);
  const target = vec(0, 0.01, -20);
  const flanker = vec(-20, T.STAND_EYE, 0);
  assert.ok(T.canShoot(sim, flanker, T.up(from, 1.2)), 'the flanker must see the starting point');
  const spot = (seed: number, hide: Vec3[]): Vec3 =>
    T.firingSpot(sim, from, from, target, 20, { others: [], zone: null, rng: new Rng(seed), hide })!;
  for (let seed = 1; seed <= 8; seed++) {
    assert.ok(T.canShoot(sim, flanker, T.up(spot(seed, []), 1.2)), 'with nothing to hide from it stays put');
    const p = spot(seed, [flanker]);
    assert.ok(T.canShoot(sim, T.up(p, T.STAND_EYE), T.up(target, 1.35)), 'lost the shot it was chosen for');
    assert.ok(!T.canShoot(sim, flanker, T.up(p, 1.2)), `seed ${seed}: in the flanker's sight`);
  }
});

/**
 * Bots and wakes: a rival that chases you along yours, what it has to have seen of it first, and the
 * cases where a bot could ride one and says why it will not.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBotDirector } from '../src/ai/director';
import { buildNav } from '../src/ai/nav';
import { Steering } from '../src/ai/steering';
import { CLOUD, WAKE } from '../src/config/tuning';
import { clone, hdistance, vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { eyePos } from '../src/sim/actor';
import type { ActorSpec } from '../src/sim/actor';
import { downActor } from '../src/sim/combat/damage';
import { sightClear } from '../src/sim/combat/vision';
import { Btn, emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import type { GameEvent } from '../src/sim/events';
import { testRules } from '../src/sim/modes/test';
import { canStand } from '../src/sim/movement';
import { Sim } from '../src/sim/sim';
import { MapBuilder } from '../src/world/map';
import { seconds } from './helpers';

const at = (x: number, z: number): Vec3 => vec(x, 0.01, z);

function yard(specs: Partial<ActorSpec>[], seed: number): { sim: Sim; director: ReturnType<typeof createBotDirector> } {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-60, -5, -60), max: vec(60, 20, 60) });
  b.box(-60, -1, -60, 60, 0, 60, 'concrete');
  b.spawn('a', 0, 0.01, 10, 0);
  return { sim: new Sim(b.build(), testRules(specs), seed), director: createBotDirector({ difficulty: 'normal', seed }) };
}

interface Seen {
  goals: string[];
  reasons: string[];
  events: GameEvent[];
}

interface Scene {
  /** Seconds to run for. */
  span?: number;
  /** Changes to the scene before it starts. */
  setup?: (sim: Sim) => void;
  /** Called after every step. */
  each?: (sim: Sim, director: ReturnType<typeof createBotDirector>) => void;
}

/**
 * The player (actor 0) runs north, slides and jumps off the slide, which lays a wake, then runs on.
 * Records what bot `watch` was doing at every step.
 */
function slideJumpPast(seed: number, specs: Partial<ActorSpec>[], watch: number, scene: Scene = {}): Seen {
  const { sim, director } = yard(specs, seed);
  const me = sim.actors[0]!;
  scene.setup?.(sim);
  const seen: Seen = { goals: [], reasons: [], events: [] };
  let slid = false;
  let jumped = false;
  for (let i = 0; i < seconds(scene.span ?? 6.5); i++) {
    const cmds = new Map<number, Command>();
    director.think(sim, cmds);
    const c = emptyCommand();
    c.moveY = 1;
    const slide: boolean = !slid && sim.time >= 1.5;
    const jump: boolean = slid && !jumped && me.move.slideDist >= WAKE.armSlideDistance + 0.3 && canStand(sim, me);
    c.held = slid && !jumped ? Btn.Crouch : Btn.Sprint;
    c.held |= (slide ? Btn.Crouch : 0) | (jump ? Btn.Jump : 0);
    c.pressed = c.held & ~me.heldButtons;
    c.released = me.heldButtons & ~c.held;
    slid ||= slide;
    jumped ||= jump;
    cmds.set(me.id, c);
    sim.step(cmds);
    seen.events.push(...sim.events);
    const d = director.debug(watch)!;
    seen.goals.push(d.goal);
    seen.reasons.push(d.reason);
    scene.each?.(sim, director);
  }
  assert.ok(seen.events.some((e) => e.t === 'wakeStart' && e.creator === 0), 'the player left no wake');
  return seen;
}

const rode = (s: Seen, rider: number): boolean => s.events.some((e) => e.t === 'wakeRide' && e.rider === rider);

/** A rival behind the player's line, a few metres off it, looking the other way. */
const PAIR: Partial<ActorSpec>[] = [{ squad: 0, human: true, pos: at(0, 30) }, { squad: 1, pos: at(6, 34), yaw: Math.PI }];

test('a rival that hears your slide-jump turns, sees the wake and chases you along it', () => {
  for (const seed of [1, 2, 3, 4]) {
    const s = slideJumpPast(seed, PAIR, 1);
    const ride = s.events.find((e) => e.t === 'wakeRide' && e.rider === 1);
    assert.ok(ride && ride.t === 'wakeRide' && !ride.allied, `seed ${seed}: never rode it (${[...new Set(s.goals)].join(' > ')})`);
    const i = s.goals.indexOf('pursue');
    assert.ok(i >= 0, `seed ${seed}: rode it without meaning to`);
    assert.match(s.reasons[i]!, /chasing you along your wake/);
  }
});

test('a rival too hurt to chase says so and leaves your wake alone', () => {
  for (const seed of [1, 2, 3, 4]) {
    // Too hurt to chase, yet with nothing to patch up with, so it stays to watch.
    const s = slideJumpPast(seed, PAIR, 1, {
      setup: (sim) => Object.assign(sim.actors[1]!, { health: 50, shield: 0, items: { cell: 0, pack: 0, dressing: 0 } }),
    });
    assert.ok(s.reasons.some((r) => r.includes('not taking your wake: too hurt to chase')), `seed ${seed}: ${[...new Set(s.reasons)].join(' | ')}`);
    assert.ok(!s.goals.includes('pursue'), `seed ${seed}: chased anyway`);
    assert.ok(!rode(s, 1), `seed ${seed}: rode it`);
  }
});

/**
 * A rival a few metres off your line, held where it stands and facing your way, with or without a
 * wall between. What it decides is all that is looked at.
 */
function listener(seed: number, walled: boolean): { goals: string[]; heard: boolean } {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-60, -5, -60), max: vec(60, 20, 60) });
  b.box(-60, -1, -60, 60, 0, 60, 'concrete');
  // Tall, and long enough that the whole ribbon lies behind it from where the rival stands.
  if (walled) b.box(3, 0, -20, 3.6, 7, 22, 'concrete');
  b.spawn('a', 0, 0.01, 10, 0);
  const specs: Partial<ActorSpec>[] = [{ squad: 0, human: true, pos: at(0, 30) }, { squad: 1, pos: at(6, 21), yaw: Math.PI / 2 }];
  const sim = new Sim(b.build(), testRules(specs), seed);
  const director = createBotDirector({ difficulty: 'normal', seed });
  const me = sim.actors[0]!;
  const goals: string[] = [];
  let heard = false;
  let slid = false;
  let jumped = false;
  for (let i = 0; i < seconds(5); i++) {
    const cmds = new Map<number, Command>();
    director.think(sim, cmds);
    cmds.delete(1);
    const c = emptyCommand();
    c.moveY = 1;
    const slide: boolean = !slid && sim.time >= 1.5;
    const jump: boolean = slid && !jumped && me.move.slideDist >= WAKE.armSlideDistance + 0.3 && canStand(sim, me);
    c.held = slid && !jumped ? Btn.Crouch : Btn.Sprint;
    c.held |= (slide ? Btn.Crouch : 0) | (jump ? Btn.Jump : 0);
    c.pressed = c.held & ~me.heldButtons;
    c.released = me.heldButtons & ~c.held;
    slid ||= slide;
    jumped ||= jump;
    cmds.set(me.id, c);
    sim.step(cmds);
    const d = director.debug(1)!;
    goals.push(d.goal);
    heard ||= sim.wakes.length > 0 && (d.goal === 'engage' || d.goal === 'search');
  }
  return { goals, heard };
}

test('a rival that only hears your slide-jump through a wall cannot run along a wake it has not seen', () => {
  for (const seed of [1, 2, 3, 4]) {
    const open = listener(seed, false);
    assert.ok(open.goals.includes('pursue'), `seed ${seed}: with the wake in view (${[...new Set(open.goals)].join(' > ')})`);
    const walled = listener(seed, true);
    assert.ok(!walled.goals.includes('pursue'), `seed ${seed}: chased along a ribbon behind a wall`);
    assert.ok(walled.heard, `seed ${seed}: never heard it either (${[...new Set(walled.goals)].join(' > ')})`);
  }
});

test('a chasing rival heads only for the part of your ribbon it has seen, not on to where it ends', () => {
  // A cloud lies over the far half of the ribbon, so from behind only its start can be made out.
  const specs: Partial<ActorSpec>[] = [PAIR[0]!, { squad: 1, pos: at(6, 34), yaw: 0.2 }];
  let ran = 0;
  for (const seed of [1, 2, 3, 4]) {
    // Running north, "further along" is a smaller z.
    let ends = Infinity;
    let shown = Infinity;
    let headed = Infinity;
    slideJumpPast(seed, specs, 1, {
      span: 5,
      setup: (sim) => {
        sim.actors[0]!.health = 1e6;
        sim.clouds.push({ id: 900, pos: vec(0, 1, 8), radius: CLOUD.radius, born: 0, until: 60 });
      },
      each: (sim, director) => {
        const eye = eyePos(sim.actors[1]!);
        for (const p of sim.wakes.flatMap((w) => w.points)) {
          ends = Math.min(ends, p.z);
          if (sightClear(sim, eye, p)) shown = Math.min(shown, p.z);
        }
        const d = director.debug(1)!;
        if (d.goal === 'pursue') headed = Math.min(headed, d.path.at(-1)?.z ?? Infinity);
      },
    });
    assert.ok(shown - ends > 4, `seed ${seed}: none of the ribbon was hidden`);
    assert.ok(headed < Infinity, `seed ${seed}: never gave chase`);
    assert.ok(headed > shown - 0.5, `seed ${seed}: made for z ${headed.toFixed(1)}, having seen no further than ${shown.toFixed(1)}`);
    // Past the near end: it got on and was running the ribbon.
    if (headed < 15) ran++;
  }
  assert.ok(ran >= 2, 'never got as far as running the ribbon');
});

test('a rival\'s wake only draws a runner onto the part of it they have seen', () => {
  const { sim } = yard([{ squad: 0, pos: at(0.8, 0) }, { squad: 1, pos: at(20, 20) }], 3);
  const me = sim.actors[0]!;
  me.move.sprinting = true;
  // A ribbon running north (the way the runner is going), a step to the side.
  const points = Array.from({ length: 21 }, (_, i) => vec(0, 0, 4 - i * 0.6));
  sim.wakes.push({ id: 900, creator: 1, squad: 1, points, born: sim.time, until: sim.time + 4, growing: false, length: 12, riders: [] });
  const steering = new Steering(buildNav(sim.map), { stalls: 0, replans: 0, unexpectedFalls: 0 }, new Rng(1));
  const onto = (seen: number[]): number | null => {
    const cmd = emptyCommand();
    cmd.moveY = 1;
    const ribbons = new Map(seen.length ? [[900, { points: new Set(seen), head: Math.max(...seen), tail: Math.min(...seen) }]] : []);
    return steering.ride(sim, me, cmd, 0, { wakes: new Set([900]), lanes: new Set<number>(), ribbons }, []);
  };
  assert.equal(onto([]), null, 'only heard');
  assert.equal(onto([0, 1, 2]), null, 'only a stretch well behind the runner has been seen');
  assert.notEqual(onto(points.map((_, i) => i)), null, 'seen');
});

test('a rival will not run down your wake into a group waiting where it ends', () => {
  // Two of the player's squad stand in plain view where the ribbon will run out.
  const specs: Partial<ActorSpec>[] = [
    ...PAIR.slice(0, 1), { squad: 1, pos: at(6, 34), yaw: 0.2 },
    { squad: 0, human: true, pos: at(-2.5, 3) }, { squad: 0, human: true, pos: at(2.5, 3) },
  ];
  for (const seed of [1, 2, 3, 4]) {
    const s = slideJumpPast(seed, specs, 1);
    assert.ok(s.reasons.some((r) => /not taking your wake: \d of them wait where it ends/.test(r)), `seed ${seed}: ${[...new Set(s.reasons)].join(' | ')}`);
    assert.ok(!rode(s, 1), `seed ${seed}: rode into them`);
  }
});

test('a teammate will not take your wake to a casualty with someone waiting at its far end', () => {
  for (const waiting of [false, true]) {
    // The player, a downed teammate far off, the teammate who goes for them, and a rival who may
    // be standing beside the casualty.
    const { sim, director } = yard([
      { squad: 0, human: true, pos: at(0, 12) }, { squad: 0, pos: at(0, -16) }, { squad: 0, pos: at(6, 14) },
      { squad: 1, human: true, pos: waiting ? at(5, -13) : at(55, 55) },
    ], 5);
    const [player, ally, mate] = sim.actors;
    const cmds = new Map<number, Command>();
    const step = (): void => {
      cmds.clear();
      director.think(sim, cmds);
      sim.step(cmds);
    };
    for (let i = 0; i < seconds(0.5); i++) step();
    downActor(sim, ally!, null, 'latch');
    for (let i = 0; i < seconds(1); i++) step();
    assert.equal(director.debug(mate!.id)!.role, 'rescuer');
    // A ribbon from beside the bot to the casualty, heard by the squad.
    const from = mate!.pos;
    sim.wakes.push({
      id: 900, creator: player!.id, squad: 0, points: [vec(from.x, 0, from.z), vec(2, 0, 0), vec(0, 0, -12)],
      born: sim.time, until: sim.time + 4, growing: false, length: hdistance(from, at(0, -12)), riders: [],
    });
    sim.emit({ t: 'wakeStart', wake: 900, creator: player!.id, pos: clone(from) });
    const goals: string[] = [];
    const reasons: string[] = [];
    for (let i = 0; i < seconds(1.5); i++) {
      step();
      goals.push(director.debug(mate!.id)!.goal);
      reasons.push(director.debug(mate!.id)!.reason);
    }
    const refused = reasons.some((r) => r.includes('not taking your wake to T1: someone is waiting at the far end'));
    assert.equal(goals.includes('follow'), !waiting, `${waiting ? 'waiting' : 'clear'}: ${[...new Set(goals)].join(' > ')}`);
    assert.equal(refused, waiting, [...new Set(reasons)].join(' | '));
  }
});

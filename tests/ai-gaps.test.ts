/** Regression tests for the bot side of the spec audit: what bots see, say and do for the squad. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBotDirector } from '../src/ai/director';
import { buildNav } from '../src/ai/nav';
import { Perception } from '../src/ai/perception';
import { PROFILES } from '../src/ai/profile';
import { Steering } from '../src/ai/steering';
import { towSpot } from '../src/ai/tactics';
import { DropPlanner } from '../src/ai/trios/drop';
import { CLOUD } from '../src/config/tuning';
import { clamp, clone, hdir, hdistance, pitchFromDir, sub, vec, wrapAngle, yawFromDir } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { DT } from '../src/config/game';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { testMap } from '../src/maps/testmap';
import { towSight } from '../src/sim/abilities/preview';
import { applyDamage, downActor } from '../src/sim/combat/damage';
import { chestPos, headPos } from '../src/sim/combat/hitbox';
import { sightClear } from '../src/sim/combat/vision';
import { Btn, emptyCommand } from '../src/sim/commands';
import type { Command } from '../src/sim/commands';
import { eyePos } from '../src/sim/actor';
import { railDir, railLength } from '../src/sim/dive';
import type { GameEvent } from '../src/sim/events';
import { createSkirmishRules } from '../src/sim/modes/skirmish';
import { testRules, TEST_LOADOUT } from '../src/sim/modes/test';
import { createTriosRules } from '../src/sim/modes/trios';
import { canStand } from '../src/sim/movement';
import { Sim } from '../src/sim/sim';
import type { Actor, Device } from '../src/sim/types';
import { newZone } from '../src/sim/zone';
import { MapBuilder } from '../src/world/map';
import type { MapDef } from '../src/world/map';
import { aimAt, hspeed, run, seconds } from './helpers';

const at = (x: number, z: number, y = 0.01): Vec3 => vec(x, y, z);

/** Flat floor with whatever extra boxes a test needs. */
function yard(extra: (b: MapBuilder) => void = () => {}): MapDef {
  const b = new MapBuilder('yard', 'Yard', { min: vec(-60, -5, -60), max: vec(60, 20, 60) });
  b.box(-60, -1, -60, 60, 0, 60, 'concrete');
  extra(b);
  b.spawn('a', 0, 0.01, 10, 0);
  return b.build();
}

test('a downed head poking through a thin wall gives a bot nothing to see', () => {
  // A 10 cm screen at z = -5; the body lies behind it and the head reaches just past it.
  const map = yard((b) => b.box(-2, 0, -5.05, 2, 1.2, -4.95, 'concrete'));
  const sim = new Sim(map, testRules([{ squad: 0, pos: at(0, 2) }, { squad: 1, pos: at(0, -5.35), yaw: Math.PI }]), 5);
  const [bot, enemy] = [sim.actors[0]!, sim.actors[1]!];
  downActor(sim, enemy, bot.id, 'latch');
  assert.ok(headPos(enemy).z > -4.95, 'the head is on the near side of the screen');
  aimAt(bot, headPos(enemy));
  const senses = new Perception(PROFILES.hard, new Rng(1));
  senses.look(sim, bot);
  assert.equal(senses.contacts.get(enemy.id)?.visible ?? false, false, 'seen through the wall');

  // The same body in the open is seen.
  Object.assign(enemy.pos, at(0, -4));
  aimAt(bot, headPos(enemy));
  senses.look(sim, bot);
  assert.equal(senses.contacts.get(enemy.id)?.visible, true);
});

test('a bot with a Kiln drawn still leaves a wake for its squad', () => {
  const map = yard();
  const sim = new Sim(map, testRules([{ squad: 0, pos: at(0, 50) }], { ...TEST_LOADOUT, primary: 'kiln' }), 5);
  const me = sim.actors[0]!;
  const steering = new Steering(buildNav(map), { stalls: 0, replans: 0, unexpectedFalls: 0 }, new Rng(1));
  // Run up, then ask for a launch and let it drive the buttons.
  run(sim, seconds(2), () => ({ move: [0, 1], held: Btn.Sprint }));
  assert.ok(hspeed(me) > 6.5 && hspeed(me) < 7.2, `a Kiln sprint is slower than the others (${hspeed(me).toFixed(2)} m/s)`);
  steering.maybeLaunch(sim, me, me.yaw);
  assert.notEqual(steering.launchYaw, null, 'no launch was planned');
  let previous = 0;
  for (let i = 0; i < seconds(1.5) && !sim.wakes.length; i++) {
    const cmd = emptyCommand();
    cmd.moveY = 1;
    cmd.held = Btn.Sprint;
    steering.launch(sim, me, cmd, me.yaw);
    cmd.pressed |= cmd.held & ~previous;
    previous = cmd.held;
    sim.step(new Map([[me.id, cmd]]));
  }
  assert.equal(sim.wakes.length, 1, 'the slide-jump left no wake');
});

/** Step the sim with the director for up to `limit` seconds; `player` may add the human's command. */
function drive(
  sim: Sim, director: ReturnType<typeof createBotDirector>, limit: number, stop: () => boolean = () => false,
  player: (cmds: Map<number, Command>) => void = () => {}, after: () => void = () => {},
): void {
  const cmds = new Map<number, Command>();
  for (let i = 0; i < seconds(limit); i++) {
    cmds.clear();
    director.think(sim, cmds);
    player(cmds);
    sim.step(cmds);
    after();
    if (stop()) return;
  }
}

test('the developer view says what a bot was doing before, and since when', () => {
  // The enemy starts behind a screen, out of sight and silent.
  const map = yard((b) => b.box(-20, 0, 39, 20, 6, 40, 'concrete'));
  const sim = new Sim(map, testRules([{ squad: 0, pos: at(0, 20) }, { squad: 1, human: true, pos: at(0, 45) }]), 5);
  const director = createBotDirector({ difficulty: 'hard', seed: 5 });
  drive(sim, director, 1);
  const before = director.debug(0)!;
  assert.equal(before.previousGoal, null);
  assert.equal(before.goal, 'advance');
  assert.ok(before.changedAt <= 0.05, 'the first goal dates from the start');

  Object.assign(sim.actors[1]!.pos, at(0, 4));
  Object.assign(sim.actors[1]!.prevPos, at(0, 4));
  const moved = sim.time;
  drive(sim, director, 3, () => director.debug(0)!.goal === 'engage');
  const now = director.debug(0)!;
  assert.equal(now.goal, 'engage');
  assert.equal(now.previousGoal, 'advance');
  assert.ok(now.changedAt > moved && now.changedAt <= sim.time, `changed at ${now.changedAt}`);
  // Staying with a goal does not move the date.
  drive(sim, director, 0.5);
  if (director.debug(0)!.goal === 'engage') assert.equal(director.debug(0)!.changedAt, now.changedAt);
});

test('a second mark does not swallow the answers still owed to a call', () => {
  const sim = new Sim(testMap(), testRules([
    { squad: 0, human: true, pos: at(-40, 34) },
    { squad: 0, specialist: 'spool', pos: at(-44, 37) },
    { squad: 0, specialist: 'gauge', pos: at(-36, 37) },
  ]), 9);
  const director = createBotDirector({ difficulty: 'normal', seed: 9 });
  const player = sim.actors[0]!;
  aimAt(player, vec(-40, 0, 14));
  const answers: string[] = [];
  let marks = 0;
  // A request for ammunition is answered but, outside Trios, does not replace the standing call.
  const pings = new Map<number, 'hold' | 'ammo'>([[0, 'hold'], [seconds(0.5), 'ammo']]);
  let tick = 0;
  drive(sim, director, 4, undefined, (cmds) => {
    const kind = pings.get(tick++);
    if (kind) cmds.set(0, { ...emptyCommand(), actions: [{ type: 'ping', kind }] });
  }, () => {
    for (const e of sim.events) {
      if (e.t === 'ack') answers.push(e.text);
      else if (e.t === 'ping' && e.author === 0) marks++;
    }
  });
  assert.equal(marks, 2, 'both calls were made');
  assert.equal(answers.filter((t) => t.startsWith('Holding')).length, 2, answers.join(' | '));
});

test('a downed player is told who is coming and who is covering', () => {
  const sim = new Sim(testMap(), testRules([
    { squad: 0, human: true, pos: at(-40, 34) },
    { squad: 0, specialist: 'spool', pos: at(-45, 45) },
    { squad: 0, specialist: 'gauge', pos: at(-34, 47) },
  ]), 9);
  const director = createBotDirector({ difficulty: 'normal', seed: 9 });
  const player = sim.actors[0]!;
  drive(sim, director, 0.5);
  downActor(sim, player, null, 'latch');
  const said: { actor: number; text: string }[] = [];
  drive(sim, director, 8, undefined, () => {}, () => {
    for (const e of sim.events) if (e.t === 'ack') said.push({ actor: e.actor, text: e.text });
  });
  const coming = said.filter((s) => s.text === 'Coming to you');
  const covering = said.filter((s) => s.text === 'Covering the pickup');
  assert.equal(coming.length, 1, said.map((s) => s.text).join(' | '));
  assert.equal(covering.length, 1, said.map((s) => s.text).join(' | '));
  assert.notEqual(coming[0]!.actor, covering[0]!.actor);
});

/**
 * A plain human-like trigger finger: after a moment to react it turns, at a limited rate, onto the
 * nearest enemy it can see and fires. Before the rescue only somebody close is worth stopping for.
 * True while it has the command, which puts the route on hold.
 */
function gunner(sim: Sim, me: Actor, seed: number): (cmd: Command, rescued: boolean, midJump: boolean) => boolean {
  const rng = new Rng(seed * 7 + 3);
  let seen = -1;
  let since = 0;
  let errY = 0;
  let errP = 0;
  let errAt = 0;
  return (cmd, rescued, midJump) => {
    const eye = eyePos(me);
    let foe: Actor | null = null;
    let near = Infinity;
    for (const o of sim.actors) {
      if (o.squad === me.squad || o.life !== 'alive') continue;
      if (!sightClear(sim, eye, chestPos(o)) && !sightClear(sim, eye, headPos(o))) continue;
      const d = hdistance(me.pos, o.pos);
      if (d < near) [near, foe] = [d, o];
    }
    if (!foe) {
      seen = -1;
      return false;
    }
    if (foe.id !== seen) [seen, since] = [foe.id, sim.time];
    if (sim.time - since <= 0.35 || (!rescued && (near >= 10 || midJump))) return false;
    if (sim.time >= errAt) [errY, errP, errAt] = [rng.gaussian() * 0.025, rng.gaussian() * 0.015, sim.time + 0.2];
    const to = sub(chestPos(foe), eye);
    const yaw = yawFromDir(to) + errY;
    cmd.dYaw = clamp(wrapAngle(yaw - (me.yaw + me.recoilYaw * 0.6)), -5 * DT, 5 * DT);
    cmd.dPitch = clamp(pitchFromDir(to) + errP - (me.pitch + me.recoilPitch * 0.6), -5 * DT, 5 * DT);
    if (me.holstered) cmd.held |= Btn.Slot1;
    const gun = me.weapons[me.active];
    if (gun && gun.ammo === 0 && !me.reload) cmd.held |= Btn.Reload;
    if (Math.abs(wrapAngle(yaw - me.yaw)) < 0.04 && near < 40) cmd.held |= Btn.Ads;
    if (Math.abs(wrapAngle(yaw - (me.yaw + me.recoilYaw + cmd.dYaw))) < 0.05) cmd.held |= Btn.Fire;
    return true;
  };
}

/**
 * The drill's intended route, run by a scripted player: holster, sprint off the ramp head, slide
 * under the pipe, jump the gap (leaving a wake), revive the ally at the winch and hold beside it.
 * Given a `gunner` it also fights whoever it sees. Stops when the drill is decided.
 */
function runDrill(
  sim: Sim, director: ReturnType<typeof createBotDirector>, limit: number, onEvent: (e: GameEvent) => void,
  shoot?: ReturnType<typeof gunner>, onTick?: () => void,
): void {
  const [me, ally] = sim.actors as [Actor, Actor];
  let phase = 0;
  let slid = false;
  let jumped = false;
  const cmds = new Map<number, Command>();
  for (let i = 0; i < seconds(limit) && !sim.rules.outcome?.(sim); i++) {
    cmds.clear();
    director.think(sim, cmds);
    const cmd = emptyCommand();
    const face = (p: Vec3): void => void (cmd.dYaw = wrapAngle(yawFromDir(sub(p, me.pos)) - me.yaw));
    const head = vec(0, 2.4, 15);
    const beside = vec(ally.pos.x, 0, ally.pos.z + 1.2);
    if (me.life === 'downed') {
      cmd.held = Btn.Ads;
    } else if (shoot?.(cmd, phase === 5, phase === 2 && slid && me.pos.z > -10)) {
      // Aiming: the route waits.
    } else if (phase === 0) {
      cmd.held = Btn.Holster;
      phase = 1;
    } else if (phase === 1) {
      face(head);
      cmd.moveY = 1;
      if (hdistance(me.pos, head) < 0.6) phase = 2;
    } else if (phase === 2) {
      cmd.dYaw = wrapAngle(-me.yaw);
      cmd.moveY = 1;
      const slide: boolean = !slid && me.pos.z <= 3.5;
      const jump: boolean = slid && !jumped && me.pos.z <= -2.6 && canStand(sim, me);
      cmd.held = slid && !jumped ? Btn.Crouch : Btn.Sprint;
      cmd.held |= (slide ? Btn.Crouch : 0) | (jump ? Btn.Jump : 0);
      slid ||= slide;
      jumped ||= jump;
      if (me.pos.z <= -11) phase = 3;
    } else if (phase === 3) {
      face(beside);
      cmd.moveY = 1;
      if (hdistance(me.pos, beside) < 0.4) phase = 4;
    } else if (phase === 4) {
      face(ally.pos);
      cmd.held = Btn.Interact;
      if (ally.life !== 'downed') phase = 5;
    } else {
      const post = vec(1.5, 0, -14.5);
      face(post);
      if (hdistance(me.pos, post) > 0.8) cmd.moveY = 1;
    }
    cmd.pressed = cmd.held & ~me.heldButtons;
    cmd.released = me.heldButtons & ~cmd.held;
    if (me.life !== 'out') cmds.set(me.id, cmd);
    sim.step(cmds);
    for (const e of sim.events) onEvent(e);
    onTick?.();
  }
}

test('a player who shoots back in the drill usually lasts past the first rush, and often does not win', () => {
  // The start positions are all that sets how hard the drill is. Too near the winch and most players
  // are down before they have had a choice to make; too far and there is nothing to decide.
  const map = buildBreakwaterMap();
  const tries = 60;
  let lasted = 0;
  let won = 0;
  for (let seed = 1; seed <= tries; seed++) {
    const sim = new Sim(map, createSkirmishRules({
      specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill: true, round: 1, score: [],
    }), seed);
    const me = sim.actors[0]!;
    let at12: boolean | null = null;
    runDrill(sim, createBotDirector({ difficulty: 'normal', seed }), 90, () => {}, gunner(sim, me, seed), () => {
      if (at12 === null && sim.time >= 12) at12 = me.life === 'alive';
    });
    if (at12 ?? me.life === 'alive') lasted++;
    if (sim.rules.outcome?.(sim)?.winner === me.squad) won++;
  }
  assert.ok(lasted >= tries * 0.4 && lasted <= tries * 0.68, `alive at 12 s in ${lasted} of ${tries}`);
  assert.ok(won >= tries * 0.24 && won <= tries * 0.55, `won ${won} of ${tries}`);
});

test('in the drill the covering bot takes the wake the player leaves toward the winch', () => {
  const map = buildBreakwaterMap();
  const followed: boolean[] = [];
  let coveringShots = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const sim = new Sim(map, createSkirmishRules({
      specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill: true, round: 1, score: [],
    }), seed);
    const director = createBotDirector({ difficulty: 'normal', seed });
    // One rival stands in plain view across the deck, holding fire: something to stop and shoot at
    // instead of running. The others are out of it.
    const [watcher, ...others] = sim.actors.filter((a) => a.squad === 1);
    for (const o of others) o.life = 'out';
    watcher!.human = true;
    watcher!.health = 1e6;
    Object.assign(watcher!.pos, vec(-12, 3.21, -27.6));
    Object.assign(watcher!.prevPos, watcher!.pos);
    let wake = false;
    let rode = false;
    runDrill(sim, director, 9, (e) => {
      if (e.t === 'wakeStart' && e.creator === 0) wake = true;
      if (e.t === 'wakeRide' && e.rider === 2) rode = true;
      if (e.t === 'shot' && e.actor === 2 && director.debug(2)!.goal === 'follow') coveringShots++;
    });
    assert.ok(wake, `seed ${seed}: the scripted player left no wake`);
    followed.push(rode);
  }
  assert.ok(followed.filter(Boolean).length >= 5, `followed in ${followed.map(Number).join('')}`);
  // Going there does not mean running blind: it still shoots until the wake has hold of it.
  assert.ok(coveringShots > 0, 'never fired on the way');
});

/** A downed bot, a standing bot beside the player, and somewhere off to the side to call them to. */
function pickup(): { sim: Sim; director: ReturnType<typeof createBotDirector>; said: string[]; call: (kind: 'defend' | 'revive') => void } {
  const sim = new Sim(yard(), testRules([
    { squad: 0, human: true, pos: at(0, 12) },
    { squad: 0, pos: at(0, -8) },
    { squad: 0, pos: at(6, 14) },
  ]), 5);
  const director = createBotDirector({ difficulty: 'normal', seed: 5 });
  const player = sim.actors[0]!;
  drive(sim, director, 0.5);
  downActor(sim, sim.actors[1]!, null, 'latch');
  drive(sim, director, 0.3);
  const said: string[] = [];
  const call = (kind: 'defend' | 'revive'): void => {
    aimAt(player, vec(24, 0, 12));
    let sent = false;
    drive(sim, director, 2, undefined, (cmds) => {
      if (!sent) cmds.set(0, { ...emptyCommand(), actions: [{ type: 'ping', kind }] });
      sent = true;
    }, () => {
      for (const e of sim.events) if (e.t === 'ack' && e.actor === 2) said.push(e.text);
    });
  };
  return { sim, director, said, call };
}

test('a call to cover takes the pickup off a bot, which covers until the player cannot make it', () => {
  const { sim, director, said, call } = pickup();
  const ally = sim.actors[1]!;
  assert.equal(director.debug(2)!.goal, 'revive', 'the bot sets off for the casualty');
  call('defend');
  assert.ok(said.some((t) => /^Covering .*, you get T1$/.test(t)), said.join(' | '));
  assert.equal(director.debug(2)!.role, 'rescue cover');
  assert.equal(director.debug(2)!.goal, 'order');
  // The player dawdles: with time only for a bot that goes now, it takes the job back.
  ally.down!.bleed = 8;
  drive(sim, director, 1.5);
  assert.equal(director.debug(2)!.role, 'rescuer');
  assert.equal(director.debug(2)!.goal, 'revive');
});

test('asking for help gives the pickup back to the bot', () => {
  const { director, call } = pickup();
  call('defend');
  assert.equal(director.debug(2)!.role, 'rescue cover');
  call('revive');
  assert.equal(director.debug(2)!.role, 'rescuer');
});

test('a bot that must do the pickup says so instead of agreeing to hold elsewhere', () => {
  const { sim, director, said, call } = pickup();
  // Too little time left for the player to get there.
  sim.actors[1]!.down!.bleed = 7;
  call('defend');
  assert.ok(said.includes('Reviving first'), said.join(' | '));
  assert.ok(!said.some((t) => t.startsWith('Covering')), said.join(' | '));
  assert.ok(sim.actors[1]!.life === 'alive' || director.debug(2)!.goal === 'revive');
});

/** A Crosswind lane as the sim would lay it: on the ground from `from` to `to`. */
const lane = (squad: number, from: Vec3, to: Vec3): Device => ({
  id: 999, kind: 'gust', owner: 9, squad, pos: from, end: to, dir: hdir(from, to), hp: 1, born: 0, until: 60, footprints: [],
});

test('a bot moves over to ride a friendly Crosswind lane running its way', () => {
  const sim = new Sim(yard(), testRules([{ squad: 0, specialist: 'gauge', pos: at(0, 45) }]), 5);
  // Running for the circle takes it straight down x = 0; the lane lies beside that line.
  sim.zone = newZone({ x: 0, z: 0, r: 10 });
  sim.devices.push(lane(0, at(2, 36), at(2, 16)));
  const bot = sim.actors[0]!;
  let rode = 0;
  drive(sim, createBotDirector({ difficulty: 'normal', seed: 5 }), 6, undefined, () => {}, () => {
    if (bot.move.boost?.source === 'gust') rode++;
  });
  assert.ok(rode > seconds(0.5), `boosted for ${rode} ticks`);
});

test('the covering bot holds the way out of an enemy Crosswind lane', () => {
  const sim = new Sim(yard(), testRules([{ squad: 0, pos: at(0, 10) }, { squad: 0, pos: at(6, 12) }]), 5);
  const exit = at(0, -4);
  sim.devices.push(lane(1, at(0, -24), exit));
  const director = createBotDirector({ difficulty: 'normal', seed: 5 });
  drive(sim, director, 3);
  const cover = sim.actors[1]!;
  assert.equal(director.debug(1)!.goal, 'watch-lane');
  assert.ok(Math.abs(wrapAngle(yawFromDir(sub(exit, cover.pos)) - cover.yaw)) < 0.3, 'not looking at the exit');
  assert.notEqual(director.debug(0)!.goal, 'watch-lane', 'the mover is not tied down too');
});

/** A flat basin with six districts round the middle, for the drop. */
function dropMap(): MapDef {
  const b = new MapBuilder('ai-drop', 'Drop fixture', { min: vec(-90, -5, -90), max: vec(90, 60, 90) }, -4);
  b.box(-90, -1, -90, 90, 0, 90, 'concrete');
  for (let i = 0; i < 6; i++) {
    const x = Math.round(Math.cos((i * Math.PI) / 3) * 50);
    const z = Math.round(Math.sin((i * Math.PI) / 3) * 50);
    b.area(`D${i}`, x, 0, z, 16);
    for (let k = 0; k < 4; k++) b.loot(x + k * 2 - 3, 0, z, `D${i}`);
    b.crate(x, 0, z + 4, `D${i}`);
  }
  return b.build();
}
const DROP_MAP = dropMap();

/** Two all-bot squads on the rail, and each squad's leader's way of taking a turn. */
function onRail(seed: number) {
  const sim = new Sim(DROP_MAP, createTriosRules({ specialist: 'skiff', human: false, thirdParty: false, squads: 2, drill: false, round: 1, score: [] }), seed);
  const leader = (squad: number): Actor => sim.actors.find((a) => a.squad === squad)!;
  const rng = [new Rng(seed * 3 + 1), new Rng(seed * 3 + 2)];
  const turn = (planner: DropPlanner, squad: number): Command['actions'] => {
    const cmd = emptyCommand();
    const me = leader(squad);
    planner.ride(sim, me, sim.actors.filter((a) => a.squad === squad && a !== me), cmd, rng[squad]!);
    return cmd.actions;
  };
  return { sim, leader, turn };
}

test('a bot squad picks its drop without knowing where another squad means to go', () => {
  for (let seed = 1; seed <= 24; seed++) {
    const alone = onRail(seed).turn(new DropPlanner(), 1);
    const shared = new DropPlanner();
    const match = onRail(seed);
    match.turn(shared, 0);
    assert.deepEqual(match.turn(shared, 1), alone, `seed ${seed}`);
  }
});

test('a squad about to let go moves its mark when it sees others gliding there', () => {
  const { sim, leader, turn } = onRail(3);
  const planner = new DropPlanner();
  const [first] = turn(planner, 1);
  assert.ok(first?.type === 'markLanding');
  const district = DROP_MAP.areas.find((a) => hdistance(a.center, vec(first.x, 0, first.z)) < a.radius)!;
  // The other squad is already in the air over that district, in plain view.
  sim.actors.filter((a) => a.squad === 0).forEach((a, i) => {
    a.dive = { phase: 'fall', follow: false, target: null };
    Object.assign(a.pos, vec(district.center.x + i, 20, district.center.z));
    Object.assign(a.vel, vec(0, -8, 0));
  });
  // Carry the leader along the rail until the planner does something about it.
  const me = leader(1);
  const rail = sim.rail!;
  const d = railDir(rail);
  sim.time = 3;
  let second: Command['actions'] = [];
  for (let s = 0; s <= railLength(rail) && !second.length; s += 1) {
    Object.assign(me.pos, vec(rail.a.x + d.x * s, me.pos.y, rail.a.z + d.z * s));
    second = turn(planner, 1);
  }
  const moved = second[0]!;
  assert.equal(moved.type, 'markLanding', `did ${moved.type} where it had planned`);
  assert.ok(moved.type === 'markLanding' && hdistance(vec(moved.x, 0, moved.z), district.center) > district.radius);
});

test('a Trios squadmate closes up on a player who walked off once nothing threatens', () => {
  const rules = testRules([
    { squad: 0, human: true, pos: at(0, 30) },
    { squad: 0, pos: at(0, -10) },
    // Stands to be seen and no more; a second bot would shoot back.
    { squad: 1, human: true, pos: at(0, -38) },
  ], { ...TEST_LOADOUT, frags: 0, clouds: 0 });
  const sim = new Sim(yard(), { ...rules, id: 'trios' }, 5);
  const director = createBotDirector({ difficulty: 'normal', seed: 5 });
  const [player, bot, enemy] = sim.actors as [Actor, Actor, Actor];
  bot.yaw = 0;
  drive(sim, director, 2, () => director.debug(1)!.goal === 'engage');
  assert.equal(director.debug(1)!.goal, 'engage');
  // Gone from sight, and still remembered.
  Object.assign(enemy.pos, at(55, 55));
  Object.assign(enemy.prevPos, enemy.pos);
  const apart = hdistance(bot.pos, player.pos);
  drive(sim, director, 4);
  assert.equal(director.debug(1)!.goal, 'regroup');
  assert.ok(hdistance(bot.pos, player.pos) < apart - 3, `still ${hdistance(bot.pos, player.pos).toFixed(0)} m behind`);
});

test('a tow is lined up only from where the casualty can be seen, clouds included', () => {
  const sim = new Sim(yard(), testRules([{ squad: 0, pos: at(12, 0) }, { squad: 0, pos: at(0, 0) }]), 5);
  sim.clouds.push({ id: sim.id(), pos: at(5.5, 0, 1), radius: CLOUD.radius, born: 0, until: 60 });
  const ally = sim.actors[1]!;
  const spot = towSpot(sim, sim.actors[0]!.pos, ally.pos, []);
  assert.ok(spot, 'no spot at all');
  assert.ok(sightClear(sim, vec(spot.x, spot.y + 1.6, spot.z), chestPos(ally)), `chose ${spot.x.toFixed(1)}, ${spot.z.toFixed(1)}`);
});

test('a rigger screens a casualty without losing sight of them', () => {
  const sim = new Sim(yard(), testRules([
    { squad: 0, specialist: 'spool', pos: at(12, -11) },
    { squad: 0, pos: at(0, 0) },
    { squad: 1, human: true, pos: at(0, -24) },
  ], { ...TEST_LOADOUT, frags: 0 }), 5);
  const [rigger, ally, shooter] = sim.actors as [Actor, Actor, Actor];
  rigger.yaw = yawFromDir(sub(shooter.pos, rigger.pos));
  downActor(sim, ally, shooter.id, 'latch');
  const director = createBotDirector({ difficulty: 'normal', seed: 5 });
  // Keep the rigger under fire, so it screens before it does anything else.
  let next = 0;
  drive(sim, director, 6, () => sim.clouds.length > 0, () => {}, () => {
    rigger.health = 100;
    if (sim.time < next) return;
    next = sim.time + 1;
    applyDamage(sim, { victim: rigger.id, attacker: shooter.id, amount: 1, part: 'body', source: 'latch', from: clone(shooter.pos), pos: clone(rigger.pos) });
  });
  assert.equal(sim.clouds.length, 1, 'no screen was thrown');
  assert.ok(towSight(sim, rigger, ally), 'the screen hides the casualty from the rigger');
  assert.ok(!sightClear(sim, vec(shooter.pos.x, 1.6, shooter.pos.z), chestPos(ally)), 'the screen leaves the casualty in view of the shooter');
});

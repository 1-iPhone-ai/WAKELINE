/** Breakwater teammates of a player: calls they can carry out, and not leaving the player alone. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBotDirector } from '../src/ai/director';
import { hdistance, vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { Btn, emptyCommand } from '../src/sim/commands';
import type { Command, PingKind } from '../src/sim/commands';
import { createSkirmishRules } from '../src/sim/modes/skirmish';
import { Sim } from '../src/sim/sim';
import type { Actor } from '../src/sim/types';
import { aimAt, seconds } from './helpers';

const map = buildBreakwaterMap();

/** A round with a player and two teammates against three; `play` returns the acks heard. */
function round(seed: number, drill = false) {
  const sim = new Sim(map, createSkirmishRules({
    specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill, round: 1, score: [],
  }), seed);
  const director = createBotDirector({ difficulty: 'normal', seed });
  const player = sim.actors.find((a) => a.human)!;
  const mates = sim.actors.filter((a) => a.squad === player.squad && !a.human);
  const acks: { at: number; who: number; text: string }[] = [];
  const cmds = new Map<number, Command>();
  const step = (cmd?: Command): void => {
    cmds.clear();
    director.think(sim, cmds);
    cmds.set(player.id, cmd ?? emptyCommand());
    sim.step(cmds);
    for (const e of sim.events) if (e.t === 'ack' && e.squad === player.squad) acks.push({ at: sim.time, who: e.actor, text: e.text });
  };
  const run = (s: number): void => {
    for (let i = 0; i < seconds(s); i++) step();
  };
  const ping = (kind: PingKind): void => step({ ...emptyCommand(), actions: [{ type: 'ping', kind }] });
  return { sim, director, player, mates, acks, step, run, ping };
}

const move = (a: Actor, p: Vec3): void => {
  Object.assign(a.pos, p);
  Object.assign(a.prevPos, p);
  Object.assign(a.vel, vec(0, 0, 0));
};

test('a regroup is answered "On my way" from the start of a round, and in the drill', () => {
  for (const drill of [false, true]) {
    for (const seed of [1, 2, 3]) {
      const r = round(seed, drill);
      r.run(drill ? 0.5 : 8);
      r.ping('regroup');
      r.run(2);
      const up = r.mates.filter((m) => m.life === 'alive');
      assert.ok(up.length, 'someone to answer');
      const said = up.map((m) => r.acks.filter((a) => a.who === m.id).map((a) => a.text).join(' | '));
      // Whoever is picking somebody up (the drill starts with one down) finishes that first.
      for (const t of said) assert.match(t, /on my way|reviving first/i, `${drill ? 'drill ' : ''}seed ${seed}`);
      if (!drill) assert.ok(said.some((t) => /on my way/i.test(t)), `seed ${seed}: ${said.join(' / ')}`);
    }
  }
});

test('an accepted push is carried out at once, broken shield or not; a badly hurt mate says so instead', () => {
  const r = round(2);
  r.run(9);
  const [first, second] = r.mates as [Actor, Actor];
  first.shield = 0;
  second.shield = 30;
  second.health = 50;
  // Behind the player, out of any line of fire.
  aimAt(r.player, vec(r.player.pos.x + 12, 0, r.player.pos.z));
  r.ping('push');
  let followed = false;
  for (let i = 0; i < seconds(2.5); i++) {
    r.step();
    if (r.director.debug(first.id)?.goal === 'order') followed = true;
  }
  const said = (m: Actor): string => r.acks.filter((a) => a.who === m.id).map((a) => a.text).join(' | ');
  assert.match(said(first), /^Pushing up/);
  assert.ok(followed, `${first.name} is on ${r.director.debug(first.id)?.goal}`);
  assert.match(said(second), /^Hurt, need a second/);
});

test('a squad does not wait for a player who stays put: it says so and goes on', () => {
  const r = round(1);
  let lead = -1;
  for (let i = 0; i < seconds(25) && !r.acks.some((a) => a.text === 'Moving up'); i++) r.step();
  lead = r.acks.find((a) => a.text === 'Moving up')?.at ?? -1;
  assert.ok(lead > 9 && lead < 22, `"Moving up" at ${lead}`);
  r.run(8);
  const gaps = r.mates.filter((m) => m.life === 'alive').map((m) => hdistance(m.pos, r.player.pos));
  assert.ok(gaps.length && Math.max(...gaps) > 15, `teammates ${gaps.map((g) => g.toFixed(0)).join(', ')} m from the player`);
});

test('a squad called back stays for as long as the call runs', () => {
  const r = round(1);
  r.run(8);
  r.ping('regroup');
  // Past the point where a player who had said nothing would have been left.
  r.run(11);
  assert.ok(!r.acks.some((a) => a.text === 'Moving up'), r.acks.map((a) => a.text).join(' | '));
  for (const m of r.mates) assert.ok(hdistance(m.pos, r.player.pos) < 8, `${m.name} left`);
});

test('teammates come to a player who is in a fight rather than trading from far off', () => {
  const r = round(3);
  r.run(1);
  const { player, mates, sim } = r;
  const foe = sim.actors.find((a) => a.squad !== player.squad)!;
  // The player and one enemy face each other in the yard, the teammates still back at the spawn.
  move(player, vec(-4, 0.01, 0));
  move(foe, vec(8, 0.01, 0));
  for (const a of sim.actors) a.health = 1e6;
  for (const a of sim.actors) if (a.squad !== player.squad && a !== foe) a.life = 'out';
  const fire = (): Command => {
    aimAt(player, vec(foe.pos.x, foe.pos.y + 1.2, foe.pos.z));
    return { ...emptyCommand(), held: Btn.Fire, pressed: Btn.Fire };
  };
  for (let i = 0; i < seconds(11); i++) {
    player.ammo.light = 500;
    r.step(fire());
  }
  for (const m of mates) assert.ok(hdistance(m.pos, player.pos) < 16, `${m.name} is ${hdistance(m.pos, player.pos).toFixed(0)} m from the player`);
});

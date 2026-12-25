/** Spectating another squad, and the developer overlay's walk through every bot. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BotDebug } from '../src/app/contracts';
import { vec } from '../src/core/math';
import { botReport } from '../src/ui/hud/overlays';
import { botViewTarget, followBot, namedSquad, panelSquad, SPECTATE_LINGER } from '../src/ui/match-info';
import { makeSim } from './helpers';

/** Three squads of three; actor 0 is the local player. */
const field = () => makeSim(
  Array.from({ length: 9 }, (_, i) => ({ squad: Math.floor(i / 3), human: i === 0, pos: vec(i * 2 - 8, 0.01, 0) })),
);

const walk = (sim: ReturnType<typeof field>, delta: number, steps: number) => {
  const seen: (number | null)[] = [];
  let at: number | null = null;
  for (let i = 0; i < steps; i++) seen.push((at = botViewTarget(sim, at, delta)));
  return seen;
};

test('the developer view walks through every bot of every squad and back to your own eyes', () => {
  const sim = field();
  assert.deepEqual(walk(sim, 1, 10), [1, 2, 3, 4, 5, 6, 7, 8, null, 1]);
  assert.deepEqual(walk(sim, -1, 3), [8, 7, 6]);
  sim.actors[2]!.life = 'downed';
  sim.actors[3]!.life = 'out';
  assert.deepEqual(walk(sim, 1, 3), [1, 2, 4], 'a downed bot still counts, one that is out does not');
  for (const a of sim.actors) if (!a.human) a.appearance = 'target';
  assert.equal(botViewTarget(sim, null, 1), null, 'range targets are not bots');
});

test('the developer view lingers on a bot that falls, then moves to the next one', () => {
  const sim = field();
  sim.time = 10;
  assert.equal(followBot(sim, null), null, 'your own view is left alone');
  assert.equal(followBot(sim, 4), 4);
  sim.actors[4]!.life = 'out';
  sim.actors[4]!.outAt = sim.time;
  assert.equal(followBot(sim, 4), 4);
  sim.time += SPECTATE_LINGER;
  assert.equal(followBot(sim, 4), 5);
});

test('when the last bot in the list falls, the developer view goes round to the first, not to your own eyes', () => {
  const sim = field();
  sim.time = 10;
  sim.actors[8]!.life = 'out';
  sim.actors[8]!.outAt = sim.time - SPECTATE_LINGER;
  assert.equal(followBot(sim, 8), 1);
  // Your own view only once there is no bot left to watch.
  for (const a of sim.actors) {
    if (a.human) continue;
    a.life = 'out';
    a.outAt = sim.time - SPECTATE_LINGER;
  }
  assert.equal(followBot(sim, 8), null);
});

test('the squad panel marks a watched squad that is not yours', () => {
  const sim = field();
  assert.deepEqual(panelSquad(sim, sim.actors[2]!), { mine: true, style: panelSquad(sim, sim.actors[0]!).style });
  const other = panelSquad(sim, sim.actors[3]!);
  assert.equal(other.mine, false);
  assert.notEqual(other.style.color, panelSquad(sim, sim.actors[0]!).style.color);
  assert.notEqual(other.style.name, 'Your squad');
});

test('every squad of the largest match has a name of its own', () => {
  const names = (squads: number, mine: number) => Array.from({ length: squads }, (_, i) => namedSquad(i, mine).name);
  assert.deepEqual(names(6, 0), ['Your squad', 'Ember', 'Rose', 'Amber', 'Violet', 'Coral']);
  for (const mine of [0, 7, 19]) assert.equal(new Set(names(20, mine)).size, 20, `viewing as squad ${mine}`);
  assert.equal(namedSquad(9, 0).name, 'Ember 2');
  assert.equal(namedSquad(17, 0).name, 'Ember 3');
  assert.equal(namedSquad(9, 0).color, namedSquad(1, 0).color, 'the colours still come round again');
});

test('the developer panel says what the bot is doing, what it did before and when it changed', () => {
  const sim = field();
  sim.time = 20;
  const bot = sim.actors[3]!;
  const debug: BotDebug = {
    name: bot.name, goal: 'revive', role: 'rescuer', reason: 'mate is down',
    previousGoal: 'engage', changedAt: 16, path: [], target: null, sees: [],
  };
  const lines = botReport(sim, debug, 'kbm').split('\n');
  assert.equal(lines[0], `${bot.name} · ${panelSquad(sim, bot).style.name} [rescuer]`);
  assert.deepEqual(lines.slice(1, 4), ['goal: revive', 'was: engage, switched 4.0 s ago', 'why: mate is down']);
  assert.match(lines.at(-1)!, /^\[ \] /);
  assert.equal(botReport(sim, { ...debug, previousGoal: null }, 'kbm').split('\n')[2], 'no earlier goal, began 4.0 s ago');
  assert.match(botReport(sim, debug, 'dualsense'), /Watch bots, then L1 R1$/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableModes, MODE_DEFS } from '../src/app/modes';
import { Session } from '../src/app/session';
import { aimSlowFactor } from '../src/app/aim';
import { DT } from '../src/config/game';
import { emptyCommand } from '../src/sim/commands';
import { testMap } from '../src/maps/testmap';
import { testRules } from '../src/sim/modes/test';
import { Sim } from '../src/sim/sim';
import { eyePos } from '../src/sim/actor';
import { chestPos } from '../src/sim/combat/hitbox';
import { pitchFromDir, sub, yawFromDir } from '../src/core/math';
import { placement } from '../src/ui/match-info';

test('range session steps with a human command and reports no result', () => {
  const s = new Session({ mode: 'range', seed: 1, specialist: 'skiff', difficulty: 'normal', wakes: true, thirdParty: false, squads: 1, human: true });
  for (let i = 0; i < 2 / DT; i++) s.step(emptyCommand());
  assert.equal(s.playerId, 0);
  assert.equal(s.result, null);
  assert.ok(s.time > 1.9);
});

test('aim slowdown applies only to a visible enemy, never through solid cover', () => {
  // Thin ceramic wall at x=30, z=-5: one enemy behind it, one in the open beside it.
  const sim = new Sim(testMap(), testRules([
    { squad: 0, pos: { x: 30, y: 0.01, z: 5 }, yaw: 0 },
    { squad: 1, pos: { x: 30, y: 0.01, z: -9 } },
    { squad: 1, pos: { x: 24, y: 0.01, z: -9 } },
  ]), 1);
  const me = sim.actor(0)!;
  const look = (id: number) => {
    const d = sub(chestPos(sim.actor(id)!), eyePos(me));
    return aimSlowFactor(sim, 0, yawFromDir(d), pitchFromDir(d), 0.45);
  };
  assert.equal(look(1), 1);
  assert.ok(look(2) < 0.6);
});

test('round banner and score stay the player’s own while spectating an opponent', () => {
  const s = new Session({
    mode: 'skirmish', seed: 3, specialist: 'skiff', difficulty: 'normal', wakes: true,
    thirdParty: false, squads: 2, human: true,
  });
  for (const a of s.sim.actors) if (a.squad === 0) a.life = 'out';
  s.step(emptyCommand());
  const enemy = s.sim.actors.find((a) => a.squad === 1)!;
  const hud = s.hud(enemy.id);
  assert.equal(hud.banner, 'Round lost');
  assert.match(hud.headline!, /0–1/);
  assert.deepEqual(hud.lines, []);
});

test('the skirmish wake record adds up over every round and is reported', () => {
  const s = new Session({
    mode: 'skirmish', seed: 3, specialist: 'skiff', difficulty: 'normal', wakes: true,
    thirdParty: false, squads: 2, human: true,
  });
  /** Give this round some wake use, then let squad 0 take it. */
  const winRound = (created: number, allied: number, enemy: number, missed: number): void => {
    Object.assign(s.sim.metrics, { wakeCreated: created, wakeAlliedFollows: allied, wakeEnemyFollows: enemy, wakeMissedJumps: missed });
    for (const a of s.sim.actors) if (a.squad === 1) a.life = 'out';
    s.step(emptyCommand());
    assert.ok(s.outcome, 'round decided');
  };
  winRound(3, 2, 1, 1);
  while (s.outcome) s.step(emptyCommand()); // intermission, then a fresh sim
  assert.equal(s.sim.metrics.wakeCreated, 0);
  s.sim.metrics.wakeCreated = 1;
  assert.deepEqual(s.wakeRecord(), { created: 4, alliedFollows: 2, enemyFollows: 1, missedJumps: 1 }, 'mid-round');
  winRound(2, 1, 4, 2);
  assert.ok(s.result, 'match over');
  assert.deepEqual(s.wakeRecord(), { created: 5, alliedFollows: 3, enemyFollows: 5, missedJumps: 3 });
  const stats = new Map(s.summary()!.stats.map((x) => [x.label, x.value]));
  assert.equal(stats.get('Wakes'), '5');
  assert.equal(stats.get('Allied follows'), '3');
  assert.equal(stats.get('Enemy follows'), '5');
  assert.equal(stats.get('Missed wake jumps'), '3');
});

test('trios is registered as one round on one of two basins', () => {
  assert.ok(availableModes().includes('trios'));
  const def = MODE_DEFS.trios!;
  assert.deepEqual([def.roundsToWin, def.maxRounds], [1, 1]);
});

test('up to eight squads play the basin and nine or more the wide one, keeping one built', () => {
  const def = MODE_DEFS.trios!;
  const basin = def.map(6);
  assert.equal(basin.id, 'basin');
  // Navigation is baked once per map object, so matches on the same basin share it.
  for (const squads of [2, 3, 4, 6, 8, 0]) assert.equal(def.map(squads), basin, `${squads} squads`);
  const wide = def.map(9);
  assert.equal(wide.id, 'great-basin');
  assert.equal(wide.bounds.max.x - wide.bounds.min.x, 800);
  for (const squads of [12, 16, 20, 40]) assert.equal(def.map(squads), wide, `${squads} squads`);
  // Only the basin last asked for is kept, so the other one's graph can be freed.
  assert.notEqual(def.map(6), basin);
});

test('a session is played on the basin for its number of squads', () => {
  const at = (squads: number): Session => new Session({
    mode: 'trios', seed: 5, specialist: 'skiff', difficulty: 'normal', wakes: true, thirdParty: false, squads, human: true,
  });
  assert.equal(at(6).sim.map.id, 'basin');
  const big = at(12);
  assert.equal(big.sim.map.id, 'great-basin');
  assert.equal(big.sim.actors.length, 36);
});

test('trios placements: squads that fall together share a place, and a draw between others is a defeat', () => {
  const s = new Session({
    mode: 'trios', seed: 5, specialist: 'skiff', difficulty: 'normal', wakes: true, thirdParty: false, squads: 4, human: true,
  });
  const fall = (squads: number[]): void => {
    for (const a of s.sim.actors) if (squads.includes(a.squad)) a.life = 'out';
    s.step(emptyCommand());
  };
  fall([0]);
  assert.equal(s.result, null);
  fall([1, 2, 3]);
  assert.deepEqual(s.result, { winner: null, reason: 'Last squads fell together' });
  assert.deepEqual([...s.placements()].sort(), [[0, 4], [1, 1], [2, 1], [3, 1]]);
  const summary = s.summary()!;
  assert.equal(summary.outcome, 'loss');
  assert.equal(summary.title, 'Defeat');
  assert.match(summary.subtitle, /^Placed 4 of 4/);
  assert.deepEqual(placement(s.sim, 0), { place: 4, of: 4 });
  assert.equal(s.summary(3)!.outcome, 'draw');
});

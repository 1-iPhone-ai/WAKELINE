import assert from 'node:assert/strict';
import { test } from 'node:test';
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

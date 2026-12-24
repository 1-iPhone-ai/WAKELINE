import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS, WEAPON_IDS } from '../src/config/weapons';
import type { WeaponId } from '../src/config/weapons';
import { DT } from '../src/config/game';
import { MELEE, SQUAD } from '../src/config/tuning';
import type { Loadout } from '../src/sim/actor';
import { Btn } from '../src/sim/commands';
import { downActor } from '../src/sim/combat/damage';
import { chestPos, hitVolumes, rayActor } from '../src/sim/combat/hitbox';
import { addS, distance, flatForward, normalize, vec } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import type { Sim } from '../src/sim/sim';
import type { Actor, Device } from '../src/sim/types';
import { aimAt, makeSim, run, seconds } from './helpers';

/** A loadout for one test: one primary and nothing carried unless asked for. */
const kit = (primary: WeaponId, extra: Partial<Loadout> = {}): Loadout =>
  ({ primary, secondary: 'dart', cells: 0, packs: 0, dressings: 0, frags: 0, clouds: 0, ...extra });
/** Commands for one actor only; everyone else stands idle. */
const only = (who: Actor, ctl: { held?: number; pressed?: number; move?: [number, number] }) => (x: Actor) => (x === who ? ctl : null);

const IDEAL: Record<string, { hits: number; time: number }> = {
  latch: { hits: 12, time: 1.0 }, bristle: { hits: 16, time: 0.9375 }, bellows: { hits: 3, time: 1.2 },
  sounder: { hits: 5, time: 1.0 }, kiln: { hits: 10, time: 1.0 }, dart: { hits: 8, time: 1.0 },
};

test('ideal body hits and time from first hit to down match the table', () => {
  for (const id of WEAPON_IDS) {
    const loadout = { primary: id, secondary: 'dart' as const, cells: 0, packs: 0, dressings: 0, frags: 0, clouds: 0 };
    const sim = makeSim([{ squad: 0, pos: vec(0, 0.01, 10) }, { squad: 1, pos: vec(0, 0.01, 5) }], {}, loadout);
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    run(sim, seconds(1), () => ({ held: Btn.Ads }));
    let hits = 0;
    let first = -1;
    let down = -1;
    let prevShot = false;
    for (let i = 0; i < seconds(5) && down < 0; i++) {
      aimAt(a, chestPos(b));
      a.recoilPitch = a.recoilYaw = 0;
      // Automatic weapons hold the trigger; semi-automatic ones press fresh as soon as ready.
      const auto = WEAPONS[id].auto;
      const ready = sim.time + DT >= a.weapons[0]!.nextShotAt - 1e-6;
      const fire: boolean = auto || (ready && !prevShot);
      prevShot = !auto && fire;
      run(sim, 1, (x) => (x === a ? { held: Btn.Ads | (fire ? Btn.Fire : 0) } : null));
      const tickHits = sim.events.filter((e) => e.t === 'hit' && e.victim === b.id);
      if (tickHits.length) {
        if (first < 0) first = sim.time;
        hits += WEAPONS[id].pellets > 1 ? 1 : tickHits.length;
        // Counted as impacts: pellets left over from the blast that downs do no damage.
        const impacts = sim.events.filter((e) => e.t === 'impact' && e.mat === 'body').length;
        if (WEAPONS[id].pellets > 1) assert.equal(impacts, WEAPONS[id].pellets, `${id} every pellet lands`);
      }
      if (sim.events.some((e) => e.t === 'down' && e.victim === b.id)) down = sim.time;
    }
    assert.ok(down > 0, `${id} never downed`);
    assert.equal(hits, IDEAL[id]!.hits, `${id} hits`);
    assert.ok(Math.abs(down - first - IDEAL[id]!.time) <= DT + 1e-6, `${id} time ${(down - first).toFixed(4)}`);
  }
});

test('shield damage carries into health on the same shot', () => {
  const sim = makeSim([{ squad: 0 }, { squad: 1 }]);
  const b = sim.actors[1]!;
  b.shield = 5;
  sim.damage({ victim: 1, attacker: 0, amount: 39, source: 'sounder', part: 'body', pos: b.pos, from: null });
  run(sim, 1);
  assert.equal(b.shield, 0);
  assert.equal(b.health, 66);
  assert.ok(sim.events.some((e) => e.t === 'shieldBreak'));
});

test('a target behind solid cover takes no damage, at every stance', () => {
  for (const crouch of [false, true]) {
    const sim = makeSim([{ squad: 0, pos: vec(30, 0.01, 0) }, { squad: 1, pos: vec(30, 0.01, -8) }]);
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    run(sim, seconds(0.5), (x) => ({ held: crouch ? Btn.Crouch : 0 }));
    for (let i = 0; i < seconds(2); i++) {
      aimAt(a, chestPos(b));
      run(sim, 1, (x) => (x === a ? { held: Btn.Fire | (crouch ? Btn.Crouch : 0) } : { held: crouch ? Btn.Crouch : 0 }));
    }
    assert.equal(b.health + b.shield, 175, `crouch=${crouch}`);
  }
});

test('the muzzle path is checked: cover between muzzle and target intercepts', () => {
  // The eye clears a 1.5 m wall, the lower muzzle does not; a railing intercepts too.
  for (const [x, z, mat] of [[45, -4.0, 'concrete'], [36, -4.0, 'rail']] as const) {
    const sim = makeSim([{ squad: 0, pos: vec(x, 0.01, z) }, { squad: 1, pos: vec(x, 0.01, -12) }]);
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    const crouch = mat === 'rail' ? Btn.Crouch : 0;
    run(sim, seconds(0.5), (x) => (x === a ? { held: crouch } : null));
    let blocked = 0;
    for (let i = 0; i < 40; i++) {
      aimAt(a, chestPos(b));
      a.recoilPitch = a.recoilYaw = 0;
      run(sim, 1, (x) => (x === a ? { held: crouch | Btn.Fire } : null));
      blocked += sim.events.filter((e) => e.t === 'impact' && e.mat === mat).length;
    }
    assert.ok(blocked > 0, `${mat} should intercept rounds`);
    if (mat === 'concrete') assert.equal(b.health + b.shield, 175);
  }
});

test('cancelled reload moves no ammo; a completed one moves it exactly once', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  const w = a.weapons[0]!;
  w.ammo = 4;
  const reserve = a.ammo.light;
  run(sim, 1, () => ({ pressed: Btn.Reload }));
  run(sim, seconds(1), () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Melee }));
  run(sim, seconds(2), () => ({}));
  assert.equal(w.ammo, 4);
  assert.equal(a.ammo.light, reserve);
  run(sim, 1, () => ({ pressed: Btn.Reload }));
  run(sim, seconds(3), () => ({}));
  assert.equal(w.ammo, 24);
  assert.equal(a.ammo.light, reserve - 20);
});

test('rapid swapping does not bypass the pump cooldown or duplicate ammo', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  run(sim, 1, () => ({ pressed: Btn.Slot2 }));
  run(sim, seconds(0.6), () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  const next = a.weapons[1]!.nextShotAt;
  run(sim, 1, () => ({ pressed: Btn.Slot1 }));
  run(sim, 1, () => ({ pressed: Btn.Slot2 }));
  run(sim, 2, () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  assert.equal(a.weapons[1]!.ammo, 4, 'no second blast before the pump is ready');
  assert.ok(a.weapons[1]!.nextShotAt === next);
});

test('a held trigger repeats only on automatic weapons', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  run(sim, 1, () => ({ pressed: Btn.Slot2 }));
  run(sim, seconds(0.6), () => ({}));
  run(sim, seconds(2), () => ({ held: Btn.Fire }));
  assert.equal(a.weapons[1]!.ammo, 4);
});

test('the fire latch needs a release before firing again', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  a.fireLatch = true;
  a.heldButtons = Btn.Fire;
  run(sim, seconds(1), () => ({ held: Btn.Fire }));
  assert.equal(a.weapons[0]!.ammo, 24);
  run(sim, 2, () => ({}));
  run(sim, 2, () => ({ held: Btn.Fire }));
  assert.ok(a.weapons[0]!.ammo < 24);
});

test('consumables apply and spend together on the final tick; firing interrupts', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  a.shield = 10;
  run(sim, 1, () => ({ pressed: Btn.Heal }));
  assert.equal(a.heal?.kind, 'pack');
  const end = a.heal!.end;
  while (sim.time + DT < end - 1e-6) run(sim, 1, () => ({}));
  assert.equal(a.shield, 10);
  assert.equal(a.items.pack, 1);
  run(sim, 1, () => ({}));
  assert.equal(a.shield, a.maxShield);
  assert.equal(a.items.pack, 0);
  a.shield = 10;
  run(sim, 1, () => ({ pressed: Btn.Heal }));
  run(sim, seconds(1), () => ({}));
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  run(sim, seconds(3), () => ({}));
  assert.equal(a.shield, 10);
  assert.equal(a.items.cell, 3, 'no cell spent on a cancelled use');
});

/** True when the point is inside the head sphere or the body capsule, grown by `slack`. */
function inside(a: Actor, p: Vec3, slack: number): boolean {
  const { head, body } = hitVolumes(a);
  const y = Math.min(body.y1, Math.max(body.y0, p.y));
  return distance(p, vec(head.x, head.y, head.z)) <= head.r + slack || distance(p, vec(body.x, y, body.z)) <= body.r + slack;
}

const STANCES: [string, (a: Actor) => void][] = [
  ['standing', () => {}],
  ['crouched', (a) => { a.move.crouched = true; }],
  ['downed', (a) => { a.life = 'downed'; }],
];

test('a ray never hits a body behind its origin, from any side, range or height', () => {
  for (const [stance, pose] of STANCES) {
    const sim = makeSim([{ squad: 0, pos: vec(0, 0, 0), yaw: 0.7 }]);
    const a = sim.actors[0]!;
    pose(a);
    for (let i = 0; i < 16; i++) {
      const away = flatForward((i * Math.PI) / 8);
      for (const dist of [0.7, 0.9, 1.2, 1.6, 2.5]) {
        for (const y of [0.3, 0.55, 0.82, 1.46]) {
          for (const climb of [-0.3, 0, 0.3]) {
            const got = rayActor(vec(away.x * dist, y, away.z * dist), normalize(vec(away.x, climb, away.z)), 50, a);
            assert.equal(got, null, `${stance}, bearing ${i}, ${dist} m, height ${y}, climb ${climb}`);
          }
        }
      }
    }
  }
});

test('every reported ray hit lies on the body, and no ray passes through it unreported', () => {
  let seed = 1;
  const rand = (lo: number, hi: number): number => {
    seed = (seed * 48271) % 2147483647;
    return lo + (seed / 2147483647) * (hi - lo);
  };
  for (const [stance, pose] of STANCES) {
    const sim = makeSim([{ squad: 0, pos: vec(0, 0, 0), yaw: 2.1 }]);
    const a = sim.actors[0]!;
    pose(a);
    let hits = 0;
    for (let i = 0; i < 1500; i++) {
      const o = vec(rand(-1.5, 1.5), rand(-0.2, 2.2), rand(-1.5, 1.5));
      // Half the rays head roughly at the body, half roughly away from it.
      const at = normalize(vec(rand(-0.6, 0.6) - o.x, rand(0, 1.8) - o.y, rand(-0.6, 0.6) - o.z));
      const dir = i % 2 ? at : vec(-at.x, -at.y, -at.z);
      const got = rayActor(o, dir, 10, a);
      if (got) {
        hits++;
        assert.ok(got.t >= 0 && inside(a, addS(o, dir, got.t), 1e-6), `${stance} ray ${i}: hit reported off the body`);
      } else {
        for (let t = 0; t < 4; t += 0.02) assert.ok(!inside(a, addS(o, dir, t), -0.02), `${stance} ray ${i}: passed through`);
      }
    }
    assert.ok(hits > 150, `${stance}: only ${hits} rays connected`);
  }
});

test('shots never reach an enemy behind the shooter, at any angle or range, or through a wall', () => {
  // A crouched shooter's gun is at the height of a standing enemy's chest.
  const left = (from: Vec3, yaw: number, enemy: Vec3, weapon: WeaponId): number => {
    const sim = makeSim([{ squad: 0, pos: from, yaw }, { squad: 1, pos: enemy }], {}, kit(weapon));
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    run(sim, seconds(1), only(a, { held: Btn.Crouch }));
    run(sim, 1, only(a, { held: Btn.Crouch | Btn.Fire }));
    run(sim, seconds(0.3), only(a, { held: Btn.Crouch }));
    assert.equal(a.stats.shots, 1);
    return b.health + b.shield;
  };
  const at = vec(0, 0.01, 10);
  for (const weapon of ['sounder', 'bellows', 'latch'] as const) {
    for (const dist of [0.65, 0.9, 1.3, 1.8]) {
      for (const turn of [-1.2, -0.2, 0, 0.2, 1.2]) {
        const behind = addS(at, flatForward(0.4 + Math.PI + turn), dist);
        assert.equal(left(at, 0.4, behind, weapon), 175, `${weapon}, ${dist} m, ${turn} rad off straight back`);
      }
    }
  }
  // Back to the 10 cm wall (z -5.05 to -4.95) with the enemy on its far side.
  assert.equal(left(vec(30, 0.01, -4.55), Math.PI, vec(30, 0.01, -5.45), 'sounder'), 175, 'through the wall');
  // At arm's length in front the same shot still lands.
  assert.ok(left(at, 0, vec(0, 0.01, 9.35), 'sounder') < 175, 'point blank ahead');
});

test('a downed head poking past a thin wall cannot be shot from the other side', () => {
  const hurt = (downedAt: Vec3, from: Vec3, aimOffset: number): boolean => {
    const sim = makeSim(
      [{ squad: 0, pos: from }, { squad: 1, pos: downedAt, yaw: Math.PI }, { squad: 1, pos: vec(-30, 0.01, 35) }],
      {}, kit('sounder'),
    );
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    downActor(sim, b, 0, 'sounder');
    run(sim, seconds(1), only(a, { held: Btn.Ads }));
    const { head } = hitVolumes(b);
    aimAt(a, vec(head.x, head.y, head.z + aimOffset));
    a.recoilPitch = a.recoilYaw = 0;
    run(sim, 1, only(a, { held: Btn.Ads | Btn.Fire }));
    run(sim, seconds(0.2), only(a, { held: Btn.Ads }));
    return b.life !== 'downed' || b.down!.health < SQUAD.downedHealth;
  };
  // Touching the wall, head toward it: the head's centre is on the far face.
  const against = vec(30, 0.01, -5.4);
  assert.equal(hurt(against, vec(30, 0.01, -3), 0.1), false, 'through the wall');
  assert.equal(hurt(against, vec(30, 0.01, -8), -0.1), true, 'from their own side');
  assert.equal(hurt(vec(0, 0.01, 4), vec(0, 0.01, 7), 0.1), true, 'in the open');
});

test('one click while sprinting breaks the sprint and fires exactly one round, on every weapon', () => {
  const move: [number, number] = [0, 1];
  const sprint = { held: Btn.Sprint, move };
  const click = { held: Btn.Sprint | Btn.Fire, move };
  for (const id of WEAPON_IDS) {
    const sim = makeSim([{ squad: 0, pos: vec(0, 0.01, 28) }], {}, kit(id));
    const a = sim.actors[0]!;
    let shots = 0;
    for (const ticks of [1, 6]) {
      run(sim, seconds(0.8), () => sprint);
      assert.ok(a.move.sprinting, `${id} sprinting`);
      run(sim, ticks, () => click);
      run(sim, seconds(0.8), () => sprint);
      assert.equal(a.stats.shots, ++shots, `${id}, ${ticks}-tick click`);
    }
    run(sim, seconds(0.5), () => click);
    if (WEAPONS[id].auto) assert.ok(a.stats.shots > shots + 1, `${id} held trigger keeps firing`);
    else assert.equal(a.stats.shots, shots + 1, `${id} held trigger fires once`);
  }
});

test('a click still waiting out the sprint is forgotten if you do something else instead', () => {
  const move: [number, number] = [0, 1];
  for (const other of [Btn.Holster, Btn.Slot2, Btn.Reload, Btn.Heal]) {
    const sim = makeSim([{ squad: 0, pos: vec(0, 0.01, 28) }], {}, kit('kiln', { cells: 1 }));
    const a = sim.actors[0]!;
    a.weapons[0]!.ammo -= 5;
    a.shield = 10;
    run(sim, seconds(0.8), () => ({ held: Btn.Sprint, move }));
    run(sim, 1, () => ({ held: Btn.Sprint | Btn.Fire, move }));
    run(sim, 1, () => ({ pressed: other }));
    run(sim, seconds(2), () => ({}));
    assert.equal(a.stats.shots, 0, `button ${other}`);
    if (other === Btn.Holster) assert.ok(a.holstered, 'stays holstered');
  }
});

test('the blast that downs a player does not also finish them', () => {
  for (const health of [18, 25, 32, 60]) {
    const sim = makeSim(
      [{ squad: 0, pos: vec(0, 0.01, 10) }, { squad: 1, pos: vec(0, 0.01, 7) }, { squad: 1, pos: vec(-30, 0.01, 35) }],
      {}, kit('bellows'),
    );
    const [a, b] = [sim.actors[0]!, sim.actors[1]!];
    b.shield = 0;
    b.health = health;
    const blast = (): void => {
      run(sim, seconds(1), only(a, { held: Btn.Ads }));
      aimAt(a, chestPos(b));
      a.recoilPitch = a.recoilYaw = 0;
      run(sim, 1, only(a, { held: Btn.Ads | Btn.Fire }));
      run(sim, seconds(0.2), only(a, { held: Btn.Ads }));
    };
    blast();
    assert.equal(b.life, 'downed', `${health} hp`);
    assert.equal(b.down!.health, SQUAD.downedHealth, `${health} hp`);
    blast();
    assert.ok(b.life !== 'downed' || b.down!.health < SQUAD.downedHealth, 'the next blast counts');
  }
});

/** A gadget belonging to squad `squad`, placed directly. */
function gadget(sim: Sim, kind: Device['kind'], squad: number, pos: Vec3): Device {
  const lane = kind === 'gust';
  const d: Device = {
    id: sim.id(), kind, owner: 9, squad, pos, end: lane ? addS(pos, vec(0, 0, -1), 8) : null, dir: lane ? vec(0, 0, -1) : null,
    hp: 100, born: sim.time, until: sim.time + 60, footprints: [],
  };
  sim.devices.push(d);
  return d;
}

test('a melee swing reaches a gadget only in front of you, with nothing solid between', () => {
  const dealt = (from: Vec3, at: Vec3, kind: Device['kind'] = 'spindle'): number => {
    const sim = makeSim([{ squad: 0, pos: from }]);
    const d = gadget(sim, kind, 1, at);
    run(sim, 5);
    run(sim, 1, () => ({ pressed: Btn.Melee }));
    run(sim, seconds(0.4));
    return 100 - d.hp;
  };
  const open = vec(0, 0.01, 10); // facing -z
  assert.equal(dealt(open, vec(0, 0.5, 8.6)), MELEE.damage, 'in front');
  assert.equal(dealt(open, vec(0, 0, 8.6), 'gust'), MELEE.damage, 'a lane origin on the floor');
  assert.equal(dealt(open, vec(0.1, 0.25, 10.2), 'sensor'), MELEE.damage, 'at your feet');
  assert.equal(dealt(open, vec(0, 0.5, 11.4)), 0, 'behind you');
  assert.equal(dealt(vec(30, 0.01, -4.5), vec(30, 0.5, -5.5)), 0, 'behind a wall');
  assert.equal(dealt(vec(30, 0.01, -5.5), vec(30, 0.5, -4.5)), 0, 'behind a wall and behind you');
});

test('a frag spares its own squad\'s gadgets, as bullets and melee do', () => {
  for (const [thrownBy, left] of [[0, 100], [1, 0]] as const) {
    const sim = makeSim([{ squad: 0, pos: vec(0, 0.01, 30) }]);
    const d = gadget(sim, 'spindle', 0, vec(0, 0.5, 10));
    sim.throwables.push({ id: sim.id(), kind: 'frag', owner: 9, squad: thrownBy, pos: vec(0, 0.1, 11), vel: vec(), fuseAt: sim.time, resting: true });
    run(sim, 2);
    assert.equal(d.hp, left, `frag from squad ${thrownBy}`);
  }
});

test('a canister thrown from right against a thin wall stays on the thrower\'s side', () => {
  for (const kind of ['frag', 'cloud'] as const) {
    for (const gap of [0.36, 0.42, 0.5, 0.6]) {
      for (const pitch of [-0.4, 0, 0.4]) {
        const sim = makeSim([{ squad: 0, pos: vec(30, 0.01, -4.95 + gap) }], {}, kit('sounder', { frags: 1, clouds: 1 }));
        const a = sim.actors[0]!;
        a.throwable = kind;
        run(sim, 2);
        a.pitch = pitch;
        run(sim, 1, () => ({ pressed: Btn.Throw }));
        run(sim, 1, () => ({ pressed: Btn.Fire }));
        let flew = false;
        for (let i = 0; i < seconds(3); i++) {
          run(sim, 1);
          for (const t of sim.throwables) {
            flew = true;
            assert.ok(t.pos.z > -4.95, `${kind} from ${gap} m at pitch ${pitch} reached z ${t.pos.z.toFixed(2)}`);
          }
        }
        assert.ok(flew);
      }
    }
  }
});

test('any new request to sprint interrupts a consumable, whichever input comes first', () => {
  const move: [number, number] = [0, 1];
  const hurt = (): { sim: Sim; a: Actor } => {
    const sim = makeSim([{ squad: 0 }]);
    const a = sim.actors[0]!;
    a.shield = 10;
    return { sim, a };
  };
  let { sim, a } = hurt();
  run(sim, 1, () => ({ pressed: Btn.Heal }));
  run(sim, 5, () => ({ held: Btn.Sprint }));
  assert.ok(a.heal, 'holding Sprint while standing still is not sprinting');
  run(sim, 2, () => ({ held: Btn.Sprint, move }));
  assert.equal(a.heal, null, 'Sprint, then forward');

  ({ sim, a } = hurt());
  run(sim, 1, () => ({ pressed: Btn.Heal }));
  run(sim, 5, () => ({ move }));
  assert.ok(a.heal);
  run(sim, 2, () => ({ held: Btn.Sprint, move }));
  assert.equal(a.heal, null, 'forward, then Sprint');

  ({ sim, a } = hurt());
  run(sim, seconds(0.5), () => ({ held: Btn.Sprint, move }));
  run(sim, 1, () => ({ held: Btn.Sprint, pressed: Btn.Heal, move }));
  run(sim, seconds(0.5), () => ({ held: Btn.Sprint, move }));
  assert.ok(a.heal, 'buttons already down when the use starts do not cancel it');
  run(sim, 2, () => ({ held: Btn.Sprint }));
  run(sim, 2, () => ({ held: Btn.Sprint, move }));
  assert.equal(a.heal, null, 'stopped, then pushed forward again');
});

test('arming and cancelling a grenade draws a holstered gun at its normal speed', () => {
  const sim = makeSim([{ squad: 0 }], {}, kit('kiln', { frags: 1 }));
  const a = sim.actors[0]!;
  run(sim, 1, () => ({ pressed: Btn.Holster }));
  run(sim, seconds(1));
  const armed = sim.time;
  run(sim, 1, () => ({ pressed: Btn.Throw }));
  run(sim, 1, () => ({ pressed: Btn.Ads }));
  for (let i = 0; i < 120 && a.stats.shots === 0; i++) run(sim, 1, () => ({ held: Btn.Fire }));
  assert.equal(a.stats.shots, 1);
  assert.ok(sim.time - armed >= WEAPONS.kiln.drawTime, `fired after ${(sim.time - armed).toFixed(3)} s`);
  assert.equal(a.frags, 1);
});

test('an empty gun clicks once per trigger pull, not once per tick', () => {
  const sim = makeSim([{ squad: 0 }]);
  const a = sim.actors[0]!;
  const w = a.weapons[0]!;
  const clicks = (ticks: number, held: number): number => {
    let n = 0;
    for (let i = 0; i < ticks; i++) {
      run(sim, 1, () => ({ held }));
      n += sim.events.filter((e) => e.t === 'dryFire').length;
    }
    return n;
  };
  w.ammo = 3;
  assert.equal(clicks(seconds(3), Btn.Fire), 1, 'held while the magazine runs dry and reloads');
  clicks(2, 0);
  w.ammo = 0;
  a.ammo.light = 0;
  a.reload = null;
  assert.equal(clicks(seconds(1), Btn.Fire), 1, 'one pull with nothing left');
  clicks(2, 0);
  assert.equal(clicks(seconds(1), Btn.Fire), 1, 'and one for the next pull');
});

/** A jump from here grabs the test map's ledge at x -20. */
function atLedge(): { sim: Sim; a: Actor } {
  const sim = makeSim([{ squad: 0, pos: vec(-20, 0.01, -5.3) }]);
  run(sim, 5);
  return { sim, a: sim.actors[0]! };
}

test('a grenade cannot be armed or committed while mantling', () => {
  let { sim, a } = atLedge();
  const frags = a.frags;
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(a.move.mantle, 'mantling');
  run(sim, 1, () => ({ pressed: Btn.Throw }));
  assert.equal(a.ability.preview, null);
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  assert.equal(a.throwState, null);
  assert.equal(a.frags, frags);

  ({ sim, a } = atLedge());
  run(sim, 1, () => ({ pressed: Btn.Throw }));
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(a.move.mantle, 'mantling with a grenade armed');
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  assert.equal(a.throwState, null);
  assert.equal(a.frags, frags);
});

test('a throw committed just before a mantle leaves the hand after it', () => {
  const { sim, a } = atLedge();
  run(sim, 1, () => ({ pressed: Btn.Throw }));
  run(sim, 1, () => ({ pressed: Btn.Fire }));
  assert.ok(a.throwState);
  run(sim, 1, () => ({ pressed: Btn.Jump }));
  assert.ok(a.move.mantle, 'mantling');
  let thrown = false;
  for (let i = 0; i < seconds(1.5); i++) {
    run(sim, 1);
    assert.ok(!(a.move.mantle && sim.throwables.length), 'released mid-mantle');
    thrown ||= sim.throwables.length > 0;
  }
  assert.ok(thrown);
});

test('a revive started before the release puts the grenade back', () => {
  const sim = makeSim([{ squad: 0, pos: vec(0, 0.01, 10) }, { squad: 0, pos: vec(0, 0.01, 9) }]);
  const [a, mate] = [sim.actors[0]!, sim.actors[1]!];
  downActor(sim, mate, null, 'sounder');
  run(sim, 2);
  const frags = a.frags;
  run(sim, 1, only(a, { pressed: Btn.Throw }));
  run(sim, 1, only(a, { pressed: Btn.Fire }));
  assert.ok(a.throwState);
  run(sim, seconds(0.5), only(a, { held: Btn.Interact }));
  assert.equal(a.interaction?.kind, 'revive');
  assert.equal(a.throwState, null);
  assert.equal(a.frags, frags);
  assert.equal(sim.throwables.length, 0);
});

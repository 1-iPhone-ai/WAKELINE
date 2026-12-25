/**
 * Breakwater skirmish: 3 v 3 with fixed kits, full shields, no loot and actor ids that stay the
 * same every round. A salt front forces a finish, a third squad can join mid-round, and the
 * rescue drill is a prepared start (positions, gear, health and one down) on the same rules;
 * nothing about how it ends is scripted.
 */
import type { SpecialistId } from '../../config/specialists';
import { SPECIALIST_IDS, SPECIALISTS } from '../../config/specialists';
import { MOVE, SALT_FRONT } from '../../config/tuning';
import { clone } from '../../core/math';
import { FRONT_CENTERS } from '../../maps/breakwater';
import type { MapDef, SpawnPoint } from '../../world/map';
import type { Loadout } from '../actor';
import { applyLoadout, newActor } from '../actor';
import { downActor } from '../combat/damage';
import type { ModeHud, ModeRules, RoundOutcome, RulesSetup } from '../mode';
import type { Sim } from '../sim';
import type { Actor } from '../types';
import { newZone } from '../zone';

export const SKIRMISH = {
  loadout: { primary: 'latch', secondary: 'bellows', cells: 3, packs: 1, dressings: 1, frags: 1, clouds: 1 } as Loadout,
  /** After compressing, the front holds, then squeezes shut. Rounds aim at about 90 s. */
  squeezeStart: 90,
  squeezeEnd: 108,
  /** Hard stop: the round is a draw and is replayed. */
  timeCap: 120,
  /**
   * Rounds are often over within half a minute, so ultimates start further charged than the
   * specialists' own figure and are ready after about 15 s. The drill keeps the specialists' figure.
   */
  ultimateStartCharge: 0.75,
  /** The drill's opponents start with spent shields and no frags: clearing them is a fair fight. */
  drillEnemy: { shield: 0, frags: 0 },
  /** The drill's rescue counts once the revived ally has stayed on their feet this long. */
  rescueHold: 8,
  /** The optional third squad arrives somewhere in this window. */
  thirdFrom: 26,
  thirdTo: 34,
} as const;

/** Original bot names per squad, in SPECIALIST_IDS order. */
const NAMES: readonly (readonly string[])[] = [
  ['Vey', 'Marlo', 'Tansy'],
  ['Brask', 'Halle', 'Oske'],
  ['Sprig', 'Nessa', 'Ibis'],
];

function addActor(sim: Sim, squad: number, specialist: SpecialistId, spawn: SpawnPoint, human: boolean): Actor {
  const a = newActor({
    id: sim.actors.length, squad, specialist, human, pos: spawn.pos, yaw: spawn.yaw,
    name: human ? 'You' : NAMES[squad]![SPECIALIST_IDS.indexOf(specialist)]!,
  });
  applyLoadout(a, SKIRMISH.loadout);
  sim.actors.push(a);
  return a;
}

/** Charge the ultimate as an ordinary round starts it, counting from `now`. */
function chargeForRound(a: Actor, now: number): void {
  a.ability.ultimateReadyAt = now + SPECIALISTS[a.specialist].ultimate.cooldown * (1 - SKIRMISH.ultimateStartCharge);
}

/** Bit i is set while squad i has a member on their feet. */
function standingSquads(sim: Sim): number {
  let mask = 0;
  for (const a of sim.actors) if (a.life === 'alive') mask |= 1 << a.squad;
  return mask;
}

const countBits = (mask: number): number => (mask ? (mask & 1) + countBits(mask >>> 1) : 0);

/** Radius that covers the whole map from a centre. */
function coverRadius(map: MapDef, x: number, z: number): number {
  const b = map.bounds;
  return Math.hypot(Math.max(x - b.min.x, b.max.x - x), Math.max(z - b.min.z, b.max.z - z));
}

export function createSkirmishRules(setup: RulesSetup): ModeRules {
  /** The player's specialist first; every squad fields one of each, in the same order. */
  const order: SpecialistId[] = [setup.specialist, ...SPECIALIST_IDS.filter((s) => s !== setup.specialist)];
  let thirdAt = Infinity;
  let arrivedAt = -Infinity;
  let closing = false;
  /** Drill only: when the downed ally got back up (cleared if they go down again). */
  let rescuedAt: number | null = null;

  function freshStart(sim: Sim): void {
    // Sides swap after every decided round; a draw replays the same sides.
    const decided = setup.score.reduce((n, wins) => n + (wins || 0), 0);
    const groups = decided % 2 === 0 ? ['a', 'b'] : ['b', 'a'];
    groups.forEach((group, squad) => {
      const spawns = sim.map.spawns[group]!;
      order.forEach((s, i) => chargeForRound(addActor(sim, squad, s, spawns[i]!, setup.human && squad === 0 && i === 0), 0));
    });
  }

  /** The first fight: a teammate down behind the winch, the other squad already in position. */
  function drillStart(sim: Sim): void {
    const allies = sim.map.spawns.drillAllies!;
    const enemies = sim.map.spawns.drillEnemies!;
    order.forEach((s, i) => addActor(sim, 0, s, allies[i]!, setup.human && i === 0));
    order.forEach((s, i) => Object.assign(addActor(sim, 1, s, enemies[i]!, false), SKIRMISH.drillEnemy));
    const downed = sim.actors[1]!;
    downActor(sim, downed, null, 'latch');
    downed.move.eyeHeight = MOVE.eyeDowned;
  }

  function startFront(sim: Sim): void {
    const c = setup.drill ? FRONT_CENTERS[0] : sim.rng.world.pick(FRONT_CENTERS);
    const zone = newZone({ x: c.x, z: c.z, r: coverRadius(sim.map, c.x, c.z) });
    zone.next = { x: c.x, z: c.z, r: SALT_FRONT.finalRadius };
    zone.shrinkStart = SALT_FRONT.startTime;
    zone.shrinkEnd = SALT_FRONT.endTime;
    sim.zone = zone;
  }

  function driveFront(sim: Sim): void {
    const z = sim.zone;
    if (!z || sim.time < SALT_FRONT.startTime) return;
    z.dps = SALT_FRONT.baseDps + SALT_FRONT.escalation * (sim.time - SALT_FRONT.startTime);
    if (!closing) {
      closing = true;
      sim.emit({ t: 'zone', phase: 0 });
    }
    if (!z.final && sim.time >= SKIRMISH.squeezeStart) {
      z.final = true;
      z.phase = 1;
      z.from = { ...z.next };
      z.next = { x: z.from.x, z: z.from.z, r: 0 };
      z.shrinkStart = SKIRMISH.squeezeStart;
      z.shrinkEnd = SKIRMISH.squeezeEnd;
    }
  }

  function thirdSquadArrives(sim: Sim): void {
    // No point walking into a round that is already decided.
    if (countBits(standingSquads(sim)) < 2) return;
    const spawns = sim.map.spawns.third!;
    // Same ultimate charge as everyone else had when they entered.
    order.forEach((s, i) => {
      const a = addActor(sim, 2, s, spawns[i]!, false);
      if (setup.drill) a.ability.ultimateReadyAt += sim.time; // the specialist's own figure, as the drill's squads had
      else chargeForRound(a, sim.time);
    });
    arrivedAt = sim.time;
    sim.metrics.thirdParty++;
  }

  return {
    id: 'skirmish',
    allowReturns: false,
    mirrored: !setup.drill,

    init(sim: Sim): void {
      thirdAt = Infinity;
      arrivedAt = -Infinity;
      closing = false;
      rescuedAt = null;
      if (setup.drill) drillStart(sim);
      else freshStart(sim);
      startFront(sim);
      if (setup.thirdParty) thirdAt = sim.rng.world.range(SKIRMISH.thirdFrom, SKIRMISH.thirdTo);
    },

    preStep(sim: Sim): void {
      // init() runs before events can be collected, so announce the drill's down on tick one.
      if (setup.drill && sim.tick === 1) {
        const d = sim.actors[1]!;
        sim.emit({ t: 'down', victim: d.id, attacker: null, source: 'latch', pos: clone(d.pos) });
      }
      driveFront(sim);
      if (sim.time >= thirdAt) {
        thirdAt = Infinity;
        thirdSquadArrives(sim);
      }
    },

    postStep(sim: Sim): void {
      if (!setup.drill) return;
      if (sim.actors[1]!.life !== 'alive') rescuedAt = null;
      else rescuedAt ??= sim.time;
    },

    outcome(sim: Sim): RoundOutcome | null {
      const mask = standingSquads(sim);
      if (mask === 0) return { winner: null, reason: 'Squads fell together' };
      if ((mask & (mask - 1)) === 0) return { winner: 31 - Math.clz32(mask), reason: 'Last squad standing' };
      if (rescuedAt !== null && sim.time - rescuedAt >= SKIRMISH.rescueHold) return { winner: 0, reason: 'Rescue complete' };
      if (sim.time >= SKIRMISH.timeCap) return { winner: null, reason: 'Time limit' };
      return null;
    },

    hud(sim: Sim, viewer: number): ModeHud {
      // The HUD reads the salt front and the player's own downed state from the sim itself.
      const me = sim.actor(viewer);
      const squad = me?.squad ?? 0;
      const t = sim.time;
      const lines: string[] = [];
      let downedName: string | null = null;
      for (const a of sim.actors) {
        if (a.squad !== squad || a.id === viewer || a.life !== 'downed') continue;
        downedName ??= a.name;
        // Only Spool reads bleed time to the second.
        const left = me?.specialist === 'spool' ? ` (${Math.ceil(a.down?.bleed ?? 0)}s)` : '';
        lines.push(`${a.name} is down${left}: hold {interact} beside them`);
      }
      if (setup.drill && t < 8) lines.push('{ping} the upper walkway to call for cover');

      const squads = countBits(standingSquads(sim));
      let objective = squads > 2 ? 'Be the last squad standing' : 'Clear the other squad';
      const rescue = setup.drill && squad === 0 ? sim.actor(1) : undefined;
      if (rescue && downedName && rescue.life === 'downed') {
        objective = `Revive ${rescue.name} behind the winch, or clear the other squad`;
      } else if (rescue && rescuedAt !== null) {
        const left = Math.ceil(SKIRMISH.rescueHold - (t - rescuedAt));
        if (left > 0) objective = `${rescue.name} is up: keep them standing for ${left}s, or clear the other squad`;
      }

      let banner: string | undefined;
      if (t - arrivedAt < 4) banner = 'Gate horn: a third squad is coming in from the north';
      else if (t >= SKIRMISH.squeezeStart && t < SKIRMISH.squeezeStart + 3) banner = 'Final squeeze';
      else if (t >= SALT_FRONT.startTime && t < SALT_FRONT.startTime + 3) banner = 'The salt front is closing';
      else if (setup.drill && t < 3.5) banner = 'Teammate down behind the winch';

      return {
        headline: setup.drill ? 'Rescue drill' : undefined, objective, banner, lines, squadsLeft: squads,
        timer: Math.max(0, SKIRMISH.timeCap - t),
      };
    },
  };
}

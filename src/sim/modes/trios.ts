/**
 * Trios: squads of three ride a launch rail into the basin, gather supplies and fight while the
 * salt front closes. A fallen player's flight log gives their squad one chance to bring them back.
 */
import type { SpecialistId } from '../../config/specialists';
import { SPECIALIST_IDS } from '../../config/specialists';
import { TRIOS } from '../../config/tuning';
import { clamp, vec } from '../../core/math';
import { newActor } from '../actor';
import { dropGear } from '../items/loot';
import type { ModeRules, RoundOutcome, RulesSetup } from '../mode';
import type { Sim } from '../sim';
import { Drop } from './trios-drop';
import { triosHud } from './trios-hud';
import type { News } from './trios-hud';
import { inventoryAction, stockWorld, supplyCandidates, takeSupply } from './trios-loot';
import { giveStartKit, Returns } from './trios-returns';
import { Front } from './trios-zone';

/** Original names per squad, in SPECIALIST_IDS order: enough for twenty squads. */
const NAMES: readonly (readonly string[])[] = [
  ['Vey', 'Marlo', 'Tansy'], ['Brask', 'Halle', 'Oske'], ['Sprig', 'Nessa', 'Ibis'], ['Corvin', 'Lumen', 'Reed'],
  ['Kestrel', 'Odalys', 'Fennel'], ['Juno', 'Bram', 'Sable'], ['Pike', 'Ottilie', 'Moss'], ['Cass', 'Harlow', 'Tern'],
  ['Wren', 'Idris', 'Flint'], ['Sorrel', 'Nico', 'Gannet'], ['Yara', 'Dov', 'Plover'], ['Rook', 'Amsel', 'Kite'],
  ['Lio', 'Perrin', 'Shale'], ['Mara', 'Teodor', 'Skua'], ['Orin', 'Vesna', 'Dune'], ['Tamsin', 'Ruben', 'Auk'],
  ['Elke', 'Sami', 'Petrel'], ['Noor', 'Quill', 'Wicker'], ['Hollis', 'Ines', 'Marram'], ['Arlo', 'Brine', 'Solveig'],
];

/** A squad joining a fight counts if theirs is new after this long, against someone busy this recently. */
const QUIET = 15;
const BUSY = 8;

/** Who has been shooting whom, to count third parties walking into a fight. */
class Contacts {
  private readonly pairs = new Map<string, { a: number; b: number; at: number }>();

  reset(): void {
    this.pairs.clear();
  }

  update(sim: Sim): void {
    for (const e of sim.events) {
      if (e.t !== 'hit' || e.attacker < 0) continue;
      const a = sim.actor(e.attacker)!.squad;
      const b = sim.actor(e.victim)!.squad;
      if (a === b) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const last = this.pairs.get(key);
      const fresh = !last || sim.time - last.at > QUIET;
      if (fresh && this.engaged(b, a, sim.time - BUSY) && !this.engaged(a, b, sim.time - QUIET)) sim.metrics.thirdParty++;
      this.pairs.set(key, { a, b, at: sim.time });
    }
  }

  /** Has `squad` traded fire with anyone but `other` since `since`? */
  private engaged(squad: number, other: number, since: number): boolean {
    for (const p of this.pairs.values()) {
      if (p.at >= since && ((p.a === squad && p.b !== other) || (p.b === squad && p.a !== other))) return true;
    }
    return false;
  }
}

export function createTriosRules(setup: RulesSetup): ModeRules {
  const squads = clamp(Math.floor(setup.squads) || TRIOS.squads, 2, NAMES.length);
  /** The player's specialist first; every squad fields one of each, in the same order. */
  const order: SpecialistId[] = [setup.specialist, ...SPECIALIST_IDS.filter((s) => s !== setup.specialist)];
  const drop = new Drop();
  const returns = new Returns(drop);
  const front = new Front();
  const contacts = new Contacts();
  const news: News[] = [];
  /** Downed by the salt front: bleeding out from that still counts as a zone death. */
  const salted = new Set<number>();
  let decided: RoundOutcome | null = null;

  return {
    id: 'trios',
    allowReturns: true,

    init(sim) {
      decided = null;
      news.length = 0;
      salted.clear();
      contacts.reset();
      returns.reset();
      for (let squad = 0; squad < squads; squad++) {
        order.forEach((specialist, i) => {
          const human = setup.human && squad === 0 && i === 0;
          const name = human ? 'You' : NAMES[squad]![SPECIALIST_IDS.indexOf(specialist)]!;
          const a = newActor({ id: sim.actors.length, squad, specialist, human, name, pos: vec(), yaw: 0 });
          giveStartKit(a, TRIOS.kit.shield);
          sim.actors.push(a);
        });
      }
      front.init(sim);
      stockWorld(sim);
      drop.start(sim);
    },

    preStep(sim, cmds) {
      front.update(sim, squads - sim.outSquads.size);
      drop.update(sim, cmds);
    },

    postStep(sim) {
      returns.update(sim);
      contacts.update(sim);
      for (const e of sim.events) {
        if (e.t === 'returned') news.push({ kind: 'returned', time: sim.time, squad: sim.actor(e.actor)!.squad, actor: e.actor });
        else if (e.t === 'down' && e.source === 'zone') salted.add(e.victim);
        else if (e.t === 'down') salted.delete(e.victim);
        else if (e.t === 'elim' && e.source === 'bleed' && salted.has(e.victim)) sim.metrics.zoneDeaths++;
      }
      if (!decided) sim.metrics.duration = sim.time;
    },

    candidates: (sim, a) => [...supplyCandidates(sim, a), ...returns.candidates(sim, a)],

    completeInteraction(sim, a, it) {
      if (it.kind === 'log') returns.takeLog(sim, a, it.targetId);
      else if (it.kind === 'station') returns.complete(sim, a, it);
      else takeSupply(sim, a, it);
      a.interactCycle = 0;
    },

    cancelInteraction(sim, a, it) {
      if (it.kind === 'station') returns.cancel(sim, a);
    },

    handleAction(sim, a, action) {
      switch (action.type) {
        case 'jumpOff':
          drop.leave(sim, a);
          return true;
        case 'splitSquad':
          drop.toggleFollow(sim, a);
          return true;
        case 'markLanding':
          drop.mark(sim, a, action.x, action.z);
          return true;
        case 'inventory':
          inventoryAction(sim, a, action.inv);
          return true;
        case 'heal':
        case 'throwable':
        case 'cancel':
          // Nothing can be used on the way down.
          return a.dive !== null;
        default:
          return false;
      }
    },

    onElim(sim, victim) {
      returns.onElim(sim, victim);
      dropGear(sim, victim);
    },

    onSquadOut(sim, squad) {
      returns.onSquadOut(sim, squad);
      news.push({ kind: 'squadOut', time: sim.time, squad });
    },

    hud: (sim, viewer) => triosHud(sim, viewer, front, news),

    outcome(sim) {
      if (decided) return decided;
      const standing: number[] = [];
      for (let squad = 0; squad < squads; squad++) if (!sim.outSquads.has(squad)) standing.push(squad);
      if (standing.length > 1 && sim.time < TRIOS.hardCap) return null;
      decided =
        standing.length === 1
          ? { winner: standing[0]!, reason: 'Last squad standing' }
          : { winner: null, reason: standing.length ? 'Time limit' : 'Last squads fell together' };
      const m = sim.metrics;
      m.duration = sim.time;
      if (m.lastContactAt > 0) m.longestLull = Math.max(m.longestLull, sim.time - m.lastContactAt);
      return decided;
    },
  };
}

/**
 * Drives every non-human contestant: one bot each, a shared picture per squad, and one command per
 * bot per tick. Bots know only what they sense or are told; the director never feeds them more.
 */
import type { BotDebug, BotDirector } from '../app/contracts';
import { clone } from '../core/math';
import type { Vec3 } from '../core/math';
import { Rng } from '../core/rng';
import { emptyCommand } from '../sim/commands';
import type { Command } from '../sim/commands';
import type { Sim } from '../sim/sim';
import type { Actor } from '../sim/types';
import { Bot } from './bot';
import { buildNav } from './nav';
import type { NavStats } from './nav';
import { PROFILES } from './profile';
import type { Difficulty } from './profile';
import { Squad } from './squad';
import { DropPlanner } from './trios/drop';

export type { Difficulty } from './profile';

/** Position searches allowed per tick across all bots. */
const SEARCHES_PER_TICK = 2;

export interface Director extends BotDirector {
  /** Navigation trouble counters, for tests and profiling. */
  readonly navStats: NavStats;
}

interface Team {
  squad: Squad;
  bots: Bot[];
  /** Every actor in the squad, refreshed each tick. */
  actors: Actor[];
}

export function createBotDirector(opts: { difficulty: Difficulty; seed: number }): Director {
  const profile = PROFILES[opts.difficulty];
  const navStats: NavStats = { stalls: 0, replans: 0, unexpectedFalls: 0 };
  const bots = new Map<number, Bot>();
  const teams = new Map<number, Team>();
  const order: Team[] = [];
  const idle = new Map<number, Command>();
  const drops = new DropPlanner();
  let current: Sim | null = null;
  let heard = -1;
  let budget = 0;
  const spend = (): boolean => budget > 0 && budget-- > 0;
  const stream = (n: number): Rng => new Rng((Math.imul(opts.seed, 0x9e3779b1) + Math.imul(n + 1, 0x85ebca6b)) >>> 0);

  /** Where squadmates are and where they are heading, to keep positions apart. */
  function crowd(allies: readonly Actor[]): Vec3[] {
    const list: Vec3[] = [];
    for (const a of allies) {
      list.push(a.pos);
      const going = bots.get(a.id)?.destination();
      if (going) list.push(going);
    }
    return list;
  }

  function reset(sim: Sim): void {
    current = sim;
    heard = -1;
    bots.clear();
    teams.clear();
    order.length = 0;
    idle.clear();
    drops.reset();
  }

  function team(a: Actor): Team {
    let t = teams.get(a.squad);
    if (!t) {
      teams.set(a.squad, (t = { squad: new Squad(a.squad, clone(a.pos), stream(1000 + a.squad)), bots: [], actors: [] }));
      order.push(t);
    }
    return t;
  }

  /** Pick up anyone new (a third squad can arrive mid-round). */
  function enlist(sim: Sim): void {
    for (const t of teams.values()) {
      t.actors.length = 0;
      t.squad.hasHuman = false;
    }
    for (const a of sim.actors) {
      const t = team(a);
      t.actors.push(a);
      if (a.human) t.squad.hasHuman = true;
      else if (a.appearance !== 'target' && !bots.has(a.id)) {
        const bot = new Bot(a.id, profile, stream(a.id), buildNav(sim.map), navStats, drops);
        bots.set(a.id, bot);
        t.bots.push(bot);
      }
    }
  }

  /** Squad-wide consequences of the last step: pings, device warnings and casualties. */
  function digest(sim: Sim): void {
    for (const e of sim.events) {
      if (e.t === 'ping') {
        const p = sim.pings.find((x) => x.id === e.ping);
        const t = teams.get(e.squad);
        if (p && t) t.squad.hearPing(sim, p, t.bots);
        if (p && t && p.kind === 'item' && p.target !== null) for (const b of t.bots) b.pointedAt(sim, p.target);
      } else if (e.t === 'sensor' || e.t === 'trip') {
        const t = teams.get(e.squad);
        if (t) alarm(sim, t, e.pos);
      } else if (e.t === 'down' || e.t === 'elim' || e.t === 'revived') {
        const victim = sim.actor(e.t === 'revived' ? e.actor : e.victim);
        const t = victim && teams.get(victim.squad);
        if (t) t.squad.assignRescue(sim, t.bots);
      }
    }
  }

  /** A device reported a footprint: everyone on that squad gets the position, a moment later. */
  function alarm(sim: Sim, t: Team, pos: Vec3): void {
    let source = -1;
    let best = 3;
    for (const a of sim.actors) {
      if (a.squad === t.squad.id || a.life === 'out') continue;
      const d = Math.hypot(a.pos.x - pos.x, a.pos.z - pos.z);
      if (d < best) {
        best = d;
        source = a.id;
      }
    }
    if (source >= 0) t.squad.report(sim, source, pos, 0.3, 0.8);
    for (const b of t.bots) {
      b.senses.noise = clone(pos);
      b.senses.noiseAt = sim.time;
    }
  }

  return {
    navStats,

    think(sim: Sim, out: Map<number, Command>): void {
      if (sim !== current || sim.tick < heard) reset(sim);
      // The range is scripted by its own rules: nothing there thinks for itself.
      if (sim.rules.id === 'range') {
        for (const a of sim.actors) {
          if (a.human) continue;
          let c = idle.get(a.id);
          if (!c) idle.set(a.id, (c = emptyCommand()));
          out.set(a.id, c);
        }
        return;
      }
      enlist(sim);
      budget = SEARCHES_PER_TICK;
      if (sim.tick !== heard) {
        heard = sim.tick;
        for (const b of bots.values()) {
          const me = sim.actor(b.id);
          if (me && me.life !== 'out') b.listen(sim, me);
        }
        digest(sim);
      }

      // Take turns going first so no squad gets the pick of the shared search allowance.
      for (let i = 0; i < order.length; i++) {
        const t = order[(sim.tick + i) % order.length]!;
        if (!t.bots.length) continue;
        const { squad } = t;
        squad.deliver(sim, t.bots);
        if ((sim.tick + squad.id * 7) % 30 === 0) squad.assignRescue(sim, t.bots);
        if ((sim.tick + squad.id * 13) % 30 === 0 && (sim.logs.length || squad.recovery)) squad.assignRecovery(sim, t.bots);
        if ((sim.tick + squad.id * 11) % 60 === 0 || !squad.roles.size) squad.assignRoles(sim, t.bots);
        for (const bot of t.bots) {
          const me = sim.actor(bot.id);
          if (!me) continue;
          bot.allies.length = 0;
          for (const a of t.actors) if (a.id !== me.id && a.life !== 'out') bot.allies.push(a);
          out.set(me.id, bot.tick(sim, me, squad, crowd, spend));
        }
      }
    },

    debug(actorId: number): BotDebug | null {
      const bot = bots.get(actorId);
      const me = current?.actor(actorId);
      if (!bot || !current || !me) return null;
      const { role, target, sees } = bot.describe(current, teams.get(me.squad)?.squad);
      return {
        name: me.name, goal: bot.goal, previousGoal: bot.previousGoal, changedAt: bot.changedAt, role,
        reason: bot.why, path: bot.path(), target, sees,
      };
    },
  };
}

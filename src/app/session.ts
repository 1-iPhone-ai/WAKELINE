/**
 * Runs one match (possibly several rounds) on the fixed-step simulation with bots. Used by the
 * game and by headless tools, so it must not touch the DOM.
 */
import { createBotDirector } from '../ai/director';
import type { Difficulty } from '../ai/director';
import { DT } from '../config/game';
import type { SpecialistId } from '../config/specialists';
import { emptyStats } from '../sim/actor';
import type { Command } from '../sim/commands';
import type { GameEvent } from '../sim/events';
import type { ModeHud, RoundOutcome, RulesSetup } from '../sim/mode';
import { Sim } from '../sim/sim';
import type { Stats } from '../sim/types';
import type { BotDirector, MatchSummary, ModeId, SummaryRow } from './contracts';
import { MODE_DEFS } from './modes';
import type { ModeDefinition } from './modes';

export interface MatchOptions {
  mode: ModeId;
  seed: number;
  specialist: SpecialistId;
  difficulty: Difficulty;
  wakes: boolean;
  thirdParty: boolean;
  squads: number;
  /** False for all-bot matches. */
  human: boolean;
}

export class Session {
  readonly opts: MatchOptions;
  readonly def: ModeDefinition;
  sim!: Sim;
  bots!: BotDirector;
  playerId: number | null = null;
  round = 0;
  /** Round wins per squad. */
  readonly score: number[] = [];
  /** Outcome of the round that just ended (cleared when the next one starts). */
  outcome: RoundOutcome | null = null;
  /** Set once the match is over. */
  result: RoundOutcome | null = null;
  /** Simulated seconds across all rounds. */
  time = 0;
  private intermission = 0;
  private readonly totals = new Map<number, Stats>();

  constructor(opts: MatchOptions, def: ModeDefinition | undefined = MODE_DEFS[opts.mode]) {
    if (!def) throw new Error(`Mode not available: ${opts.mode}`);
    this.opts = opts;
    this.def = def;
    this.startRound();
  }

  private startRound(): void {
    this.round++;
    const seed = (this.opts.seed + (this.round - 1) * 7919) >>> 0;
    const setup: RulesSetup = {
      specialist: this.opts.specialist, human: this.opts.human, thirdParty: this.opts.thirdParty,
      squads: this.opts.squads, drill: this.opts.mode === 'drill', round: this.round, score: [...this.score],
    };
    this.sim = new Sim(this.def.map(), this.def.rules(setup), seed, { wakes: this.opts.wakes });
    this.bots = createBotDirector({ difficulty: this.opts.difficulty, seed });
    this.playerId = this.sim.actors.find((a) => a.human)?.id ?? null;
    this.outcome = null;
  }

  /** Advance one fixed step and return its events (round and match events included). */
  step(human: Command | null): GameEvent[] {
    if (this.result) return [];
    if (this.outcome) {
      this.intermission -= DT;
      if (this.intermission > 0) return [];
      this.startRound();
      return [{ t: 'round', phase: 'start', round: this.round, winner: null }];
    }
    const cmds = new Map<number, Command>();
    this.bots.think(this.sim, cmds);
    if (this.playerId !== null && human) cmds.set(this.playerId, human);
    this.sim.step(cmds);
    this.time += DT;
    const events = [...this.sim.events];
    const outcome = this.sim.rules.outcome?.(this.sim) ?? null;
    if (outcome) this.finishRound(outcome, events);
    return events;
  }

  private finishRound(outcome: RoundOutcome, events: GameEvent[]): void {
    this.outcome = outcome;
    for (const a of this.sim.actors) this.addStats(a.id, a.stats);
    const w = outcome.winner;
    if (w !== null) this.score[w] = (this.score[w] ?? 0) + 1;
    events.push({ t: 'round', phase: 'end', round: this.round, winner: w });
    const champion = w !== null && (this.score[w] ?? 0) >= this.def.roundsToWin ? w : null;
    if (champion !== null || this.def.roundsToWin <= 1 || this.round >= this.def.maxRounds) {
      const winner = this.def.roundsToWin <= 1 ? w : (champion ?? this.leader());
      this.result = { winner, reason: outcome.reason };
      events.push({ t: 'matchEnd', winner });
    } else this.intermission = this.def.intermission;
  }

  private leader(): number | null {
    let best: number | null = null;
    let tied = false;
    this.score.forEach((wins, squad) => {
      if (best === null || wins > this.score[best]!) {
        best = squad;
        tied = false;
      } else if (wins === this.score[best]) tied = true;
    });
    return tied ? null : best;
  }

  private addStats(id: number, s: Stats): void {
    const t = this.totals.get(id) ?? emptyStats();
    for (const k of Object.keys(t) as (keyof Stats)[]) t[k] += s[k];
    this.totals.set(id, t);
  }

  /** Mode HUD text for the player, even while the camera follows somebody else. */
  hud(viewer: number): ModeHud {
    const self = this.playerId ?? viewer;
    const hud = this.sim.rules.hud?.(this.sim, self) ?? { lines: [] };
    // A spectator has nothing to press.
    const base = viewer === self ? hud : { ...hud, lines: [] };
    if (this.def.roundsToWin <= 1) return base;
    const mine = this.sim.actor(self)?.squad ?? 0;
    const other = mine === 0 ? 1 : 0;
    const score = `Round ${this.round} · ${this.score[mine] ?? 0}–${this.score[other] ?? 0}`;
    const o = this.outcome;
    const banner = o ? (o.winner === null ? 'Draw: round replays' : o.winner === mine ? 'Round won' : 'Round lost') : base.banner;
    return { ...base, headline: base.headline ? `${score} · ${base.headline}` : score, banner };
  }

  /** Squad placements: survivors first, then in reverse order of elimination. */
  placements(): Map<number, number> {
    const squads = new Set(this.sim.actors.map((a) => a.squad));
    const out = [...this.sim.outSquads];
    const places = new Map<number, number>();
    out.forEach((squad, i) => places.set(squad, squads.size - i));
    for (const squad of squads) if (!places.has(squad)) places.set(squad, 1);
    if (this.def.roundsToWin > 1 && this.result) {
      for (const squad of squads) places.set(squad, this.result.winner === squad ? 1 : 2);
    }
    return places;
  }

  summary(viewer: number | null = this.playerId): MatchSummary | null {
    const result = this.result;
    if (!result) return null;
    const me = viewer !== null ? this.sim.actor(viewer) : undefined;
    const outcome = result.winner === null ? 'draw' : me && result.winner === me.squad ? 'win' : 'loss';
    const places = this.placements();
    const rows: SummaryRow[] = this.sim.actors.map((a) => {
      const s = this.totals.get(a.id) ?? emptyStats();
      return {
        name: a.name, squad: a.squad, you: a.id === viewer, damage: Math.round(s.damage), downs: s.downs,
        elims: s.elims, assists: s.assists, revives: s.revives, returns: s.returns, placement: places.get(a.squad),
      };
    });
    const squadCount = places.size;
    const place = me ? places.get(me.squad) : undefined;
    const title = outcome === 'win' ? 'Victory' : outcome === 'draw' ? 'Draw' : 'Defeat';
    const subtitle = this.def.roundsToWin > 1
      ? `${this.score[me?.squad ?? 0] ?? 0}–${this.score[me?.squad === 0 ? 1 : 0] ?? 0} · ${result.reason}`
      : place !== undefined && squadCount > 2 ? `Placed ${place} of ${squadCount} · ${result.reason}`
      : outcome === 'loss' && result.reason === 'Last squad standing' ? 'Your squad was eliminated' : result.reason;
    const minutes = Math.floor(this.time / 60);
    const stats = [
      { label: 'Duration', value: `${minutes}:${String(Math.floor(this.time % 60)).padStart(2, '0')}` },
      { label: 'Rounds', value: String(this.round) },
      { label: 'Seed', value: String(this.opts.seed >>> 0) },
    ];
    return { mode: this.opts.mode, outcome, title, subtitle, rows, stats };
  }
}

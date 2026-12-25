/**
 * How the rescue drill goes for scripted players on fixed seeds: the figures in PROGRESS.md. The
 * players are in tests/drill-players.ts, and the balance player is the one whose results `npm test`
 * holds to bounds.
 *
 *   walking   takes the course and never shoots
 *   balance   takes the course and shoots what it sees, about as well as a fair human
 *   shooting  takes the course and, once past the jump, shoots enemies within 30 m without stopping,
 *             with no reaction time or aiming error
 *   standing  does nothing at all: how long before it is first hit
 *
 *   npm run drill
 *   npm run drill -- --count 400 --seed 201 --difficulty hard --players walking,balance
 */
import { createBotDirector } from '../src/ai/director';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import type { Command } from '../src/sim/commands';
import { createSkirmishRules } from '../src/sim/modes/skirmish';
import { Sim } from '../src/sim/sim';
import { seconds } from '../tests/helpers';
import { gunner, onTheMove, runDrill } from '../tests/drill-players';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');

const count = Number(args.get('count') ?? 200);
const first = Number(args.get('seed') ?? 1);
const difficulty = (args.get('difficulty') ?? 'normal') as 'easy' | 'normal' | 'hard';
const players = (args.get('players') ?? 'walking,balance,shooting,standing').split(',');
/** The standing player is only timed, so fewer seeds do. */
const standingCount = Number(args.get('standing') ?? 40);
/** Seconds before a drill that nothing has decided is left. */
const LIMIT = 90;

const map = buildBreakwaterMap();

function drill(seed: number): { sim: Sim; director: ReturnType<typeof createBotDirector> } {
  const sim = new Sim(map, createSkirmishRules({
    specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill: true, round: 1, score: [],
  }), seed);
  return { sim, director: createBotDirector({ difficulty, seed }) };
}

/** One walking, balance or shooting run. */
function run(player: string, seed: number): { rival: boolean; cover: boolean; alive: boolean; won: boolean } {
  const { sim, director } = drill(seed);
  const me = sim.actors[0]!;
  let own = -1;
  let rival = false;
  let cover = false;
  let at12: boolean | null = null;
  const shoot = player === 'balance' ? gunner(sim, me, seed) : undefined;
  runDrill(sim, director, LIMIT, (e) => {
    if (e.t === 'wakeStart' && e.creator === me.id && own < 0) own = e.wake;
    if (e.t !== 'wakeRide' || e.wake !== own) return;
    if (e.rider === 2) cover = true;
    if (sim.actors[e.rider]!.squad !== me.squad) rival = true;
  }, shoot, () => {
    if (at12 === null && sim.time >= 12) at12 = me.life === 'alive';
  }, player === 'shooting' ? onTheMove(sim, me) : undefined);
  return { rival, cover, alive: at12 ?? me.life === 'alive', won: sim.rules.outcome?.(sim)?.winner === me.squad };
}

/** Seconds until a player who gives no input is first hit, or null if never. */
function firstHit(seed: number): number | null {
  const { sim, director } = drill(seed);
  const cmds = new Map<number, Command>();
  for (let i = 0; i < seconds(LIMIT) && !sim.rules.outcome?.(sim); i++) {
    cmds.clear();
    director.think(sim, cmds);
    sim.step(cmds);
    if (sim.events.some((e) => e.t === 'hit' && e.victim === 0)) return sim.time;
  }
  return null;
}

console.log(`rescue drill, ${difficulty}, seeds ${first}-${first + count - 1}`);
for (const player of players) {
  if (player === 'standing') {
    const times = Array.from({ length: standingCount }, (_, i) => firstHit(first + i));
    // A run with no hit counts as later than any hit.
    const sorted = times.map((t) => t ?? Infinity).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const never = times.filter((t) => t === null).length;
    console.log(`standing (seeds ${first}-${first + standingCount - 1}): first hit after a median of ${Number.isFinite(median) ? `${median.toFixed(1)} s` : `over ${LIMIT} s`}; never hit in ${never} of ${standingCount}`);
    continue;
  }
  const runs = Array.from({ length: count }, (_, i) => run(player, first + i));
  const n = (f: (r: (typeof runs)[number]) => boolean): number => runs.filter(f).length;
  console.log(`${player.padEnd(8)}: of ${count}, alive at 12 s ${n((r) => r.alive)}, drill won ${n((r) => r.won)}, a rival rides the player's wake ${n((r) => r.rival)}, the covering teammate ${n((r) => r.cover)}`);
}

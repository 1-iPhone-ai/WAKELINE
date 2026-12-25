/**
 * Headless all-bot matches on fixed seeds. Flags matches that do not finish (or only end on the
 * mode's time limit), bots that stand still while they have somewhere to go, bots that keep changing
 * their mind without getting anywhere, illegal returns, crashes and Trios matches with a long spell
 * in which nobody hits anybody. Trios matches also
 * report how the match went, and skirmishes how long their rounds ran, how many reached the salt
 * front, how many were drawn and when the first fighter went down. Re-run a failing match with
 * `--seed <n> --count 1`; add `--events 1` to list its downs, eliminations and returns.
 *
 *   npm run matches -- --mode trios --count 10 --seed 1 --difficulty normal
 */
import { availableModes } from '../src/app/modes';
import { Session } from '../src/app/session';
import type { ModeId } from '../src/app/contracts';
import { DT } from '../src/config/game';
import { SPECIALIST_IDS } from '../src/config/specialists';
import { SALT_FRONT } from '../src/config/tuning';
import { distance, hdistance } from '../src/core/math';
import type { Vec3 } from '../src/core/math';
import type { Actor } from '../src/sim/types';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');

const modes = (args.get('mode') ? [args.get('mode') as ModeId] : availableModes().filter((m) => m === 'skirmish' || m === 'trios'));
const count = Number(args.get('count') ?? 10);
const firstSeed = Number(args.get('seed') ?? 1);
const difficulty = (args.get('difficulty') ?? 'normal') as 'easy' | 'normal' | 'hard';
const squads = Number(args.get('squads') ?? 6);
const thirdParty = args.get('third') === '1';
const showEvents = args.get('events') === '1';
const LIMIT: Partial<Record<ModeId, number>> = { skirmish: 600, drill: 200, trios: 900 };
/** A bot with somewhere to go that has not moved this far in this long is stuck. */
const STUCK_WINDOW = 20;
/**
 * Stopping within this of its mark is arriving, not sticking: the longest any behaviour stops
 * short is a squad leader's three metres, and a regroup's five.
 */
const arrivedWithin = (goal: string): number => (goal === 'regroup' ? 5.5 : 3.5);
const STUCK_MOVE = 1.5;
/** A bot that changes goal this often within `window` seconds, never `move` metres away, is dithering. */
const DITHER = { changes: 12, window: 10, move: 3 };
/** Trios: a longer wait than this between hits (after the first) is flagged. */
const LONG_LULL = 200;
/** Trios: squads already gone this early say the drop was a brawl. */
const EARLY = 100;

interface Trios {
  duration: number;
  firstPickup: number | null;
  firstFight: number | null;
  lull: number;
  earlyOut: number;
  phases: number[];
  contested: number;
  third: number;
  zoneDeaths: number;
  revives: number;
  returns: number;
  illegal: number;
  downs: number;
  unarmedDowns: number;
  /** Seconds from landing to a gun other than the Dart, per bot that got one. */
  armed: number[];
  unarmed: number;
}

interface Report {
  seed: number;
  ok: boolean;
  line: string;
  trios: Trios | null;
  /** Seconds each round of the match lasted. */
  rounds: number[];
  /** Rounds of this match that nobody won. */
  draws: number;
  /** Seconds into each round at which the first fighter went down; rounds with no down are left out. */
  firstDowns: number[];
}

const armedWith = (a: Actor): boolean => a.weapons.some((w) => w !== null && w.id !== 'dart');
const at = (p: Vec3): string => `(${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)})`;
const clock = (t: number | null): string => (t === null ? 'never' : `${t.toFixed(0)}s`);
const median = (v: readonly number[]): number => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]! : NaN);

function play(mode: ModeId, seed: number): Report {
  const s = new Session({
    mode, seed, specialist: SPECIALIST_IDS[seed % SPECIALIST_IDS.length]!, difficulty, wakes: true, thirdParty, squads,
    human: false,
  });
  const trios = mode === 'trios';
  const limit = LIMIT[mode] ?? 600;
  /** Where each bot last moved from, and how long since then it has had somewhere else to be. */
  const anchor = new Map<number, { pos: Vec3; waited: number }>();
  const involved = new Map<number, number>();
  const landedAt = new Map<number, number>();
  const armedAfter = new Map<number, number>();
  const stuck = new Map<number, string>();
  /** Each bot's latest changes of goal, with where it stood at each. */
  const minds = new Map<number, { at: number; goal: string; pos: Vec3 }[]>();
  const dithering = new Map<number, string>();
  const log: string[] = [];
  let downs = 0;
  let unarmedDowns = 0;
  let revives = 0;
  let wakes = 0;
  let zoneDeaths = 0;
  let abilities = 0;
  let earlyOut = 0;
  const rounds: number[] = [];
  let draws = 0;
  const firstDowns: number[] = [];
  let opened = false;
  const name = (id: number): string => `${s.sim.actor(id)?.name}#${s.sim.actor(id)?.squad}`;
  /** Who held a real gun before the step: an elimination in the same step empties their hands. */
  const hadGun = new Set<number>();
  while (!s.result && s.time < limit) {
    if (trios) {
      for (const a of s.sim.actors) {
        if (a.life === 'out') continue;
        if (armedWith(a)) hadGun.add(a.id);
        else hadGun.delete(a.id);
      }
    }
    const events = s.step(null);
    for (const e of events) {
      if (e.t === 'hit') {
        involved.set(e.victim, s.time);
        involved.set(e.attacker, s.time);
      } else if (e.t === 'down') {
        if (!opened) {
          opened = true;
          firstDowns.push(s.sim.time);
        }
        downs++;
        if (trios && !hadGun.has(e.victim)) unarmedDowns++;
        log.push(`${s.time.toFixed(0)}s ${name(e.victim)} down by ${e.attacker === null ? e.source : name(e.attacker)}`);
      } else if (e.t === 'elim') {
        if (e.source === 'zone') zoneDeaths++;
        log.push(`${s.time.toFixed(0)}s ${name(e.victim)} out (${e.source})`);
      } else if (e.t === 'revived') revives++;
      else if (e.t === 'returned') log.push(`${s.time.toFixed(0)}s ${name(e.actor)} returned by ${name(e.by)}`);
      else if (e.t === 'squadOut') {
        if (s.time <= EARLY) earlyOut++;
        log.push(`${s.time.toFixed(0)}s squad ${e.squad} out`);
      }
      else if (e.t === 'wakeStart') wakes++;
      else if (e.t === 'ability') abilities++;
      else if (e.t === 'round') {
        if (e.phase === 'end') {
          rounds.push(s.sim.time);
          if (e.winner === null) draws++;
        }
        opened = false;
        anchor.clear();
        minds.clear();
      }
    }
    // Between rounds nothing moves and the clock stands still: sampling then would count one moment over and over.
    if (s.outcome) continue;
    if (Math.round(s.time / DT) % 6 === 0) {
      for (const a of s.sim.actors) {
        const d = a.life === 'alive' && !a.dive ? s.bots.debug(a.id) : null;
        if (!d) {
          minds.delete(a.id);
          continue;
        }
        let h = minds.get(a.id);
        if (!h) minds.set(a.id, (h = []));
        if (h[h.length - 1]?.at === d.changedAt) continue;
        h.push({ at: d.changedAt, goal: d.goal, pos: { ...a.pos } });
        while (d.changedAt - h[0]!.at > DITHER.window) h.shift();
        // A fight is all changes of mind; what counts is a bot nobody is troubling.
        const fighting = s.time - (involved.get(a.id) ?? -100) < 5;
        if (h.length > DITHER.changes && !fighting && !dithering.has(a.id) && h.every((x) => distance(x.pos, a.pos) < DITHER.move)) {
          dithering.set(a.id, `${a.name}${at(a.pos)} t=${s.time.toFixed(0)}s ${[...new Set(h.map((x) => x.goal))].join('/')}`);
        }
      }
    }
    if (Math.round(s.time / DT) % 30 === 0) {
      for (const a of s.sim.actors) {
        if (trios && !a.dive && a.life !== 'out' && !landedAt.has(a.id)) landedAt.set(a.id, s.time);
        if (trios && landedAt.has(a.id) && !armedAfter.has(a.id) && armedWith(a)) {
          armedAfter.set(a.id, s.time - landedAt.get(a.id)!);
        }
        if (a.life !== 'alive' || a.dive || a.interaction || a.heal) {
          anchor.delete(a.id);
          continue;
        }
        const prev = anchor.get(a.id);
        const fighting = s.time - (involved.get(a.id) ?? -100) < 5;
        if (!prev || distance(prev.pos, a.pos) > STUCK_MOVE || fighting) {
          anchor.set(a.id, { pos: { ...a.pos }, waited: 0 });
          continue;
        }
        // Standing still is only a fault for a bot that means to be somewhere else: time spent
        // holding cover or waiting at its mark does not count, however long before a new order.
        const d = s.bots.debug(a.id);
        const goal = d?.path[d.path.length - 1];
        if (!goal || hdistance(goal, a.pos) <= arrivedWithin(d!.goal)) continue;
        prev.waited += 30 * DT;
        if (prev.waited > STUCK_WINDOW && !stuck.has(a.id)) {
          stuck.set(a.id, `${a.name}${at(a.pos)} t=${s.time.toFixed(0)}s ${d!.goal} to ${at(goal)}: ${d!.reason}`);
        }
      }
    }
  }
  const timeout = !s.result || s.result.reason === 'Time limit';
  const m = s.sim.metrics;
  const illegal = m.illegalReturns;
  const lulled = trios && m.longestLull > LONG_LULL;
  const ok = !timeout && stuck.size === 0 && dithering.size === 0 && illegal === 0 && !lulled;
  const winner = s.result ? (s.result.winner === null ? 'draw' : `squad ${s.result.winner}`) : 'UNFINISHED';
  const problems =
    (timeout ? ` TIMEOUT (${s.result?.reason ?? 'no result'})` : '') +
    (stuck.size ? ` STUCK ${[...stuck.values()].join(' | ')}` : '') +
    (dithering.size ? ` DITHERING ${[...dithering.values()].join(' | ')}` : '') +
    (illegal ? ` ILLEGAL RETURNS ${illegal}` : '') +
    (lulled ? ` LONG LULL ${m.longestLull.toFixed(0)}s` : '');
  let line: string;
  let info: Trios | null = null;
  if (trios) {
    const armed = [...armedAfter.values()];
    info = {
      duration: s.time, firstPickup: m.firstPickupAt, firstFight: m.firstFightAt, lull: m.longestLull, earlyOut, phases: m.squadsByPhase,
      contested: m.contestedDrops, third: m.thirdParty, zoneDeaths: m.zoneDeaths, revives: m.revives, returns: m.returns,
      illegal, downs, unarmedDowns, armed, unarmed: s.sim.actors.length - armed.length,
    };
    line =
      `trios seed ${seed}: ${winner} in ${s.time.toFixed(0)}s (${s.result?.reason ?? 'no result'}), ` +
      `first pickup ${clock(m.firstPickupAt)}, first fight ${clock(m.firstFightAt)}, longest lull ${m.longestLull.toFixed(0)}s, ` +
      `squads out by ${EARLY}s ${earlyOut}, squads by phase ${m.squadsByPhase.join('/') || '-'}, contested drops ${m.contestedDrops}, third parties ${m.thirdParty}, ` +
      `downs ${downs} (${unarmedDowns} unarmed), revives ${m.revives}, returns ${m.returns}, zone deaths ${m.zoneDeaths}, ` +
      `armed ${armed.length}/${s.sim.actors.length} (median ${armed.length ? median(armed).toFixed(0) : '-'}s, ` +
      `max ${armed.length ? Math.max(...armed).toFixed(0) : '-'}s after landing), abilities ${abilities}${problems}`;
  } else {
    const wake = s.wakeRecord(); // whole match: the sim's counters only cover the last round
    line =
      `${mode} seed ${seed}: ${winner} in ${s.time.toFixed(0)}s, rounds ${s.round} (${rounds.map((t) => t.toFixed(0)).join('/')}s), downs ${downs}, revives ${revives}, ` +
      `zone deaths ${zoneDeaths}, wakes ${wakes}, follows ${wake.alliedFollows}+${wake.enemyFollows}, missed jumps ${wake.missedJumps}, ` +
      `abilities ${abilities}${problems}`;
  }
  if (showEvents) line += `\n      ${log.join('\n      ')}`;
  return { seed, ok, line, trios: info, rounds, draws, firstDowns };
}

/** Spread of the Trios figures over all the matches played. */
function overall(list: readonly Trios[]): string[] {
  const span = (label: string, values: number[], unit = 's'): string =>
    values.length
      ? `${label}: median ${median(values).toFixed(0)}${unit}, range ${Math.min(...values).toFixed(0)}-${Math.max(...values).toFixed(0)}${unit}`
      : `${label}: none`;
  const sum = (f: (t: Trios) => number): number => list.reduce((n, t) => n + f(t), 0);
  const inWindow = list.filter((t) => t.duration >= 480 && t.duration <= 720).length;
  const downs = sum((t) => t.downs);
  return [
    `trios over ${list.length} matches`,
    `  ${span('duration', list.map((t) => t.duration))}; ${inWindow} of ${list.length} within 8-12 minutes`,
    `  ${span('first pickup', list.flatMap((t) => (t.firstPickup === null ? [] : [t.firstPickup])))}`,
    `  ${span('first fight', list.flatMap((t) => (t.firstFight === null ? [] : [t.firstFight])))}`,
    `  ${span('longest lull', list.map((t) => t.lull))}; over 100s in ${list.filter((t) => t.lull > 100).length}, over ${LONG_LULL}s in ${list.filter((t) => t.lull > LONG_LULL).length}`,
    `  squads out by ${EARLY}s: ${(sum((t) => t.earlyOut) / list.length).toFixed(1)} a match, at most ${Math.max(...list.map((t) => t.earlyOut))}`,
    `  ${span('time to a real gun', list.flatMap((t) => t.armed))}; ${sum((t) => t.unarmed)} bots never found one`,
    `  downs ${downs}, of them ${sum((t) => t.unarmedDowns)} with only the Dart; third parties ${sum((t) => t.third)}; contested drops ${sum((t) => t.contested)}`,
    `  revives ${sum((t) => t.revives)}, returns ${sum((t) => t.returns)}, zone deaths ${sum((t) => t.zoneDeaths)}, illegal returns ${sum((t) => t.illegal)}`,
  ];
}

let failures = 0;
const started = performance.now();
for (const mode of modes) {
  const played: Trios[] = [];
  const rounds: number[] = [];
  const firstDowns: number[] = [];
  let draws = 0;
  for (let i = 0; i < count; i++) {
    const seed = firstSeed + i;
    try {
      const r = play(mode, seed);
      if (!r.ok) failures++;
      if (r.trios) played.push(r.trios);
      else {
        rounds.push(...r.rounds);
        draws += r.draws;
        firstDowns.push(...r.firstDowns);
      }
      console.log(`${r.ok ? 'ok  ' : 'FLAG'} ${r.line}`);
    } catch (err) {
      failures++;
      console.log(`FAIL ${mode} seed ${seed}:`, err);
    }
  }
  if (played.length > 1) console.log(overall(played).join('\n'));
  if (rounds.length > 1) {
    console.log(`${mode} over ${rounds.length} rounds: length median ${median(rounds).toFixed(0)}s, range ${Math.min(...rounds).toFixed(0)}-${Math.max(...rounds).toFixed(0)}s`);
    if (mode === 'skirmish') {
      const share = (n: number): string => `${n} (${((100 * n) / rounds.length).toFixed(0)}%)`;
      console.log(`  reached the salt front at ${SALT_FRONT.startTime}s: ${share(rounds.filter((t) => t > SALT_FRONT.startTime).length)}; draws: ${share(draws)}`);
      if (firstDowns.length) console.log(`  first down: median ${median(firstDowns).toFixed(0)}s into the round`);
    }
  }
}
console.log(`${modes.join(', ') || 'no match modes available'}: ${failures} flagged, ${((performance.now() - started) / 1000).toFixed(1)}s wall time`);
process.exitCode = failures ? 1 : 0;

/**
 * Headless all-bot matches on fixed seeds. Flags matches that do not finish, bots that stop
 * moving for a long time without a fight nearby, illegal returns and crashes. Re-run a failing
 * match with `--seed <n> --count 1`.
 *
 *   npm run matches -- --mode skirmish --count 10 --seed 1 --difficulty normal
 */
import { availableModes } from '../src/app/modes';
import { Session } from '../src/app/session';
import type { ModeId } from '../src/app/contracts';
import { DT } from '../src/config/game';
import { SPECIALIST_IDS } from '../src/config/specialists';
import { distance } from '../src/core/math';
import type { Vec3 } from '../src/core/math';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');

const modes = (args.get('mode') ? [args.get('mode') as ModeId] : availableModes().filter((m) => m === 'skirmish' || m === 'trios'));
const count = Number(args.get('count') ?? 10);
const firstSeed = Number(args.get('seed') ?? 1);
const difficulty = (args.get('difficulty') ?? 'normal') as 'easy' | 'normal' | 'hard';
const squads = Number(args.get('squads') ?? 6);
const thirdParty = args.get('third') === '1';
const LIMIT: Partial<Record<ModeId, number>> = { skirmish: 600, drill: 200, trios: 900 };
const STUCK_WINDOW = 20;

interface Report {
  seed: number;
  ok: boolean;
  line: string;
}

function play(mode: ModeId, seed: number): Report {
  const s = new Session({
    mode, seed, specialist: SPECIALIST_IDS[seed % SPECIALIST_IDS.length]!, difficulty, wakes: true, thirdParty, squads,
    human: false,
  });
  const limit = LIMIT[mode] ?? 600;
  const anchor = new Map<number, { pos: Vec3; since: number }>();
  const stuck = new Set<string>();
  let lastContact = 0;
  let downs = 0;
  let revives = 0;
  let wakes = 0;
  let zoneDeaths = 0;
  let abilities = 0;
  while (!s.result && s.time < limit) {
    const events = s.step(null);
    for (const e of events) {
      if (e.t === 'hit') lastContact = s.time;
      else if (e.t === 'down') downs++;
      else if (e.t === 'revived') revives++;
      else if (e.t === 'wakeStart') wakes++;
      else if (e.t === 'elim' && e.source === 'zone') zoneDeaths++;
      else if (e.t === 'ability') abilities++;
      else if (e.t === 'round') anchor.clear();
    }
    if (Math.round(s.time / DT) % 30 === 0) {
      for (const a of s.sim.actors) {
        if (a.life !== 'alive' || a.dive) {
          anchor.delete(a.id);
          continue;
        }
        const prev = anchor.get(a.id);
        if (!prev || distance(prev.pos, a.pos) > 1.5 || s.time - lastContact < 3) {
          anchor.set(a.id, { pos: { ...a.pos }, since: s.time });
        } else if (s.time - prev.since > STUCK_WINDOW) {
          stuck.add(`${a.name}@(${a.pos.x.toFixed(1)},${a.pos.y.toFixed(1)},${a.pos.z.toFixed(1)})`);
        }
      }
    }
  }
  const timeout = !s.result;
  const illegal = s.sim.metrics.illegalReturns;
  const ok = !timeout && stuck.size === 0 && illegal === 0;
  const winner = s.result ? (s.result.winner === null ? 'draw' : `squad ${s.result.winner}`) : 'UNFINISHED';
  const line =
    `${mode} seed ${seed}: ${winner} in ${s.time.toFixed(0)}s, rounds ${s.round}, downs ${downs}, revives ${revives}, ` +
    `zone deaths ${zoneDeaths}, wakes ${wakes}, follows ${s.sim.metrics.wakeAlliedFollows}+${s.sim.metrics.wakeEnemyFollows}, ` +
    `abilities ${abilities}` +
    (stuck.size ? ` STUCK ${[...stuck].join(' ')}` : '') +
    (illegal ? ` ILLEGAL RETURNS ${illegal}` : '');
  return { seed, ok, line };
}

let failures = 0;
const started = performance.now();
for (const mode of modes) {
  for (let i = 0; i < count; i++) {
    const seed = firstSeed + i;
    try {
      const r = play(mode, seed);
      if (!r.ok) failures++;
      console.log(`${r.ok ? 'ok  ' : 'FLAG'} ${r.line}`);
    } catch (err) {
      failures++;
      console.log(`FAIL ${mode} seed ${seed}:`, err);
    }
  }
}
console.log(`${modes.join(', ') || 'no match modes available'}: ${failures} flagged, ${((performance.now() - started) / 1000).toFixed(1)}s wall time`);
process.exitCode = failures ? 1 : 0;

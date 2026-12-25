/**
 * How long an all-bot Breakwater round lasts. The round has a 90 second target and the salt front
 * starts in at 55 s, so bots that settle most rounds well before then would leave the front, and
 * with it the end of the round, unused.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Session } from '../src/app/session';
import { SPECIALIST_IDS } from '../src/config/specialists';
import { SALT_FRONT } from '../src/config/tuning';

test('bot rounds on Breakwater usually last into the salt front and are rarely drawn', () => {
  const lengths: number[] = [];
  let draws = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = new Session({
      mode: 'skirmish', seed, specialist: SPECIALIST_IDS[seed % SPECIALIST_IDS.length]!, difficulty: 'normal',
      wakes: true, thirdParty: false, squads: 2, human: false,
    });
    while (!s.result && s.time < 900) {
      for (const e of s.step(null)) {
        if (e.t !== 'round' || e.phase !== 'end') continue;
        lengths.push(s.sim.time);
        if (e.winner === null) draws++;
      }
    }
    assert.ok(s.result, `seed ${seed}: the match did not finish`);
  }
  const sorted = [...lengths].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const late = lengths.filter((t) => t > SALT_FRONT.startTime).length;
  const figures = `${lengths.length} rounds, median ${median.toFixed(0)} s, ${late} past ${SALT_FRONT.startTime} s, ${draws} drawn`;
  console.log(`  ${figures}`);
  assert.ok(median >= SALT_FRONT.startTime && median <= 90, figures);
  assert.ok(late > lengths.length / 2, figures);
  assert.ok(draws <= lengths.length / 10, figures);
});

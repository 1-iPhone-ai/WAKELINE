/** Audio cue mapping: the game events that should sound, whether or not any files are supplied. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CUES, cuesFor } from '../src/audio/audio';
import { vec } from '../src/core/math';
import type { GameEvent } from '../src/sim/events';

test('every step of a call-back has its own cue, placed where it happens', () => {
  const pos = vec(3, 0, 4);
  const events: GameEvent[] = [
    { t: 'station', actor: 1, station: 0, phase: 'start', pos },
    { t: 'station', actor: 1, station: 0, phase: 'cancel', pos },
    { t: 'station', actor: 1, station: 0, phase: 'done', pos },
    { t: 'returned', actor: 2, by: 1, pos },
  ];
  const heard = events.map((e) => {
    const cues = cuesFor(e, null);
    assert.equal(cues.length, 1, e.t);
    assert.ok(CUES.includes(cues[0]!.cue), `${cues[0]!.cue} is not listed, so it would not be reported missing`);
    assert.equal(cues[0]!.pos, pos);
    return cues[0]!.cue;
  });
  assert.deepEqual(heard.slice(0, 3), ['station.start', 'station.cancel', 'station.done']);
  // A finished call and the return arrive together, so they must not be the same sound twice.
  assert.equal(new Set(heard).size, heard.length);
});

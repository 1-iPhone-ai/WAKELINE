/** Audio cue mapping: the game events that should sound, whether or not any files are supplied. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CUES, cuesFor } from '../src/audio/audio';
import { WEAPON_IDS } from '../src/config/weapons';
import { vec } from '../src/core/math';
import type { GameEvent, SoundKind } from '../src/sim/events';
import { makeSim } from './helpers';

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

test('every listed cue has an event that plays it', () => {
  const sim = makeSim([{ squad: 0, human: true }, { squad: 1 }]);
  const pos = vec(1, 0, 2);
  const base = { actor: 0, pos } as const;
  const kinds: SoundKind[] = ['jump', 'land', 'slide', 'mantle', 'vault', 'rebound', 'cableOn', 'cableOff', 'draw', 'holster', 'melee', 'throw', 'climb'];
  const hit = { attacker: 1, victim: 0, amount: 10, source: 'latch', pos } as const;
  const device = { device: 7, kind: 'sensor', pos, squad: 0 } as const;
  const events: GameEvent[] = [
    ...[4, 14, 24].map((loud): GameEvent => ({ t: 'footstep', ...base, loud })),
    ...kinds.map((kind): GameEvent => ({ t: 'sound', ...base, kind, loud: 14 })),
    ...WEAPON_IDS.map((weapon): GameEvent => ({ t: 'shot', ...base, weapon, dir: vec(0, 0, -1) })),
    { t: 'wakeStart', wake: 1, creator: 0, pos },
    { t: 'wakeRide', wake: 1, rider: 1, allied: false },
    { t: 'reload', actor: 0, phase: 'start' },
    { t: 'dryFire', actor: 0 },
    { t: 'hit', ...hit, part: 'body', shield: 0, health: 10 },
    { t: 'hit', ...hit, part: 'body', shield: 10, health: 0 },
    { t: 'hit', ...hit, part: 'head', shield: 0, health: 10 },
    { t: 'shieldBreak', attacker: 1, victim: 0, pos },
    { t: 'down', victim: 0, attacker: 1, source: 'latch', pos },
    { t: 'elim', victim: 0, attacker: 1, source: 'latch', pos },
    { t: 'reviveStart', actor: 0, target: 1, pos },
    { t: 'revived', actor: 1, by: 0, pos },
    { t: 'heal', ...base, kind: 'cell', phase: 'start' },
    { t: 'heal', ...base, kind: 'cell', phase: 'done' },
    { t: 'explosion', pos, owner: 0 },
    { t: 'cloud', pos, owner: 0 },
    { t: 'device', ...device, phase: 'deploy' },
    { t: 'device', ...device, phase: 'destroyed' },
    { t: 'trip', device: 7, pos, dir: vec(1, 0, 0), squad: 0 },
    { t: 'sensor', device: 7, pos, squad: 0 },
    { t: 'ping', ping: 3, squad: 0, author: 0 },
    { t: 'door', id: 0, open: true, broken: false, pos },
    { t: 'pickup', ...base, item: { type: 'consumable', kind: 'cell', count: 1 } },
    { t: 'station', actor: 0, station: 0, phase: 'start', pos },
    { t: 'station', actor: 0, station: 0, phase: 'cancel', pos },
    { t: 'station', actor: 0, station: 0, phase: 'done', pos },
    { t: 'returned', actor: 1, by: 0, pos },
    { t: 'zone', phase: 1 },
    { t: 'round', phase: 'start', round: 1, winner: null },
    { t: 'round', phase: 'end', round: 1, winner: 0 },
  ];
  const heard = new Set(events.flatMap((e) => cuesFor(e, sim)).map((c) => c.cue));
  assert.deepEqual(CUES.filter((c) => !heard.has(c)), [], 'listed cues no event would ever play');
  assert.deepEqual([...heard].filter((c) => !CUES.includes(c)), [], 'cues played but never listed as missing');
});

test('squad reports and marks are heard by their own squad only', () => {
  const pos = vec(0, 0, 0);
  assert.equal(cuesFor({ t: 'sensor', device: 1, pos, squad: 2 }, null)[0]!.squad, 2);
  assert.equal(cuesFor({ t: 'ping', ping: 1, squad: 1, author: 0 }, null)[0]!.squad, 1);
  assert.equal(cuesFor({ t: 'explosion', pos, owner: 0 }, null)[0]!.squad, undefined);
});

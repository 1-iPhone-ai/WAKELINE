/** What the menus say about a Trios size: which basin it plays on, and whether it is experimental. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basinPhrase, experimentalSize, playsWideBasin, sizeLabel, squadCount } from '../src/maps/trios-maps';
import { triosBlurb } from '../src/ui/screens/title';

/** The squad counts the settings offer. */
const CHOICES = [3, 4, 6, 9, 12, 16, 20];

test('every size the settings offer says how many play and on which basin', () => {
  assert.deepEqual(CHOICES.map(sizeLabel), [
    '3 squads · 9 players · Basin',
    '4 squads · 12 players · Basin',
    '6 squads · 18 players · Basin',
    '9 squads · 27 players · Wide Basin (experimental)',
    '12 squads · 36 players · Wide Basin (experimental)',
    '16 squads · 48 players · Wide Basin (experimental)',
    '20 squads · 60 players · Wide Basin (experimental)',
  ]);
});

test('36 to 60 players are experimental and on the wide basin; the standard 18 are neither', () => {
  for (let n = 12; n <= 20; n++) assert.ok(experimentalSize(n) && playsWideBasin(n), `${n} squads`);
  assert.ok(!experimentalSize(6) && !playsWideBasin(6));
  // Seven and eight squads stay on the small basin, and are still sizes nobody has played.
  assert.ok(experimentalSize(8) && !playsWideBasin(8));
});

test('a saved squad count out of range is read as the rules read it', () => {
  assert.deepEqual([0, Number.NaN, 1, 40, 12.9].map(squadCount), [6, 6, 2, 20, 12]);
});

test('the title says which basin the next match is played on', () => {
  assert.equal(triosBlurb(6), '6 squads of three on the salt basin. Last squad standing.');
  assert.equal(triosBlurb(12), '12 squads of three on the wide basin. Experimental size.');
  assert.equal(basinPhrase(20), 'the wide basin');
});

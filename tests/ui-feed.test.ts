/** The squad news feed: who hears of which elimination. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vec } from '../src/core/math';
import type { GameEvent } from '../src/sim/events';
import { createSkirmishRules } from '../src/sim/modes/skirmish';
import { Sim } from '../src/sim/sim';
import { buildBreakwaterMap } from '../src/maps/breakwater';
import { Feed } from '../src/ui/hud/feed';
import type { HudFrame } from '../src/ui/hud/types';

Object.assign(globalThis, { document: { createElement: () => ({ style: {}, setAttribute: () => {}, append: () => {} }) } });

test('in Breakwater an enemy lost to the salt or to a third squad is news too', () => {
  const sim = new Sim(buildBreakwaterMap(), createSkirmishRules({
    specialist: 'skiff', human: true, thirdParty: false, squads: 2, drill: false, round: 1, score: [],
  }), 1);
  const [me, mate, , foe] = sim.actors;
  const line = (attacker: number | null): string | undefined => {
    const e: GameEvent = { t: 'elim', victim: foe!.id, attacker, source: 'zone', pos: vec(0, 0, 0) };
    const feed = new Feed() as unknown as { line(f: HudFrame, e: GameEvent): { text: string } | null };
    return feed.line({ sim, me: me!, self: true } as unknown as HudFrame, e)?.text;
  };
  assert.equal(line(null), `${foe!.name} was eliminated`);
  assert.equal(line(mate!.id), `${mate!.name} eliminated ${foe!.name}`);
  // Your own kill is shown by the reticle.
  assert.equal(line(me!.id), undefined);
});

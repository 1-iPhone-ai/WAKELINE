/** Registry of playable modes. A mode appears in the menu only once it is registered here. */
import { buildBasinMap } from '../maps/basin';
import { buildBreakwaterMap } from '../maps/breakwater';
import { buildRangeMap } from '../maps/range';
import type { ModeRules, RulesSetup } from '../sim/mode';
import { createRangeRules } from '../sim/modes/range';
import { createSkirmishRules } from '../sim/modes/skirmish';
import { createTriosRules } from '../sim/modes/trios';
import type { MapDef } from '../world/map';
import type { ModeId } from './contracts';

export interface ModeDefinition {
  map(): MapDef;
  rules(setup: RulesSetup): ModeRules;
  /** Round wins needed to take the match (2 = best of three). */
  roundsToWin: number;
  /** Seconds between rounds. */
  intermission: number;
  /** Upper bound on rounds, counting replayed draws. */
  maxRounds: number;
}

// Every round asks for the map, and bot navigation is baked once per map object.
let breakwaterMap: MapDef | null = null;
const breakwater = (): MapDef => (breakwaterMap ??= buildBreakwaterMap());
// The basin's navigation takes a couple of seconds to bake, so every match shares one map object.
let basinMap: MapDef | null = null;
const basin = (): MapDef => (basinMap ??= buildBasinMap());

export const MODE_DEFS: Partial<Record<ModeId, ModeDefinition>> = {
  range: { map: buildRangeMap, rules: createRangeRules, roundsToWin: 1, intermission: 0, maxRounds: 1 },
  // Best of three with mirrored spawns. Draws replay, within a limit.
  skirmish: { map: breakwater, rules: createSkirmishRules, roundsToWin: 2, intermission: 4, maxRounds: 6 },
  drill: { map: breakwater, rules: createSkirmishRules, roundsToWin: 1, intermission: 0, maxRounds: 1 },
  // One drop, one match.
  trios: { map: basin, rules: createTriosRules, roundsToWin: 1, intermission: 0, maxRounds: 1 },
};

export const availableModes = (): ModeId[] =>
  (['range', 'skirmish', 'drill', 'trios'] as const).filter((m) => MODE_DEFS[m] !== undefined);

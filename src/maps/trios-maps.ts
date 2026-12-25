/**
 * Which basin a Trios match is played on, by its number of squads, and what the menus call it. No
 * map is built here: the menus and the app both ask.
 */
import { TRIOS } from '../config/tuning';
import { clamp } from '../core/math';

/** From this many squads the match is played on the wide basin, 800 m across; below it, on 550 m. */
export const WIDE_FROM_SQUADS = 9;

/** The squad count a saved setting is played with: the Trios rules take 2 to 20, and none set means six. */
export const squadCount = (squads: number): number => clamp(Math.floor(squads) || TRIOS.squads, 2, 20);

export const playsWideBasin = (squads: number): boolean => squadCount(squads) >= WIDE_FROM_SQUADS;

/** More than six squads (18 players) has had no playtest: the menus say so. */
export const experimentalSize = (squads: number): boolean => squadCount(squads) > TRIOS.squads;

/** How a sentence names the ground: "on the wide basin". */
export const basinPhrase = (squads: number): string => (playsWideBasin(squads) ? 'the wide basin' : 'the salt basin');

/** A squad-count choice as the settings list it. */
export function sizeLabel(squads: number): string {
  const n = squadCount(squads);
  const map = playsWideBasin(n) ? 'Wide Basin' : 'Basin';
  return `${n} squads · ${n * 3} players · ${map}${experimentalSize(n) ? ' (experimental)' : ''}`;
}

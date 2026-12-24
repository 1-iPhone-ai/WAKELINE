/** Which launch station to take a carried flight log to: public places, judged on what is known. */
import { hdistance } from '../../core/math';
import type { Station } from '../../world/map';
import type { Ctx } from '../behaviors';
import { outside } from '../tactics';

/** Metres of detour each drawback is worth. */
const SALT = 250;
const CLOSING = 120;
const WATCHED = 80;

export function chooseStation(c: Ctx): Station | null {
  const { sim, me } = c;
  const z = sim.zone;
  let best: Station | null = null;
  let bestCost = Infinity;
  for (const s of sim.map.stations) {
    if (c.stash.avoided(`t${s.id}`, sim.time)) continue;
    let cost = hdistance(me.pos, s.pos);
    if (z?.active) {
      if (outside(z.current, s.pos, 2)) cost += SALT;
      else if (z.shrinkStart !== Infinity && outside(z.next, s.pos, 0) && z.shrinkStart - sim.time < 40) cost += CLOSING;
    }
    if (c.threats.some((t) => sim.time - t.updatedAt < 8 && hdistance(t.pos, s.pos) < 30)) cost += WATCHED;
    if (cost < bestCost && c.reachable(s.pos)) {
      bestCost = cost;
      best = s;
    }
  }
  return best;
}

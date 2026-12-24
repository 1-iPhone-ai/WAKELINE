/**
 * The Basin: the Trios map, a dry sea bed 550 m across. Six districts stand on a hexagon round
 * a grounded barge. Neighbours are joined by an open causeway and a slower covered way, and six
 * straight wake lanes run to the middle.
 */
import { vec } from '../core/math';
import { MapBuilder } from '../world/map';
import type { MapDef } from '../world/map';
import { cradle } from './basin/cradle';
import { fans } from './basin/fans';
import { HALF, ground } from './basin/ground';
import type { Patch } from './basin/ground';
import { hulk } from './basin/hulk';
import { kiln } from './basin/kiln';
import { Plot } from './basin/kit';
import type { Pit } from './basin/kit';
import { CRADLE, FANS, KILN, LANES, MARKET, SLUICE, YARD } from './basin/layout';
import type { District } from './basin/layout';
import { market } from './basin/market';
import { routes } from './basin/routes';
import { scatter } from './basin/scatter';
import { sluice } from './basin/sluice';
import { yard } from './basin/yard';

export { LANES, STATIONS } from './basin/layout';

/** Clockwise from the north, as the skyline beyond the rim shows them. */
const BUILDS: readonly (readonly [District, (p: Plot) => void])[] = [
  [YARD, yard],
  [KILN, kiln],
  [SLUICE, sluice],
  [MARKET, market],
  [FANS, fans],
  [CRADLE, cradle],
];

export const DISTRICTS: readonly District[] = BUILDS.map(([d]) => d);

/** Radius of a district's named area. */
const AREA = 48;

/** Floors laid in something other than salt. */
function patches(): Patch[] {
  const at = (d: District, hx: number, hz: number, mat: Patch['mat']): Patch => ({ x0: d.x - hx, z0: d.z - hz, x1: d.x + hx, z1: d.z + hz, mat });
  return [at(MARKET, 36, 36, 'tile'), at(YARD, 30, 40, 'concrete'), at(SLUICE, 46, 36, 'concrete'), at(KILN, 30, 24, 'tile'), at(CRADLE, 31, 17, 'concrete')];
}

/** One named sign where each wake lane leaves its district. */
function signs(b: MapBuilder): void {
  DISTRICTS.forEach((d) => {
    const lane = LANES.find((s) => Math.hypot(s.a[0] - d.x, s.a[1] - d.z) < 60)!;
    const dx = lane.b[0] - lane.a[0];
    const dz = lane.b[1] - lane.a[1];
    const len = Math.hypot(dx, dz);
    b.marker(lane.a[0] - (dz / len) * 7, 4, lane.a[1] + (dx / len) * 7, d.name, '#f2a63c');
  });
}

export function buildBasinMap(): MapDef {
  const b = new MapBuilder('basin', 'The Basin', { min: vec(-HALF, -12, -HALF), max: vec(HALF, 40, HALF) });
  const pits: Pit[] = [];
  for (const [d, build] of BUILDS) {
    build(new Plot(b, d.x, d.z, pits, d.name));
    b.area(d.name, d.x, 0, d.z, AREA);
  }
  const open = new Plot(b, 0, 0, pits);
  hulk(open);
  routes(open);
  scatter(open);
  signs(b);
  ground(b, pits, patches());
  b.map.sky = { top: '#5b8fb6', horizon: '#f1e8d8', fogNear: 170, fogFar: 880 };
  return b.build();
}

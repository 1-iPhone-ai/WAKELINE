/**
 * The Wide Basin, for nine to twenty squads: the basin's six districts, barge and routes unchanged
 * in the middle, and six more districts on an outer ring, 800 m from rim to rim. Each outer
 * district is joined to its two inner neighbours, one way open and one covered, and to the next.
 */
import { vec } from '../core/math';
import { MapBuilder } from '../world/map';
import type { MapDef } from '../world/map';
import { cradle } from './basin/cradle';
import { fans } from './basin/fans';
import { ground } from './basin/ground';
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
import { blades } from './great-basin/blades';
import {
  BLADES, GREAT_CLIFF, GREAT_CLIFF_FOOT, GREAT_HALF, GREAT_RIM, LOFT, OUTER_CAUSEWAYS, OUTER_GALLERIES, OUTER_STATIONS, OUTER_TRENCHES, PONTOON, QUAY, STEPWELL, TANKS,
} from './great-basin/layout';
import { loft } from './great-basin/loft';
import { pontoon } from './great-basin/pontoon';
import { quay } from './great-basin/quay';
import { ringScatter, underOuter } from './great-basin/scatter';
import { stepwell } from './great-basin/stepwell';
import { tanks } from './great-basin/tanks';

type Build = readonly [District, (p: Plot) => void];

/** The inner six, then the outer six, each ring clockwise from the north. */
const INNER: readonly Build[] = [
  [YARD, yard],
  [KILN, kiln],
  [SLUICE, sluice],
  [MARKET, market],
  [FANS, fans],
  [CRADLE, cradle],
];
const OUTER: readonly Build[] = [
  [QUAY, quay],
  [TANKS, tanks],
  [LOFT, loft],
  [BLADES, blades],
  [STEPWELL, stepwell],
  [PONTOON, pontoon],
];

export const GREAT_DISTRICTS: readonly District[] = [...INNER, ...OUTER].map(([d]) => d);

/** Radius of a district's named area. */
const AREA = 48;

/** Floors laid in something other than salt: the inner ones as the basin lays them. */
function patches(): Patch[] {
  const at = (d: District, hx: number, hz: number, mat: Patch['mat']): Patch => ({ x0: d.x - hx, z0: d.z - hz, x1: d.x + hx, z1: d.z + hz, mat });
  return [
    at(MARKET, 36, 36, 'tile'), at(YARD, 30, 40, 'concrete'), at(SLUICE, 46, 36, 'concrete'), at(KILN, 30, 24, 'tile'), at(CRADLE, 31, 17, 'concrete'),
    at(QUAY, 45, 42, 'concrete'), at(TANKS, 38, 38, 'tile'), at(LOFT, 34, 33, 'concrete'), at(BLADES, 26, 24, 'concrete'),
    at(STEPWELL, 24, 24, 'tile'), at(PONTOON, 40, 32, 'concrete'),
  ];
}

/** A named sign where each inner wake lane, and each outer causeway, leaves its district. */
function signs(b: MapBuilder): void {
  const sign = (d: District, a: readonly [number, number], c: readonly [number, number]): void => {
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    b.marker(a[0] - ((c[1] - a[1]) / len) * 7, 4, a[1] + ((c[0] - a[0]) / len) * 7, d.name, '#f2a63c');
  };
  const from = (d: District, a: readonly [number, number]): boolean => Math.hypot(a[0] - d.x, a[1] - d.z) < 60;
  for (const [d] of INNER) {
    const lane = LANES.find((s) => from(d, s.a))!;
    sign(d, lane.a, lane.b);
  }
  for (const [d] of OUTER) {
    const way = OUTER_CAUSEWAYS.find((s) => from(d, s.a) || from(d, s.b))!;
    if (from(d, way.a)) sign(d, way.a, way.b);
    else sign(d, way.b, way.a);
  }
}

export function buildGreatBasinMap(): MapDef {
  const b = new MapBuilder('great-basin', 'The Wide Basin', { min: vec(-GREAT_HALF, -12, -GREAT_HALF), max: vec(GREAT_HALF, 40, GREAT_HALF) });
  const pits: Pit[] = [];
  for (const [d, build] of [...INNER, ...OUTER]) {
    build(new Plot(b, d.x, d.z, pits, d.name));
    b.area(d.name, d.x, 0, d.z, AREA);
  }
  const open = new Plot(b, 0, 0, pits);
  hulk(open);
  routes(open);
  routes(open, { causeways: OUTER_CAUSEWAYS, lanes: [], galleries: OUTER_GALLERIES, trenches: OUTER_TRENCHES, stations: OUTER_STATIONS });
  ringScatter(open, scatter(open, underOuter));
  signs(b);
  ground(b, pits, patches(), GREAT_HALF, GREAT_RIM, GREAT_CLIFF, GREAT_CLIFF_FOOT);
  b.map.sky = { top: '#5b8fb6', horizon: '#f1e8d8', fogNear: 220, fogFar: 1150 };
  return b.build();
}

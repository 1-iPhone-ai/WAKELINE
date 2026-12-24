/**
 * Where things lie in the basin, in world metres (x east, z south). Districts sit on a hexagon
 * that matches the skyline drawn beyond the rim; the routes join them.
 */

export type Point = readonly [number, number];

export interface Segment {
  a: Point;
  b: Point;
  /** Raise a causeway's paint by this much, where it overlaps another's. */
  lift?: number;
}

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, z0, x1, z1 });

export interface District {
  name: string;
  x: number;
  z: number;
  /** Ground the district's own buildings cover. */
  footprint: Rect;
}

export const YARD: District = { name: 'Breakwater Yard', x: 60, z: -165, footprint: rect(18, -207, 102, -123) };
export const KILN: District = { name: 'Kiln Row', x: 170, z: -30, footprint: rect(131, -72, 209, 12) };
export const SLUICE: District = { name: 'Sluice Nine', x: 115, z: 130, footprint: rect(67, 92, 163, 168) };
export const MARKET: District = { name: 'Dry Market', x: -60, z: 165, footprint: rect(-98, 127, -22, 203) };
export const FANS: District = { name: 'Salt Fans', x: -170, z: 30, footprint: rect(-214, -16, -124, 76) };
export const CRADLE: District = { name: 'Cradle', x: -110, z: -135, footprint: rect(-154, -174, -66, -96) };
/** The wreck in the middle. Not a district: nothing is stocked there. */
export const HULK: Rect = rect(-24, -14, 24, 16);

/** The fast way from each district to the next: open ground, long sight lines. */
export const CAUSEWAYS: readonly Segment[] = [
  { a: [85, -125], b: [135, -60] },
  { a: [150, 12], b: [125, 88] },
  { a: [72, 145], b: [-20, 160] },
  { a: [-95, 125], b: [-150, 70] },
  { a: [-158, -22], b: [-125, -92] },
  { a: [-62, -148], b: [18, -160] },
];

/** Six straight wake lanes from the districts toward the Hulk. */
export const LANES: readonly Segment[] = [
  { a: [43, -118], b: [9.6, -26] },
  { a: [121, -21], b: [27.6, -4.9] },
  { a: [82, 93], b: [18.5, 21] },
  { a: [-43, 118], b: [-9.5, 26.2] },
  { a: [-121, 21], b: [-27.6, 4.9] },
  { a: [-78, -96], b: [-17.7, -21.7] },
];

/** Legs of the covered galleries that run outside four of the causeways. All axis-aligned. */
export const GALLERIES: readonly Segment[] = [
  { a: [104, -190], b: [192, -190] },
  { a: [200, -180], b: [200, -80] },
  { a: [200, 20], b: [200, 120] },
  { a: [196, 130], b: [164, 130] },
  { a: [100, 170], b: [100, 208] },
  { a: [94, 215], b: [-16, 215] },
  { a: [-205, -24], b: [-205, -132] },
  { a: [-198, -140], b: [-156, -140] },
];

/** A sunken route: its legs, its ramps out and the plates that roof part of it. */
export interface Trench {
  legs: readonly Rect[];
  ramps: readonly (Rect & { up: 'x+' | 'x-' | 'z+' | 'z-' })[];
  plates: readonly Rect[];
}

/** Covered ways outside the other two causeways. */
export const TRENCHES: readonly Trench[] = [
  {
    legs: [rect(-92, -206, -40, -202), rect(-44, -226, -40, -202), rect(-44, -226, 10, -222)],
    ramps: [
      { ...rect(-92, -206, -85, -202), up: 'x-' },
      { ...rect(3, -226, 10, -222), up: 'x+' },
      { ...rect(-69, -206, -62, -204), up: 'x-' },
      { ...rect(-21, -224, -14, -222), up: 'x+' },
    ],
    plates: [rect(-58, -206, -50, -202), rect(-34, -226, -25, -222), rect(-10, -226, -2, -222), rect(-44, -217, -40, -211)],
  },
  {
    legs: [rect(-150, 176, -110, 180), rect(-150, 140, -146, 180), rect(-180, 140, -146, 144), rect(-180, 92, -176, 144)],
    ramps: [
      { ...rect(-117, 176, -110, 180), up: 'x+' },
      { ...rect(-180, 92, -176, 99), up: 'z-' },
      { ...rect(-133, 178, -126, 180), up: 'x+' },
      { ...rect(-148, 155, -146, 162), up: 'z+' },
      { ...rect(-178, 117, -176, 124), up: 'z-' },
    ],
    plates: [rect(-143, 176, -135, 180), rect(-180, 106, -176, 114), rect(-180, 130, -176, 137), rect(-168, 140, -158, 144)],
  },
];

/** Launch stations: out in the open, beside the causeways and the Hulk. */
export const STATIONS: readonly Point[] = [
  [104, -87],
  [130, 47],
  [25, 145],
  [-116, 92],
  [-134, -54],
  [-21, -146],
  [0, 40],
];

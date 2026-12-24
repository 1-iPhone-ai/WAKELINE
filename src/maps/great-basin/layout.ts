/**
 * The outer ring of the wide basin, in world metres (x east, z south). Six more districts lie
 * outside the inner six, in the gaps between them, each joined to its two inner neighbours and to
 * the next one round the ring.
 */
import type { District, Point, Rect, Segment, Trench } from '../basin/layout';

/** Half the side of the square basin, and the inner foot of its rim cliffs. */
export const GREAT_HALF = 400;
export const GREAT_RIM = 387;
/** The rim cliffs: their height, and the upright foot they stand on. Nothing walks up them. */
export const GREAT_CLIFF = 16;
export const GREAT_CLIFF_FOOT = 1.5;

const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, z0, x1, z1 });

export const QUAY: District = { name: 'Gantry Quay', x: 250, z: -212, footprint: rect(206, -256, 296, -168) };
export const TANKS: District = { name: 'Brine Tanks', x: 292, z: 104, footprint: rect(248, 60, 336, 148) };
export const LOFT: District = { name: 'Sail Loft', x: 56, z: 300, footprint: rect(12, 262, 100, 338) };
export const BLADES: District = { name: 'Blade Field', x: -250, z: 210, footprint: rect(-294, 166, -206, 254) };
export const STEPWELL: District = { name: 'Stepwell', x: -292, z: -104, footprint: rect(-334, -146, -250, -62) };
export const PONTOON: District = { name: 'Pontoon Reach', x: -56, z: -300, footprint: rect(-100, -340, -12, -260) };

/**
 * Open ways: paved, quick and exposed. One runs from each outer district to one of its inner
 * neighbours, and three more run round the ring.
 */
export const OUTER_CAUSEWAYS: readonly Segment[] = [
  { a: [204, -224], b: [108, -200] },
  { a: [212, -6], b: [262, 60] },
  { a: [128, 172], b: [94, 258] },
  { a: [-102, 196], b: [-204, 218] },
  // Stops short of Stepwell: a longer run would set a pennant plinth into its south-east hut.
  { a: [-216, -22], b: [-267.5, -59.6] },
  { a: [-112, -178], b: [-74, -258] },
  // Round the ring: Gantry Quay to Brine Tanks, Sail Loft to Blade Field, Stepwell to Pontoon Reach.
  { a: [268, -164], b: [304, 56] },
  { a: [10, 318], b: [-202, 246] },
  { a: [-292, -150], b: [-235, -240] },
  // Laid a little proud of the length it joins, so that the paving does not flicker at the bend.
  { a: [-235, -240], b: [-102, -302], lift: 0.015 },
];

/** Roofed galleries for the other inner neighbour of four districts, and down the west side. */
export const OUTER_GALLERIES: readonly Segment[] = [
  { a: [222, -162], b: [222, -66] },
  { a: [8, 286], b: [-44, 286] },
  { a: [-50, 280], b: [-50, 212] },
  { a: [-222, 162], b: [-222, 44] },
  { a: [-8, -300], b: [40, -300] },
  { a: [42, -294], b: [42, -212] },
  { a: [-300, 160], b: [-300, -58] },
];

/** Sunken ways for the rest. All ramps out are walkable. */
export const OUTER_TRENCHES: readonly Trench[] = [
  // Brine Tanks to Sluice Nine.
  {
    legs: [rect(170, 148, 246, 152)],
    ramps: [
      { ...rect(239, 148, 246, 152), up: 'x+' },
      { ...rect(170, 148, 177, 152), up: 'x-' },
      { ...rect(205, 148, 212, 150), up: 'x+' },
    ],
    plates: [rect(186, 148, 194, 152), rect(222, 148, 231, 152)],
  },
  // Brine Tanks to Sail Loft, round the south-east corner.
  {
    legs: [rect(298, 152, 302, 292), rect(104, 288, 302, 292)],
    ramps: [
      { ...rect(298, 152, 302, 159), up: 'z-' },
      { ...rect(104, 288, 111, 292), up: 'x-' },
      { ...rect(298, 215, 300, 222), up: 'z+' },
      { ...rect(195, 290, 202, 292), up: 'x+' },
    ],
    plates: [rect(298, 180, 302, 188), rect(298, 250, 302, 258), rect(150, 288, 158, 292), rect(240, 288, 248, 292)],
  },
  // Stepwell to Cradle.
  {
    legs: [rect(-246, -162, -158, -158)],
    ramps: [
      { ...rect(-246, -162, -239, -158), up: 'x-' },
      { ...rect(-165, -162, -158, -158), up: 'x+' },
      { ...rect(-205, -160, -198, -158), up: 'x-' },
    ],
    plates: [rect(-230, -162, -222, -158), rect(-188, -162, -180, -158)],
  },
  // Pontoon Reach to Gantry Quay, along the north.
  {
    legs: [rect(-8, -324, 150, -320), rect(146, -324, 150, -252), rect(146, -256, 204, -252)],
    ramps: [
      { ...rect(-8, -324, -1, -320), up: 'x-' },
      { ...rect(197, -256, 204, -252), up: 'x+' },
      { ...rect(70, -324, 77, -322), up: 'x+' },
      { ...rect(146, -292, 148, -285), up: 'z-' },
    ],
    plates: [rect(20, -324, 28, -320), rect(110, -324, 118, -320), rect(146, -276, 150, -268), rect(165, -256, 173, -252)],
  },
];

/** Launch stations out in the ring, numbered after the inner seven. */
export const OUTER_STATIONS: readonly Point[] = [
  [192, -240],
  [262, 36],
  [212, 252],
  [62, 240],
  [-180, 238],
  [-262, -30],
  [-214, -234],
  [-132, -264],
];

/** Landmarks in the corners and along the sides, like the inner ones. */
export const OUTER_MOUNDS: readonly (readonly [number, number, 'x' | 'z', number])[] = [
  [350, -340, 'z', 30], [-350, -340, 'z', 30], [345, 345, 'x', 34], [-335, 340, 'z', 30],
  [365, -50, 'z', 34], [-362, 30, 'z', 26], [-140, 355, 'x', 28], [170, -362, 'x', 26],
  // Where the ways leave a wide bare patch: short of the Sail Loft, and west of Salt Fans.
  [42, 234, 'x', 22], [-262, 14, 'z', 20],
];
export const OUTER_WRECKS: readonly (readonly [number, number, 'x' | 'z'])[] = [
  [250, 348, 'x'], [-352, -232, 'z'], [342, -122, 'z'], [-190, -355, 'x'],
];

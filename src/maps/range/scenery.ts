/**
 * Visual-only dressing for the range: the abandoned wave plants, saffron sails, trail lights and
 * the wall of charged salt beyond the berm. Decor never blocks, so anything within reach of the
 * player is either flat on the ground, above head height or backed by a brush in range.ts.
 *
 * Decor conventions: `pos` is the centre and `size` the full extents. Cylinders stand upright
 * (size.x = diameter), rollers lie along local x, sails and vanes face local z, chevrons point
 * toward local -z (the same direction an actor with that yaw faces). A `light` is a lamp with a
 * glow several times its longest side, so it is only used for small or tall, thin things.
 */
import { vec } from '../../core/math';
import type { Material } from '../../world/brush';
import type { Decor, MapBuilder } from '../../world/map';

export function chevron(b: MapBuilder, x: number, y: number, z: number, yaw: number, mat: Material = 'marker'): void {
  b.decor({ kind: 'chevron', pos: vec(x, y + 0.02, z), size: vec(0.9, 0.02, 0.7), yaw, mat });
}

/** Chevrons every `step` meters along a straight line, pointing in the direction of travel. */
export function chevronTrail(b: MapBuilder, x0: number, z0: number, x1: number, z1: number, y: number, step: number, mat: Material = 'marker'): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dx, -dz);
  for (let d = 0; d <= len; d += step) chevron(b, x0 + (dx * d) / len, y, z0 + (dz * d) / len, yaw, mat);
}

/** A flat painted stripe (axis aligned). */
export function stripe(b: MapBuilder, x0: number, z0: number, x1: number, z1: number, y: number, mat: Material = 'teal', height = 0.02): void {
  b.decor({
    kind: 'box', pos: vec((x0 + x1) / 2, y + height / 2 + 0.005, (z0 + z1) / 2),
    size: vec(Math.max(0.08, Math.abs(x1 - x0)), height, Math.max(0.08, Math.abs(z1 - z0))), mat,
  });
}

/** A paved patch: thick enough not to shimmer against the floor, thin enough to be flat. */
export function pave(b: MapBuilder, x0: number, z0: number, x1: number, z1: number, mat: Material): void {
  // Short slabs: one very long face samples its texture poorly at grazing angles.
  const slabs = Math.ceil((z1 - z0) / 4);
  const length = (z1 - z0) / slabs;
  for (let i = 0; i < slabs; i++) {
    b.decor({ kind: 'box', pos: vec((x0 + x1) / 2, 0.006, z0 + (i + 0.5) * length), size: vec(x1 - x0, 0.012, length), mat });
  }
}

const SEGMENTS: Readonly<Record<string, string>> = { '0': 'abcdef', '2': 'abged', '5': 'afgcd', '7': 'abc' };

/**
 * Block numerals (and a lowercase m) on a face that looks toward -x, reading along +z, so a
 * distance stays legible from the firing line. `y`, `z` are the centre of the text.
 */
export function paintDistance(b: MapBuilder, x: number, y: number, z: number, text: string, height: number, mat: Material = 'steel'): void {
  const t = height * 0.15;
  const gap = height * 0.2;
  const digit = height * 0.55;
  const unit = height * 0.6;
  const bar = (y0: number, y1: number, z0: number, z1: number) =>
    b.decor({ kind: 'box', pos: vec(x, y + (y0 + y1) / 2, (z0 + z1) / 2), size: vec(0.05, y1 - y0, z1 - z0), mat });
  let width = -gap;
  for (const c of text) width += (c === 'm' ? unit : digit) + gap;
  let left = z - width / 2;
  const h = height / 2;
  for (const c of text) {
    if (c === 'm') {
      const top = -h + height * 0.62;
      bar(top - t, top, left, left + unit);
      for (const at of [0, (unit - t) / 2, unit - t]) bar(-h, top - t, left + at, left + at + t);
      left += unit + gap;
      continue;
    }
    const on = SEGMENTS[c] ?? '';
    const has = (s: string) => on.includes(s);
    if (has('a')) bar(h - t, h, left, left + digit);
    if (has('g')) bar(-t / 2, t / 2, left, left + digit);
    if (has('d')) bar(-h, -h + t, left, left + digit);
    // Uprights stop at whichever crossbars exist, so faces never overlap or leave holes.
    const upper: [number, number] = [has('g') ? t / 2 : 0, has('a') ? h - t : h];
    const lower: [number, number] = [has('d') ? -h + t : -h, has('g') ? -t / 2 : 0];
    if (has('f')) bar(...upper, left, left + t);
    if (has('b')) bar(...upper, left + digit - t, left + digit);
    if (has('e')) bar(...lower, left, left + t);
    if (has('c')) bar(...lower, left + digit - t, left + digit);
    left += digit + gap;
  }
}

export function lamp(b: MapBuilder, x: number, y: number, z: number, size = 0.18, mat: Material = 'teal'): void {
  b.decor({ kind: 'light', pos: vec(x, y, z), size: vec(size, size, size), mat });
}

/** A saffron sail hung from a mast; the mast base is a thin solid post. */
export function sailMast(b: MapBuilder, x: number, z: number, height: number, yaw: number): void {
  b.box(x - 0.14, 0, z - 0.14, x + 0.14, height, z + 0.14, 'steel');
  const w = height * 0.45;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  b.decor({ kind: 'sail', pos: vec(x + (c * w) / 2, height * 0.68, z - (s * w) / 2), size: vec(w, height * 0.55, 0.06), yaw, mat: 'saffron', anim: 'cloth' });
  b.decor({ kind: 'box', pos: vec(x + (c * w) / 2, height * 0.96, z - (s * w) / 2), size: vec(w, 0.14, 0.14), yaw, mat: 'steel' });
  lamp(b, x, height + 0.15, z, 0.22, 'marker');
}

/** A derelict generator buoy: ringed hull, deck cap and a spinning turbine on a stalk. */
function buoy(b: MapBuilder, x: number, z: number, d: number, h: number, spin: boolean): void {
  const cyl = (y: number, dia: number, hh: number, mat: Material): Decor =>
    ({ kind: 'cylinder', pos: vec(x, y, z), size: vec(dia, hh, dia), mat });
  b.decor(cyl(h * 0.35, d, h * 0.7, 'steel'));
  b.decor(cyl(h * 0.74, d * 1.14, h * 0.12, 'ceramic'));
  b.decor(cyl(h * 0.22, d * 1.04, h * 0.08, 'saffron'));
  b.decor(cyl(h * 0.95, d * 0.55, h * 0.34, 'rust'));
  b.decor({ kind: 'box', pos: vec(x, h * 1.45, z), size: vec(d * 0.12, h * 0.9, d * 0.12), mat: 'steel' });
  if (spin) b.decor({ kind: 'vane', pos: vec(x, h * 1.9, z), size: vec(d * 1.5, d * 1.5, 0.3), yaw: Math.atan2(-x, -z), mat: 'ceramic', anim: 'spin' });
  lamp(b, x, h * 2.05, z, 0.6, 'marker');
}

/** Broken pontoon arm of a wave plant, lying on the salt. */
function pontoon(b: MapBuilder, x: number, z: number, len: number, yaw: number): void {
  b.decor({ kind: 'box', pos: vec(x, 1.1, z), size: vec(len, 2.2, 3), yaw, mat: 'rust' });
  b.decor({ kind: 'box', pos: vec(x, 2.4, z), size: vec(len * 0.92, 0.4, 3.4), yaw, mat: 'ceramic' });
  b.decor({ kind: 'roller', pos: vec(x, 3.2, z), size: vec(len * 0.6, 1.1, 1.1), yaw, mat: 'steel', anim: 'spin' });
}

/**
 * The charged salt front, far outside the playable yard: a ragged ridge of crystal slabs split by
 * glowing fissures. Kept low enough that the fleet's skyline still shows above it.
 */
function saltWall(b: MapBuilder): void {
  // Corners of a rectangle well beyond the berm, walked side by side.
  const corners = [[-118, -128], [172, -128], [172, 132], [-118, 132]] as const;
  let n = 0;
  for (let side = 0; side < 4; side++) {
    const [x0, z0] = corners[side]!;
    const [x1, z1] = corners[(side + 1) % 4]!;
    const length = Math.hypot(x1 - x0, z1 - z0);
    const ux = (x1 - x0) / length;
    const uz = (z1 - z0) / length;
    // Outward normal of this side (the corners run clockwise seen from above).
    const ox = uz;
    const oz = -ux;
    const yaw = Math.atan2(-uz, ux);
    for (let at = 6; at < length; at += 11, n++) {
      const jag = ((n * 7) % 5) - 2;
      const h = 7 + ((n * 11) % 7);
      const x = x0 + ux * at + ox * jag;
      const z = z0 + uz * at + oz * jag;
      b.decor({ kind: 'box', pos: vec(x, h / 2 - 1, z), size: vec(13, h, 2), yaw: yaw + jag * 0.09, mat: n % 5 === 3 ? 'glass' : 'salt' });
      if (n % 4 === 0) b.decor({ kind: 'light', pos: vec(x - ox * 3.5, h * 0.3, z - oz * 3.5), size: vec(0.4, h * 0.45, 0.4), mat: 'teal' });
    }
  }
}

export function dressRange(b: MapBuilder): void {
  saltWall(b);
  // The abandoned fleet, outside the berm.
  buoy(b, -62, -30, 11, 9, true);
  buoy(b, -58, 34, 8, 7, false);
  buoy(b, -24, -72, 14, 11, true);
  buoy(b, 34, -66, 9, 8, false);
  buoy(b, 72, -58, 12, 10, true);
  buoy(b, 116, 6, 10, 9, true);
  buoy(b, 58, 76, 13, 10, false);
  buoy(b, -14, 72, 9, 8, true);
  pontoon(b, -48, 2, 16, 1.2);
  pontoon(b, 16, -56, 20, 0.15);
  pontoon(b, 62, -40, 14, -0.7);
  pontoon(b, 108, 44, 18, 1.9);
  pontoon(b, 24, 66, 17, -0.2);
  // Salt drifts.
  for (const [x, z, s] of [[-44, -44, 7], [-46, 52, 9], [48, -54, 6], [100, -30, 10], [96, 62, 8], [4, 60, 6]] as const) {
    b.decor({ kind: 'box', pos: vec(x, s * 0.14, z), size: vec(s, s * 0.28, s * 0.8), yaw: x * 0.13, mat: 'salt' });
  }
}

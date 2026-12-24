/**
 * The salt floor of the basin with canals and trenches cut out of it, painted district floors,
 * and the cliffs round the rim.
 */
import type { Material } from '../../world/brush';
import type { MapBuilder } from '../../world/map';
import { SLICK } from './kit';
import type { Pit } from './kit';

/** Half the side of the square basin. */
export const HALF = 275;
/** Inner foot of the rim cliffs. */
export const RIM = 262;
const BOTTOM = -4;

/** A region of floor in another material (earlier entries win). */
export interface Patch {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  mat: Material;
}

/** A run along z of one floor kind: its height and material. */
interface Run {
  z0: number;
  z1: number;
  top: number;
  mat: Material;
}

const inside = (r: { x0: number; z0: number; x1: number; z1: number }, x: number, z: number): boolean =>
  x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;

const edges = (values: number[], half: number): number[] => [...new Set(values.map((v) => Math.max(-half, Math.min(half, v))))].sort((a, b) => a - b);

/** The floor as boxes: pits become lower floors, so nothing overlaps and nothing is buried twice. */
function floor(b: MapBuilder, pits: readonly Pit[], patches: readonly Patch[], half: number): void {
  const rects = [...pits, ...patches];
  const xs = edges([-half, half, ...rects.flatMap((r) => [r.x0, r.x1])], half);
  let open: { x0: number; x1: number; runs: Run[]; key: string } | null = null;
  const flush = (): void => {
    if (!open) return;
    for (const r of open.runs) b.box(open.x0, BOTTOM, r.z0, open.x1, r.top, r.z1, r.mat, SLICK);
    open = null;
  };
  for (let i = 0; i + 1 < xs.length; i++) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    const mx = (x0 + x1) / 2;
    const near = rects.filter((r) => mx > r.x0 && mx < r.x1);
    const zs = edges([-half, half, ...near.flatMap((r) => [r.z0, r.z1])], half);
    const runs: Run[] = [];
    for (let k = 0; k + 1 < zs.length; k++) {
      const z0 = zs[k]!;
      const z1 = zs[k + 1]!;
      const mz = (z0 + z1) / 2;
      let depth = 0;
      for (const p of pits) if (inside(p, mx, mz)) depth = Math.max(depth, p.depth);
      const top = -depth;
      const mat: Material = depth > 0 ? 'dark' : (patches.find((p) => inside(p, mx, mz))?.mat ?? 'salt');
      const last = runs[runs.length - 1];
      if (last && last.top === top && last.mat === mat) last.z1 = z1;
      else runs.push({ z0, z1, top, mat });
    }
    const key = runs.map((r) => `${r.z0},${r.z1},${r.top},${r.mat}`).join(';');
    if (open && open.key === key) open.x1 = x1;
    else {
      flush();
      open = { x0, x1, runs, key };
    }
  }
  flush();
}

/**
 * Salt cliffs round the edge, rising from `foot` to `top` at `half`. The basin's own, at 45
 * degrees, can still be walked up. Given a `wall`, the cliffs stand on an upright foot of that
 * height (too high to step up, so walking into them stops you on the floor) and must rise more
 * than they run above it, too sheer to climb. The east and west faces then run the full side:
 * each corner is a gully that slides back down, with no end face to be caught against.
 */
function rim(b: MapBuilder, half: number, foot: number, top: number, wall: number): void {
  const side = wall > 0 ? half : foot;
  b.ramp(-half, wall, -half, half, top, -foot, 'z-', 'ceramic', SLICK);
  b.ramp(-half, wall, foot, half, top, half, 'z+', 'ceramic', SLICK);
  b.ramp(-half, wall, -side, -foot, top, side, 'x-', 'salt', SLICK);
  b.ramp(foot, wall, -side, half, top, side, 'x+', 'salt', SLICK);
  if (wall <= 0) return;
  b.box(-half, 0, -half, half, wall, -foot, 'ceramic', SLICK);
  b.box(-half, 0, foot, half, wall, half, 'ceramic', SLICK);
  b.box(-half, 0, -foot, -foot, wall, foot, 'salt', SLICK);
  b.box(foot, 0, -foot, half, wall, foot, 'salt', SLICK);
}

/** A wider basin passes its own half-side, the inner foot of its cliffs and how they rise. */
export function ground(b: MapBuilder, pits: readonly Pit[], patches: readonly Patch[], half = HALF, foot = RIM, top = 13, wall = 0): void {
  floor(b, pits, patches, half);
  rim(b, half, foot, top, wall);
}

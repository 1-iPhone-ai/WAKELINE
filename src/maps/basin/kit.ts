/**
 * Building pieces shared by the basin's districts, routes and cover. A Plot places them around
 * its own origin, so a district reads in local metres (+x east, +z south).
 */
import { vec } from '../../core/math';
import { Flag, SOLID_ALL, SOLID_CLEAR } from '../../world/brush';
import type { Material, Uphill } from '../../world/brush';
import type { Decor, MapBuilder } from '../../world/map';

/** Cannot be grabbed, climbed or wall-kicked. */
export const SLICK = SOLID_ALL | Flag.NoMantle;
/** Armoured glass and grating: you see through it, rounds do not. */
export const GLASS = SOLID_CLEAR | Flag.NoMantle;

const WALL = 0.4;
const DOOR_WIDTH = 1.6;
const DOOR_HEIGHT = 2.4;
const ARCH_WIDTH = 2.4;

/** Axis-aligned hole in the ground, in world metres. */
export interface Pit {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  depth: number;
}

/** An opening in a wall, at a position along it. */
export interface Gap {
  at: number;
  kind: 'door' | 'arch' | 'slit';
  width?: number;
}

export interface Sides {
  n?: Gap[];
  s?: Gap[];
  w?: Gap[];
  e?: Gap[];
}

export const door = (at: number, width = DOOR_WIDTH): Gap => ({ at, kind: 'door', width });
export const arch = (at: number, width = ARCH_WIDTH): Gap => ({ at, kind: 'arch', width });
export const slit = (at: number, width = DOOR_WIDTH): Gap => ({ at, kind: 'slit', width });

export class Plot {
  constructor(
    readonly b: MapBuilder,
    readonly ox: number,
    readonly oz: number,
    private readonly pits: Pit[],
    readonly district = '',
  ) {}

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: Material, flags = SOLID_ALL): void {
    this.b.box(this.ox + x0, y0, this.oz + z0, this.ox + x1, y1, this.oz + z1, mat, flags);
  }

  /** A block of footprint sx by sz centred on (x, z), standing on `y`. */
  block(x: number, z: number, sx: number, height: number, sz: number, mat: Material, y = 0, flags = SOLID_ALL): void {
    this.box(x - sx / 2, y, z - sz / 2, x + sx / 2, y + height, z + sz / 2, mat, flags);
  }

  obox(x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, mat: Material, flags = SOLID_ALL): void {
    this.b.obox(this.ox + x, y, this.oz + z, sx, sy, sz, yaw, mat, flags);
  }

  /** A wedge over the footprint rising from `low` to `high` toward `up`. */
  ramp(x0: number, z0: number, x1: number, z1: number, low: number, high: number, up: Uphill, mat: Material, flags = SOLID_ALL): void {
    this.b.ramp(this.ox + x0, low, this.oz + z0, this.ox + x1, high, this.oz + z1, up, mat, flags);
  }

  pipe(x: number, y: number, z: number, radius: number, length: number, axis: 'x' | 'y' | 'z', mat: Material = 'pipe', flags = SOLID_ALL): void {
    this.b.pipe(this.ox + x, y, this.oz + z, radius, length, axis, mat, flags);
  }

  railing(x0: number, z0: number, x1: number, z1: number, y: number): void {
    this.b.railing(this.ox + x0, this.oz + z0, this.ox + x1, this.oz + z1, y);
  }

  door(x: number, y: number, z: number, width: number, axis: 'x' | 'z'): void {
    this.b.door(this.ox + x, y, this.oz + z, width, DOOR_HEIGHT, axis);
  }

  cable(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    this.b.cable(this.ox + ax, ay, this.oz + az, this.ox + bx, by, this.oz + bz);
  }

  pit(x0: number, z0: number, x1: number, z1: number, depth: number): void {
    this.pits.push({ x0: this.ox + x0, z0: this.oz + z0, x1: this.ox + x1, z1: this.oz + z1, depth });
  }

  loot(x: number, z: number, y = 0): void {
    this.b.loot(this.ox + x, y, this.oz + z, this.district);
  }

  crate(x: number, z: number, y = 0): void {
    this.b.crate(this.ox + x, y, this.oz + z, this.district);
  }

  station(x: number, z: number): void {
    this.b.station(this.ox + x, 0, this.oz + z);
  }

  marker(x: number, y: number, z: number, text: string, color?: string): void {
    this.b.marker(this.ox + x, y, this.oz + z, text, color);
  }

  // ------------------------------------------------------------ walls and houses

  /**
   * A wall along x (at z = `at`) or along z (at x = `at`) from `from` to `to`, with openings
   * cut out of it. Doors open and break; arches and firing slits stay open.
   */
  wall(axis: 'x' | 'z', at: number, from: number, to: number, y0: number, y1: number, gaps: readonly Gap[], mat: Material): void {
    const piece = (u0: number, u1: number, v0: number, v1: number): void => {
      if (u1 - u0 < 0.05 || v1 - v0 < 0.05) return;
      if (axis === 'x') this.box(u0, v0, at - WALL / 2, u1, v1, at + WALL / 2, mat);
      else this.box(at - WALL / 2, v0, u0, at + WALL / 2, v1, u1, mat);
    };
    let start = from;
    for (const g of [...gaps].sort((p, q) => p.at - q.at)) {
      const width = g.width ?? (g.kind === 'arch' ? ARCH_WIDTH : DOOR_WIDTH);
      const lo = g.at - width / 2;
      const hi = g.at + width / 2;
      piece(start, lo, y0, y1);
      if (g.kind === 'slit') {
        piece(lo, hi, y0, y0 + 1);
        piece(lo, hi, y0 + 2.1, y1);
      } else {
        piece(lo, hi, y0 + (g.kind === 'arch' ? 2.6 : DOOR_HEIGHT), y1);
        if (g.kind === 'door') {
          if (axis === 'x') this.door(g.at, y0, at, width, 'x');
          else this.door(at, y0, g.at, width, 'z');
        }
      }
      start = hi;
    }
    piece(start, to, y0, y1);
  }

  /** Four walls inside the footprint and a flat roof whose top is at `top`. */
  house(x0: number, z0: number, x1: number, z1: number, top: number, sides: Sides, mat: Material = 'ceramic', roof: Material | null = 'roof', y = 0): void {
    const under = roof ? top - 0.3 : top;
    this.wall('x', z0 + WALL / 2, x0, x1, y, under, sides.n ?? [], mat);
    this.wall('x', z1 - WALL / 2, x0, x1, y, under, sides.s ?? [], mat);
    this.wall('z', x0 + WALL / 2, z0 + WALL, z1 - WALL, y, under, sides.w ?? [], mat);
    this.wall('z', x1 - WALL / 2, z0 + WALL, z1 - WALL, y, under, sides.e ?? [], mat);
    if (roof) this.box(x0, under, z0, x1, top, z1, roof);
  }

  // ------------------------------------------------------------ cover

  /** A wall low enough to vault. */
  lowWall(x: number, z: number, length: number, axis: 'x' | 'z', mat: Material = 'ceramic', y = 0, height = 1.1): void {
    if (axis === 'x') this.block(x, z, length, height, 0.5, mat, y);
    else this.block(x, z, 0.5, height, length, mat, y);
  }

  /** Two skewed salt blocks: one to shelter behind, one to step up on. */
  boulder(x: number, z: number, yaw: number, size: number, mat: Material = 'ceramic'): void {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    this.obox(x, size * 0.6, z, size * 1.6, size * 1.2, size * 1.1, yaw, mat);
    this.obox(x + c * size, size * 0.3, z - s * size, size, size * 0.6, size * 1.3, yaw + 0.5, 'salt');
  }

  /** A rusted freight box, long along `axis`. */
  container(x: number, z: number, axis: 'x' | 'z', mat: Material = 'rust', height = 2.6): void {
    if (axis === 'x') this.block(x, z, 6, height, 2.4, mat);
    else this.block(x, z, 2.4, height, 6, mat);
  }

  /** A lying pipe section resting on two saddles. */
  pipeRun(x: number, z: number, axis: 'x' | 'z', length: number, radius = 0.7): void {
    this.pipe(x, radius, z, radius, length, axis, 'pipe');
    for (const s of [-1, 1]) {
      const at = (s * length) / 3;
      if (axis === 'x') this.block(x + at, z, 0.4, radius, radius * 1.8, 'steel');
      else this.block(x, z + at, radius * 1.8, radius, 0.4, 'steel');
    }
  }

  // ------------------------------------------------------------ decor (never blocks)

  private decor(kind: Decor['kind'], x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: Material, yaw = 0, anim?: Decor['anim']): void {
    this.b.decor({ kind, pos: vec(this.ox + x, y, this.oz + z), size: vec(sx, sy, sz), mat, yaw, anim });
  }

  panel(x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: Material, yaw = 0): void {
    this.decor('box', x, y, z, sx, sy, sz, mat, yaw);
  }

  drum(x: number, y: number, z: number, diameter: number, height: number, mat: Material): void {
    this.decor('cylinder', x, y, z, diameter, height, diameter, mat);
  }

  /** Flat paint on a floor at height y; `height` is twice how proud of it the surface sits. */
  paint(x: number, z: number, sx: number, sz: number, mat: Material, yaw = 0, y = 0, height = 0.1): void {
    this.panel(x, y, z, sx, height, sz, mat, yaw);
  }

  /** A floor arrow pointing toward -Z at yaw 0 (the way an actor with that yaw faces). */
  chevron(x: number, z: number, yaw: number, mat: Material, y = 0): void {
    this.decor('chevron', x, y + 0.02, z, 1.4, 0.02, 1.1, mat, yaw);
  }

  lamp(x: number, y: number, z: number, size: number, mat: Material): void {
    this.decor('light', x, y, z, size, size, size, mat);
  }

  /** A saffron sail on a mast rising from `base`, which should be out of reach. */
  sail(x: number, base: number, z: number, height: number, yaw: number, mat: Material = 'saffron'): void {
    const w = height * 0.55;
    const dx = Math.cos(yaw) * (w / 2);
    const dz = -Math.sin(yaw) * (w / 2);
    this.panel(x, base + height / 2, z, 0.22, height, 0.22, 'steel');
    this.decor('sail', x + dx, base + height * 0.6, z + dz, w, height * 0.7, 0.06, mat, yaw, 'cloth');
  }

  banner(x: number, y: number, z: number, width: number, height: number, yaw: number, mat: Material = 'saffron'): void {
    this.decor('box', x, y, z, width, height, 0.08, mat, yaw, 'cloth');
  }

  /** A turning cloth rotor facing `yaw`, `size` metres across. */
  vane(x: number, y: number, z: number, size: number, yaw: number, mat: Material = 'ceramic'): void {
    this.decor('vane', x, y, z, size, size, 0.2, mat, yaw, 'spin');
  }

  roller(x: number, y: number, z: number, yaw: number): void {
    this.decor('roller', x, y, z, 0.6, 0.6, 0.6, 'saffron', yaw, 'spin');
  }

  water(x: number, y: number, z: number, sx: number, sz: number): void {
    this.decor('water', x, y, z, sx, 0.02, sz, 'water');
  }
}

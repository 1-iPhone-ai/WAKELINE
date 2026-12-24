/** Map description plus a small builder used by all maps. */
import type { Vec3 } from '../core/math';
import { vec } from '../core/math';
import type { Brush, Material, Uphill } from './brush';
import { boxBrush, Flag, orientedBoxBrush, prismBrush, rampBrush, SOLID_ALL, SOLID_CLEAR } from './brush';

export interface Cable {
  id: number;
  a: Vec3;
  b: Vec3;
}

export interface DoorDef {
  id: number;
  /** Index of the closed-door brush. */
  brush: number;
  center: Vec3;
  width: number;
  height: number;
  /** Axis the door spans (its normal is the other horizontal axis). */
  axis: 'x' | 'z';
}

export interface SpawnPoint {
  pos: Vec3;
  yaw: number;
}

export interface Area {
  name: string;
  center: Vec3;
  radius: number;
}

export interface Marker {
  pos: Vec3;
  text: string;
  /** Color accent for the floating marker. */
  color?: string;
}

/** Visual-only geometry (never blocks). */
export interface Decor {
  kind: 'box' | 'cylinder' | 'sail' | 'vane' | 'roller' | 'light' | 'chevron' | 'water';
  pos: Vec3;
  size: Vec3;
  yaw?: number;
  mat: Material;
  anim?: 'cloth' | 'spin';
}

export interface LootSpot {
  pos: Vec3;
  district: string;
}

export interface Station {
  id: number;
  pos: Vec3;
}

export interface NavLink {
  from: Vec3;
  to: Vec3;
  action: 'jump' | 'mantle' | 'slide' | 'drop' | 'walk';
  twoWay?: boolean;
}

export interface MapDef {
  id: string;
  name: string;
  bounds: { min: Vec3; max: Vec3 };
  /** Actors below this height are recovered to their last safe spot. */
  killY: number;
  brushes: Brush[];
  decor: Decor[];
  cables: Cable[];
  doors: DoorDef[];
  spawns: Record<string, SpawnPoint[]>;
  areas: Area[];
  markers: Marker[];
  lootSpots: LootSpot[];
  /** Containers that can be opened in Trios. */
  crateSpots: LootSpot[];
  stations: Station[];
  navLinks: NavLink[];
  /** Sky and fog tint. */
  sky: { top: string; horizon: string; fogNear: number; fogFar: number };
}

export class MapBuilder {
  readonly map: MapDef;

  constructor(id: string, name: string, bounds: { min: Vec3; max: Vec3 }, killY = -12) {
    this.map = {
      id, name, bounds, killY, brushes: [], decor: [], cables: [], doors: [], spawns: {}, areas: [],
      markers: [], lootSpots: [], crateSpots: [], stations: [], navLinks: [],
      sky: { top: '#7aa7c7', horizon: '#efe6d6', fogNear: 90, fogFar: 420 },
    };
  }

  add(b: Brush, tag?: string): Brush {
    b.id = this.map.brushes.length;
    if (tag) b.tag = tag;
    this.map.brushes.push(b);
    return b;
  }

  /** Axis-aligned box from corner coordinates. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: Material, flags = SOLID_ALL, tag?: string): Brush {
    return this.add(boxBrush(vec(x0, y0, z0), vec(x1, y1, z1), mat, flags), tag);
  }

  /** Box given by center and full size. */
  block(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, mat: Material, flags = SOLID_ALL): Brush {
    return this.box(cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2, mat, flags);
  }

  ramp(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, uphill: Uphill, mat: Material, flags = SOLID_ALL): Brush {
    return this.add(rampBrush(vec(x0, y0, z0), vec(x1, y1, z1), uphill, mat, flags));
  }

  obox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw: number, mat: Material, flags = SOLID_ALL): Brush {
    return this.add(orientedBoxBrush(vec(cx, cy, cz), vec(sx / 2, sy / 2, sz / 2), yaw, mat, flags));
  }

  /** Cylinder-like prism centred at (cx,cy,cz) running along `axis` for `length`. */
  pipe(cx: number, cy: number, cz: number, radius: number, length: number, axis: 'x' | 'y' | 'z', mat: Material = 'pipe', flags = SOLID_ALL): Brush {
    return this.add(prismBrush(vec(cx, cy, cz), radius, length / 2, axis, 8, mat, flags));
  }

  /**
   * Thin railing along x or z at floor height y: posts plus top and middle bars.
   * See-through, blocks movement and shots; low enough to vault.
   */
  railing(x0: number, z0: number, x1: number, z1: number, y: number, height = 1.0): void {
    const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
    const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const t = 0.05;
    const bar = (yc: number) => {
      if (alongX) this.box(Math.min(x0, x1), yc - t, z0 - t, Math.max(x0, x1), yc + t, z0 + t, 'rail', SOLID_CLEAR, 'rail');
      else this.box(x0 - t, yc - t, Math.min(z0, z1), x0 + t, yc + t, Math.max(z0, z1), 'rail', SOLID_CLEAR, 'rail');
    };
    bar(y + height);
    bar(y + height * 0.55);
    const posts = Math.max(2, Math.round(len / 2) + 1);
    for (let i = 0; i < posts; i++) {
      const f = i / (posts - 1);
      const px = x0 + (x1 - x0) * f;
      const pz = z0 + (z1 - z0) * f;
      this.box(px - t, y, pz - t, px + t, y + height, pz + t, 'rail', SOLID_CLEAR, 'rail');
    }
  }

  /** Stairs rising toward `uphill` built from steps no taller than 0.3 m. */
  stairs(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, uphill: Uphill, mat: Material): void {
    const h = y1 - y0;
    const n = Math.max(1, Math.ceil(h / 0.3));
    for (let i = 0; i < n; i++) {
      const top = y0 + (h * (i + 1)) / n;
      const f0 = i / n;
      if (uphill === 'x+') this.box(x0 + (x1 - x0) * f0, y0, z0, x1, top, z1, mat);
      else if (uphill === 'x-') this.box(x0, y0, z0, x1 - (x1 - x0) * f0, top, z1, mat);
      else if (uphill === 'z+') this.box(x0, y0, z0 + (z1 - z0) * f0, x1, top, z1, mat);
      else this.box(x0, y0, z0, x1, top, z1 - (z1 - z0) * f0, mat);
    }
  }

  /** A door filling an opening centred at (cx, y, cz). Closed door blocks movement, shots and sight. */
  door(cx: number, y: number, cz: number, width: number, height: number, axis: 'x' | 'z'): DoorDef {
    const t = 0.08;
    const b =
      axis === 'x'
        ? this.box(cx - width / 2, y, cz - t, cx + width / 2, y + height, cz + t, 'teal', SOLID_ALL | Flag.Door | Flag.NoMantle, 'door')
        : this.box(cx - t, y, cz - width / 2, cx + t, y + height, cz + width / 2, 'teal', SOLID_ALL | Flag.Door | Flag.NoMantle, 'door');
    const d: DoorDef = { id: this.map.doors.length, brush: b.id, center: vec(cx, y, cz), width, height, axis };
    this.map.doors.push(d);
    return d;
  }

  cable(ax: number, ay: number, az: number, bx: number, by: number, bz: number): Cable {
    const c: Cable = { id: this.map.cables.length, a: vec(ax, ay, az), b: vec(bx, by, bz) };
    this.map.cables.push(c);
    return c;
  }

  decor(d: Decor): void {
    this.map.decor.push(d);
  }

  spawn(group: string, x: number, y: number, z: number, yaw: number): void {
    (this.map.spawns[group] ??= []).push({ pos: vec(x, y, z), yaw });
  }

  area(name: string, x: number, y: number, z: number, radius: number): void {
    this.map.areas.push({ name, center: vec(x, y, z), radius });
  }

  marker(x: number, y: number, z: number, text: string, color?: string): void {
    this.map.markers.push({ pos: vec(x, y, z), text, color });
  }

  loot(x: number, y: number, z: number, district: string): void {
    this.map.lootSpots.push({ pos: vec(x, y, z), district });
  }

  crate(x: number, y: number, z: number, district: string): void {
    this.map.crateSpots.push({ pos: vec(x, y, z), district });
  }

  station(x: number, y: number, z: number): void {
    this.map.stations.push({ id: this.map.stations.length, pos: vec(x, y, z) });
  }

  link(from: Vec3, to: Vec3, action: NavLink['action'], twoWay = false): void {
    this.map.navLinks.push({ from, to, action, twoWay });
  }

  build(): MapDef {
    return this.map;
  }
}

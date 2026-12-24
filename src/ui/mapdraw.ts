/** Top-down drawing of a map's solids, pre-rendered once per map for the minimap and full map. */
import { brushFaces, Flag } from '../world/brush';
import type { Brush, Material } from '../world/brush';
import type { MapDef } from '../world/map';

export interface MapImage {
  canvas: HTMLCanvasElement;
  /** Image pixels per meter. */
  scale: number;
  minX: number;
  minZ: number;
  /** Size in meters. */
  width: number;
  depth: number;
}

const BASE: Record<Material, [number, number, number]> = {
  salt: [62, 74, 90], concrete: [56, 69, 88], deck: [68, 79, 92], ceramic: [118, 122, 128], steel: [72, 88, 112],
  saffron: [178, 126, 52], glass: [110, 170, 190], rust: [132, 86, 68], teal: [42, 138, 128], marker: [150, 160, 120],
  pipe: [92, 122, 138], rail: [160, 176, 196], dark: [22, 30, 42], roof: [96, 104, 124], tile: [96, 108, 116],
  cloth: [178, 126, 52], crate: [132, 112, 80], water: [28, 82, 98],
};

function shade(rgb: [number, number, number], height: number, contrast: boolean): string {
  const f = 1 + Math.max(-0.35, Math.min(0.75, height * (contrast ? 0.2 : 0.13)));
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v * f)));
  return `rgb(${c(rgb[0])},${c(rgb[1])},${c(rgb[2])})`;
}

function polygons(b: Brush): { x: number; z: number }[][] {
  const out: { x: number; z: number }[][] = [];
  for (const face of brushFaces(b)) if (face.normal.y > 0.35) out.push(face.verts.map((v) => ({ x: v.x, z: v.z })));
  return out;
}

export interface MapFit {
  /** Canvas pixels per meter. */
  k: number;
  ox: number;
  oy: number;
  px(x: number): number;
  pz(z: number): number;
  worldX(px: number): number;
  worldZ(py: number): number;
}

/** Where a north-up map image lands in a w×h canvas (letterboxed), both ways. */
export function fitMap(image: Pick<MapImage, 'minX' | 'minZ' | 'width' | 'depth'>, w: number, h: number): MapFit {
  const k = Math.min(w / image.width, h / image.depth);
  const ox = (w - image.width * k) / 2;
  const oy = (h - image.depth * k) / 2;
  return {
    k, ox, oy,
    px: (x) => ox + (x - image.minX) * k,
    pz: (z) => oy + (z - image.minZ) * k,
    worldX: (px) => image.minX + (px - ox) / k,
    worldZ: (py) => image.minZ + (py - oy) / k,
  };
}

export function renderMapImage(map: MapDef, pxPerMeter: number, contrast: boolean): MapImage {
  const { min, max } = map.bounds;
  const width = max.x - min.x;
  const depth = max.z - min.z;
  const scale = Math.min(pxPerMeter, 2048 / Math.max(width, depth, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(depth * scale));
  const image: MapImage = { canvas, scale, minX: min.x, minZ: min.z, width, depth };
  const g = canvas.getContext('2d');
  if (!g) return image;
  g.fillStyle = contrast ? '#05080d' : '#141d2b';
  g.fillRect(0, 0, canvas.width, canvas.height);

  const solids = map.brushes.filter((b) => b.flags & Flag.Solid);
  solids.sort((a, b) => a.max.y - b.max.y || (b.max.x - b.min.x) * (b.max.z - b.min.z) - (a.max.x - a.min.x) * (a.max.z - a.min.z));
  for (const b of solids) {
    const overhead = b.min.y >= 2.2;
    const thin = Math.min(b.max.x - b.min.x, b.max.z - b.min.z) * scale < 2.5;
    const color = shade(BASE[b.mat] ?? BASE.steel, b.max.y, contrast);
    g.fillStyle = color;
    g.strokeStyle = contrast ? '#f4f7ff' : 'rgba(214,230,240,.45)';
    g.lineWidth = thin ? Math.max(1, 0.18 * scale) : 1;
    g.globalAlpha = overhead ? 0.38 : b.mat === 'glass' ? 0.8 : 1;
    for (const poly of polygons(b)) {
      g.beginPath();
      poly.forEach((p, i) => {
        const x = (p.x - min.x) * scale;
        const y = (p.z - min.z) * scale;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.closePath();
      g.fill();
      if (thin) {
        g.strokeStyle = color;
        g.stroke();
      } else if (b.max.y > 0.45 || overhead) g.stroke();
    }
  }
  g.globalAlpha = 1;

  g.strokeStyle = contrast ? '#8ff6ff' : 'rgba(143,246,255,.7)';
  g.lineWidth = Math.max(1, 0.25 * scale);
  g.setLineDash([Math.max(2, 1.2 * scale), Math.max(2, 0.8 * scale)]);
  for (const c of map.cables) {
    g.beginPath();
    g.moveTo((c.a.x - min.x) * scale, (c.a.z - min.z) * scale);
    g.lineTo((c.b.x - min.x) * scale, (c.b.z - min.z) * scale);
    g.stroke();
  }
  g.setLineDash([]);
  return image;
}

/** Cache of one rendered image per map, size and contrast setting. */
export class MapImageCache {
  private key = '';
  private image: MapImage | null = null;

  get(map: MapDef, pxPerMeter: number, contrast: boolean): MapImage {
    const key = `${map.id}|${map.brushes.length}|${pxPerMeter}|${contrast}`;
    if (key !== this.key || !this.image) {
      this.key = key;
      this.image = renderMapImage(map, pxPerMeter, contrast);
    }
    return this.image;
  }
}

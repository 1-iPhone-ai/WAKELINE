/**
 * Procedural, locally generated canvas textures. Every surface pattern is original and seeded,
 * and each texture tiles seamlessly.
 */
import { CanvasTexture, LinearSRGBColorSpace, RepeatWrapping, SRGBColorSpace } from 'three';
import type { Texture } from 'three';
import { Rng } from '../core/rng';

type RGB = [number, number, number];
type Ctx = CanvasRenderingContext2D;
type Noise = (u: number, v: number) => number;

function canvas(size: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

/** Tileable value noise on a `cells` x `cells` lattice, sampled with u, v in [0, 1). */
function noise(rng: Rng, cells: number): Noise {
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i++) grid[i] = rng.next();
  const at = (x: number, y: number) => grid[(((y % cells) + cells) % cells) * cells + (((x % cells) + cells) % cells)]!;
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
    return a + (b - a) * fy;
  };
}

/** Fill with a base color broken up by noise octaves and per-pixel grain. */
function mottle(g: Ctx, size: number, rng: Rng, base: RGB, octaves: [number, number][], grain: number): void {
  const layers = octaves.map(([cells, amp]) => ({ n: noise(rng, cells), amp }));
  const img = g.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let k = 0;
      for (const l of layers) k += (l.n(x / size, y / size) - 0.5) * l.amp;
      k += (rng.next() - 0.5) * grain;
      const i = (y * size + x) * 4;
      d[i] = base[0] + k;
      d[i + 1] = base[1] + k;
      d[i + 2] = base[2] + k;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

function dot(g: Ctx, x: number, y: number, r: number, style: string): void {
  g.fillStyle = style;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** Run a painter nine times so shapes crossing an edge wrap around. */
function wrapped(g: Ctx, size: number, paint: () => void): void {
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      g.save();
      g.translate(dx * size, dy * size);
      paint();
      g.restore();
    }
  }
}

/** Pearl salt flat: soft mottling under raised polygonal ridges. */
function salt(g: Ctx, size: number, rng: Rng): void {
  const cells = 6;
  const cell = size / cells;
  const jx = new Float32Array(cells * cells);
  const jy = new Float32Array(cells * cells);
  for (let i = 0; i < jx.length; i++) {
    jx[i] = 0.15 + rng.next() * 0.7;
    jy[i] = 0.15 + rng.next() * 0.7;
  }
  const n1 = noise(rng, 4);
  const n2 = noise(rng, 11);
  const n3 = noise(rng, 29);
  const warm = noise(rng, 5);
  const warpX = noise(rng, 24);
  const warpY = noise(rng, 24);
  const img = g.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // A little domain warp keeps the ridges from looking geometric.
      const px = x + (warpX(u, v) - 0.5) * 16;
      const py = y + (warpY(u, v) - 0.5) * 16;
      const cx = Math.floor(px / cell);
      const cy = Math.floor(py / cell);
      let d1 = 1e9;
      let d2 = 1e9;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const gx = (((cx + ox) % cells) + cells) % cells;
          const gy = (((cy + oy) % cells) + cells) % cells;
          const k = gy * cells + gx;
          const dx = (cx + ox + jx[k]!) * cell - px;
          const dy = (cy + oy + jy[k]!) * cell - py;
          const dist = dx * dx + dy * dy;
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
          } else if (dist < d2) d2 = dist;
        }
      }
      const edge = Math.sqrt(d2) - Math.sqrt(d1);
      let k = (n1(u, v) - 0.5) * 16 + (n2(u, v) - 0.5) * 9 + (n3(u, v) - 0.5) * 7 + (rng.next() - 0.5) * 7;
      if (edge < 3.2) k += 12 * (1 - edge / 3.2);
      else if (edge < 10) k -= 8 * (1 - (edge - 3.2) / 6.8);
      const w = (warm(u, v) - 0.5) * 8;
      const i = (y * size + x) * 4;
      d[i] = 232 + k + w;
      d[i + 1] = 227 + k;
      d[i + 2] = 219 + k - w;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

/** Bleached ceramic armor: two-meter panels with seams, fasteners and scuffs. */
function ceramic(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [230, 226, 217], [[3, 10], [17, 6]], 5);
  const half = size / 2;
  for (let px = 0; px < 2; px++) {
    for (let py = 0; py < 2; py++) {
      const x = px * half;
      const y = py * half;
      g.fillStyle = `rgba(${rng.chance(0.5) ? '255,252,240' : '150,140,122'},${rng.range(0.03, 0.09)})`;
      g.fillRect(x + 4, y + 4, half - 8, half - 8);
      for (const [rx, ry] of [[16, 16], [half - 16, 16], [16, half - 16], [half - 16, half - 16]] as const) {
        dot(g, x + rx, y + ry, 4.5, 'rgba(120,112,98,0.75)');
        dot(g, x + rx - 1.2, y + ry - 1.2, 2, 'rgba(255,255,255,0.8)');
      }
    }
  }
  for (const at of [0, half]) {
    g.fillStyle = 'rgba(112,104,92,0.75)';
    g.fillRect(at, 0, 3, size);
    g.fillRect(0, at, size, 3);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillRect(at + 3, 0, 2, size);
    g.fillRect(0, at + 3, size, 2);
  }
  g.lineWidth = 1;
  for (let i = 0; i < 90; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    g.strokeStyle = `rgba(105,95,82,${rng.range(0.04, 0.14)})`;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + rng.range(-18, 18), y + rng.range(-3, 3));
    g.stroke();
  }
  // A small stencil mark gives the plant an identity.
  g.fillStyle = 'rgba(33,52,86,0.85)';
  g.fillRect(half + 30, half + 40, 34, 8);
  g.fillRect(half + 68, half + 40, 10, 8);
  g.fillRect(half + 30, half + 54, 20, 4);
  g.fillStyle = 'rgba(236,160,52,0.9)';
  g.fillRect(half + 54, half + 54, 24, 4);
}

/** Navy industrial steel: welded plates, rivet rows and salt streaks. */
function steel(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [52, 76, 112], [[3, 16], [13, 10]], 7);
  for (let i = 0; i < 46; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    g.fillStyle = rng.chance(0.7) ? `rgba(215,225,235,${rng.range(0.03, 0.1)})` : `rgba(150,96,60,${rng.range(0.08, 0.2)})`;
    wrapped(g, size, () => g.fillRect(x, y, rng.range(1, 3), rng.range(12, 60)));
  }
  for (const y of [0, size / 2]) {
    g.fillStyle = 'rgba(8,16,30,0.75)';
    g.fillRect(0, y, size, 3);
    g.fillStyle = 'rgba(140,175,215,0.35)';
    g.fillRect(0, y + 3, size, 2);
    for (let x = 12; x < size; x += 32) {
      dot(g, x, y + 14, 3.4, 'rgba(10,18,34,0.7)');
      dot(g, x - 1, y + 13, 1.6, 'rgba(150,185,225,0.55)');
    }
  }
  g.fillStyle = 'rgba(8,16,30,0.6)';
  g.fillRect(size / 3, 0, 2, size / 2);
  g.fillRect((size * 2) / 3, size / 2, 2, size / 2);
}

/** Saffron sailcloth with stitched seams. */
function saffron(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [233, 164, 58], [[4, 16], [32, 8]], 9);
  for (let y = 0; y < size; y += 3) {
    g.fillStyle = 'rgba(120,70,10,0.06)';
    g.fillRect(0, y, size, 1);
  }
  g.setLineDash([7, 4]);
  g.lineWidth = 1.5;
  for (let y = 32; y < size; y += 64) {
    g.strokeStyle = 'rgba(122,72,12,0.55)';
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(size, y);
    g.stroke();
    g.strokeStyle = 'rgba(255,225,160,0.4)';
    g.beginPath();
    g.moveTo(0, y + 3);
    g.lineTo(size, y + 3);
    g.stroke();
  }
  g.setLineDash([]);
}

function concrete(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [184, 176, 162], [[3, 20], [9, 14], [40, 8]], 14);
  for (let i = 0; i < 700; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    dot(g, x, y, rng.range(0.6, 1.8), `rgba(${rng.chance(0.5) ? '90,84,74' : '240,235,222'},0.35)`);
  }
  g.strokeStyle = 'rgba(96,88,76,0.4)';
  g.lineWidth = 1;
  for (let i = 0; i < 5; i++) {
    let x = rng.range(40, size - 40);
    let y = rng.range(40, size - 40);
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 6; s++) {
      x += rng.range(-14, 14);
      y += rng.range(-14, 14);
      g.lineTo(x, y);
    }
    g.stroke();
  }
  g.fillStyle = 'rgba(96,90,78,0.5)';
  g.fillRect(0, 0, size, 2);
  g.fillRect(0, 0, 2, size);
  for (const x of [size * 0.25, size * 0.75]) for (const y of [size * 0.25, size * 0.75]) dot(g, x, y, 4, 'rgba(95,88,76,0.7)');
}

function rust(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [140, 88, 62], [[4, 34], [11, 22], [48, 12]], 18);
  for (let i = 0; i < 60; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    const r = rng.range(3, 16);
    const c = rng.chance(0.55) ? '190,118,64' : '82,52,40';
    wrapped(g, size, () => dot(g, x, y, r, `rgba(${c},0.3)`));
  }
  g.fillStyle = 'rgba(52,32,24,0.55)';
  g.fillRect(0, 0, size, 3);
  g.fillRect(0, size / 2, size, 2);
}

/** Dark grated decking. */
function deck(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [68, 80, 99], [[5, 14]], 9);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 4; col++) {
      const x = col * 64 + (row % 2) * 32 + 8;
      const y = row * 32 + 11;
      g.fillStyle = 'rgba(16,22,32,0.85)';
      wrapped(g, size, () => g.fillRect(x, y, 46, 9));
      g.fillStyle = 'rgba(165,190,220,0.4)';
      wrapped(g, size, () => g.fillRect(x, y + 9, 46, 2));
    }
  }
  g.fillStyle = 'rgba(10,14,22,0.7)';
  g.fillRect(0, 0, size, 3);
}

function teal(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [48, 140, 136], [[4, 14], [23, 8]], 7);
  g.strokeStyle = 'rgba(190,245,238,0.45)';
  g.lineWidth = 4;
  g.strokeRect(6, 6, size - 12, size - 12);
  g.fillStyle = 'rgba(12,52,56,0.65)';
  g.fillRect(0, 0, size, 4);
  g.fillRect(0, 0, 4, size);
  g.strokeStyle = 'rgba(236,170,62,0.9)';
  g.lineWidth = 8;
  for (let i = 0; i < 3; i++) {
    const y = size * 0.42 + i * 24;
    g.beginPath();
    g.moveTo(size * 0.32, y + 18);
    g.lineTo(size * 0.5, y);
    g.lineTo(size * 0.68, y + 18);
    g.stroke();
  }
}

/** Hazard striping for markers and edges. */
function marker(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [240, 170, 58], [[6, 12]], 8);
  g.fillStyle = 'rgba(28,44,74,0.92)';
  const p = size / 4;
  for (let i = -4; i < 8; i++) {
    g.beginPath();
    g.moveTo(i * p, 0);
    g.lineTo(i * p + p / 2, 0);
    g.lineTo(i * p + p / 2 + size, size);
    g.lineTo(i * p + size, size);
    g.closePath();
    g.fill();
  }
}

function pipe(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [124, 138, 150], [[3, 18], [17, 10]], 9);
  for (let x = 0; x < size; x += size / 2) {
    g.fillStyle = 'rgba(36,48,66,0.8)';
    g.fillRect(x, 0, 12, size);
    g.fillStyle = 'rgba(230,240,248,0.45)';
    g.fillRect(x + 12, 0, 3, size);
    for (let y = 16; y < size; y += 40) dot(g, x + 6, y, 3, 'rgba(160,180,200,0.7)');
  }
}

function rail(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [52, 66, 86], [[4, 14]], 8);
  g.fillStyle = 'rgba(170,200,235,0.35)';
  g.fillRect(0, 0, size, size / 8);
}

function dark(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [38, 46, 58], [[4, 18], [19, 10]], 10);
  g.fillStyle = 'rgba(10,14,20,0.55)';
  g.fillRect(0, 0, size, 3);
  g.fillRect(0, 0, 3, size);
}

function roof(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [198, 190, 176], [[4, 16]], 9);
  for (let x = 0; x < size; x++) {
    const s = Math.sin((x / 32) * Math.PI * 2);
    g.fillStyle = s > 0 ? `rgba(255,252,240,${s * 0.28})` : `rgba(70,60,48,${-s * 0.3})`;
    g.fillRect(x, 0, 1, size);
  }
}

function tile(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [216, 229, 225], [[5, 10]], 5);
  const s = size / 4;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      g.fillStyle = `rgba(${rng.pick(['90,160,160', '255,255,255', '220,190,140'])},${rng.range(0.04, 0.16)})`;
      g.fillRect(i * s + 3, j * s + 3, s - 6, s - 6);
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillRect(i * s + 5, j * s + 5, s * 0.5, 2);
    }
  }
  g.fillStyle = 'rgba(128,140,134,0.85)';
  for (let i = 0; i < 4; i++) {
    g.fillRect(i * s, 0, 3, size);
    g.fillRect(0, i * s, size, 3);
  }
}

function cloth(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [204, 178, 137], [[5, 18], [40, 10]], 14);
  for (let i = 0; i < size; i += 4) {
    g.fillStyle = 'rgba(110,88,55,0.09)';
    g.fillRect(i, 0, 1, size);
    g.fillRect(0, i, size, 1);
  }
}

function crate(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [170, 122, 78], [[3, 22], [26, 12]], 12);
  for (let y = 0; y < size; y += size / 4) {
    g.fillStyle = 'rgba(70,45,25,0.65)';
    g.fillRect(0, y, size, 3);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = 'rgba(90,58,30,0.3)';
      g.fillRect(rng.range(0, size), y + rng.range(6, size / 4 - 8), rng.range(20, 90), 1.5);
    }
  }
  g.strokeStyle = 'rgba(33,50,82,0.95)';
  g.lineWidth = 22;
  g.strokeRect(11, 11, size - 22, size - 22);
  g.lineWidth = 14;
  g.beginPath();
  g.moveTo(22, size - 22);
  g.lineTo(size - 22, 22);
  g.stroke();
  for (const x of [11, size - 11]) for (const y of [11, size - 11]) dot(g, x, y, 4, 'rgba(200,215,235,0.8)');
}

function glass(g: Ctx, size: number): void {
  g.clearRect(0, 0, size, size);
  g.fillStyle = 'rgba(190,238,236,0.62)';
  g.fillRect(0, 0, size, size);
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  for (const [x, w] of [[40, 14], [70, 4], [180, 8]] as const) {
    g.lineWidth = w;
    wrapped(g, size, () => {
      g.beginPath();
      g.moveTo(x, size);
      g.lineTo(x + size * 0.45, 0);
      g.stroke();
    });
  }
}

/** Grayscale lumps for smoke and the salt front. */
function smoke(g: Ctx, size: number, rng: Rng): void {
  mottle(g, size, rng, [128, 128, 128], [[4, 150], [9, 90], [19, 50], [41, 24]], 0);
}

/** Soft white disc (alpha) used for glows and contact shadows. */
function soft(g: Ctx, size: number): void {
  const c = size / 2;
  const r = g.createRadialGradient(c, c, 0, c, c, c);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.45, 'rgba(255,255,255,0.65)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, size, size);
}

/** White-on-alpha impact mark, tinted per surface by the decal instance color. */
function bulletHole(g: Ctx, size: number, rng: Rng): void {
  const c = size / 2;
  soft(g, size);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'source-over';
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 1.5;
  for (let i = 0; i < 7; i++) {
    const a = rng.range(0, Math.PI * 2);
    const l = rng.range(0.22, 0.46) * size;
    g.beginPath();
    g.moveTo(c, c);
    g.lineTo(c + Math.cos(a) * l, c + Math.sin(a) * l);
    g.stroke();
  }
  dot(g, c, c, size * 0.13, 'rgba(255,255,255,0.97)');
}

/** One boot print pointing toward the top of the canvas. */
function footprint(g: Ctx, size: number): void {
  g.clearRect(0, 0, size, size);
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath();
  g.ellipse(size / 2, size * 0.34, size * 0.17, size * 0.26, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(size / 2, size * 0.78, size * 0.14, size * 0.15, 0, 0, Math.PI * 2);
  g.fill();
}

const PAINTERS = {
  salt: { size: 512, paint: salt },
  ceramic: { size: 512, paint: ceramic },
  steel: { size: 256, paint: steel },
  saffron: { size: 256, paint: saffron },
  concrete: { size: 512, paint: concrete },
  glass: { size: 256, paint: glass },
  rust: { size: 256, paint: rust },
  deck: { size: 256, paint: deck },
  teal: { size: 256, paint: teal },
  marker: { size: 256, paint: marker },
  pipe: { size: 256, paint: pipe },
  rail: { size: 64, paint: rail },
  dark: { size: 256, paint: dark },
  roof: { size: 256, paint: roof },
  tile: { size: 256, paint: tile },
  cloth: { size: 256, paint: cloth },
  crate: { size: 256, paint: crate },
  smoke: { size: 128, paint: smoke },
  soft: { size: 64, paint: soft },
  bulletHole: { size: 64, paint: bulletHole },
  footprint: { size: 64, paint: footprint },
} satisfies Record<string, { size: number; paint: (g: Ctx, size: number, rng: Rng) => void }>;

export type TextureName = keyof typeof PAINTERS;

export class TextureLibrary {
  private readonly cache = new Map<TextureName, CanvasTexture>();

  constructor(private readonly anisotropy: number) {}

  get(name: TextureName): Texture {
    let t = this.cache.get(name);
    if (!t) {
      const { size, paint } = PAINTERS[name];
      const [c, g] = canvas(size);
      let seed = 2166136261;
      for (let i = 0; i < name.length; i++) seed = Math.imul(seed ^ name.charCodeAt(i), 16777619);
      paint(g, size, new Rng(seed >>> 0));
      t = new CanvasTexture(c);
      t.wrapS = RepeatWrapping;
      t.wrapT = RepeatWrapping;
      t.colorSpace = name === 'smoke' || name === 'soft' ? LinearSRGBColorSpace : SRGBColorSpace;
      t.anisotropy = this.anisotropy;
      this.cache.set(name, t);
    }
    return t;
  }

  dispose(): void {
    for (const t of this.cache.values()) t.dispose();
    this.cache.clear();
  }
}

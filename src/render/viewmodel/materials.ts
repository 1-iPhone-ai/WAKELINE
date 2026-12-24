/** Palette, shared materials and the small generated textures used by arms and weapons. */
import {
  AdditiveBlending, DataTexture, DoubleSide, EquirectangularReflectionMapping, LinearFilter, MeshBasicMaterial,
  MeshStandardMaterial, RGBAFormat, SRGBColorSpace, UnsignedByteType,
} from 'three';
import type { LayerMaterials } from './geo';

export const COL = {
  ceramic: '#e6e0d3',
  ceramicShade: '#bfb6a4',
  saffron: '#f2a23a',
  saffronDeep: '#c2711a',
  navy: '#31466e',
  navyDeep: '#222f4d',
  polymer: '#333945',
  polymerLight: '#4d5565',
  steel: '#687387',
  steelLight: '#a3adbc',
  brass: '#d5a552',
  glove: '#363c49',
  gloveLight: '#474f5f',
  bandage: '#f4efe4',
  shell: '#c4452f',
  teal: '#3ee8c8',
  tealDim: '#1c7d6c',
  amber: '#ffb13d',
  ember: '#ff6a2a',
  red: '#ff4a38',
  reticleInk: '#0b0e14',
} as const;

let fp: LayerMaterials | null = null;
let tp: LayerMaterials | null = null;

/** First-person materials: metal reflects the generated environment. */
export function firstPersonMaterials(): LayerMaterials {
  fp ??= {
    matte: new MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.04 }),
    metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.6 }),
    glow: new MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
  return fp;
}

/** Third-person materials stay readable in a scene without an environment map. */
export function thirdPersonMaterials(): LayerMaterials {
  tp ??= {
    matte: new MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.02 }),
    metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 }),
    glow: new MeshBasicMaterial({ vertexColors: true }),
  };
  return tp;
}

let lens: MeshStandardMaterial | null = null;
export function lensMaterial(): MeshStandardMaterial {
  lens ??= new MeshStandardMaterial({
    color: '#8fd4ff', transparent: true, opacity: 0.1, roughness: 0.06, metalness: 0.4, depthWrite: false,
    side: DoubleSide,
  });
  return lens;
}

function dataTexture(data: Uint8Array<ArrayBuffer>, w: number, h: number): DataTexture {
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.colorSpace = SRGBColorSpace;
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** Sky, salt flat and a soft sun: enough for believable reflections on ceramic and steel. */
export function environmentTexture(): DataTexture {
  const w = 128;
  const h = 64;
  const data = new Uint8Array(w * h * 4);
  const sky = [128, 172, 205];
  const horizon = [244, 234, 214];
  const ground = [168, 152, 128];
  const under = [92, 84, 76];
  for (let y = 0; y < h; y++) {
    // Row 0 of a DataTexture is v = 0, which the equirect lookup treats as the nadir.
    const v = (y + 0.5) / h;
    const elev = (v - 0.5) * 2;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let c: number[];
      if (elev >= 0) {
        const k = Math.min(1, elev * 1.6);
        c = [0, 1, 2].map((j) => horizon[j]! + (sky[j]! - horizon[j]!) * k);
      } else {
        const k = Math.min(1, -elev * 1.8);
        c = [0, 1, 2].map((j) => ground[j]! + (under[j]! - ground[j]!) * k);
      }
      const u = (x + 0.5) / w;
      const du = Math.min(Math.abs(u - 0.62), 1 - Math.abs(u - 0.62)) * 2;
      const sun = Math.max(0, 1 - Math.hypot(du * 2.6, (elev - 0.55) * 2.2));
      data[i] = Math.min(255, c[0]! + sun * sun * 170);
      data[i + 1] = Math.min(255, c[1]! + sun * sun * 150);
      data[i + 2] = Math.min(255, c[2]! + sun * sun * 110);
      data[i + 3] = 255;
    }
  }
  const t = dataTexture(data, w, h);
  t.mapping = EquirectangularReflectionMapping;
  return t;
}

/** Radial burst with a few uneven spikes. */
export function flashTexture(): DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (x + 0.5) / n - 0.5;
      const dy = (y + 0.5) / n - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      const a = Math.atan2(dy, dx);
      const spikes = Math.pow(Math.abs(Math.cos(a * 3)), 14) * 0.55 + Math.pow(Math.abs(Math.cos(a * 2 + 0.7)), 30) * 0.45;
      const core = Math.max(0, 1 - r / 0.42);
      const arm = Math.max(0, 1 - r) * spikes;
      const glow = Math.max(0, 1 - r) ** 2 * 0.35;
      const i = (y * n + x) * 4;
      data[i] = 255;
      data[i + 1] = Math.min(255, 150 + core * 130);
      data[i + 2] = Math.min(255, 60 + core * 200);
      data[i + 3] = Math.min(255, (core * 1.6 + arm * 1.3 + glow) * 255);
    }
  }
  return dataTexture(data, n, n);
}

export function additiveMaterial(map: DataTexture): MeshBasicMaterial {
  return new MeshBasicMaterial({
    map, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, toneMapped: false,
  });
}

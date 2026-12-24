/**
 * Sky gradient and sun, the salt plain that runs to the horizon, and hazy silhouettes of the
 * six districts of the abandoned power fleet.
 */
import {
  BackSide, Color, Group, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import type { BufferGeometry, Material as ThreeMaterial } from 'three';
import type { MapDef } from '../world/map';
import { GeoBuilder, lin } from './geometry';
import type { P3 } from './geometry';
import type { MapInfo } from './map-mesh';
import type { TextureLibrary } from './textures';

export const SUN_DIRECTION = new Vector3(0.52, 0.6, 0.38).normalize();

export interface SkyView {
  group: Group;
  dispose(): void;
}

function dome(top: string, horizon: string): [BufferGeometry, ShaderMaterial] {
  const geometry = new SphereGeometry(1, 32, 20);
  const material = new ShaderMaterial({
    uniforms: {
      uTop: { value: new Color(top) },
      uHorizon: { value: new Color(horizon) },
      uSun: { value: SUN_DIRECTION },
    },
    side: BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Follow the camera: rotation only, pinned to the far plane.
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uSun;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(uHorizon, uTop, pow(smoothstep(0.0, 0.62, h), 0.72));
        // Salt haze: a pale band just above the horizon.
        col = mix(col, vec3(0.93, 0.9, 0.86), exp(-abs(d.y - 0.035) * 26.0) * 0.32);
        col = mix(col, uTop * 0.8, smoothstep(0.55, 1.0, h) * 0.45);
        float s = max(dot(d, uSun), 0.0);
        col += vec3(1.0, 0.86, 0.62) * (pow(s, 1400.0) * 1.4 + pow(s, 60.0) * 0.22 + pow(s, 7.0) * 0.1);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return [geometry, material];
}

// ---------------------------------------------------------------- outer plain

const hash = (x: number, z: number): number => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** Salt around the built area, with a hole where the map's own floor (and its pits) lives. */
function plain(info: MapInfo): BufferGeometry {
  const g = new GeoBuilder();
  const y = info.groundY - 0.03;
  const { x0, x1, z0, z1 } = info.floor;
  const stops = (lo: number, hi: number): number[] => {
    const out = [lo, hi];
    for (let d = 30; d <= 360; d += 30) {
      out.push(lo - d, hi + d);
    }
    out.push(lo - 700, hi + 700, lo - 2200, hi + 2200);
    return out.sort((a, b) => a - b);
  };
  const xs = stops(x0, x1);
  const zs = stops(z0, z1);
  const up = { x: 0, y: 1, z: 0 };
  const c = new Color();
  const vertex = (x: number, z: number) => {
    const t = 0.95 + hash(Math.round(x), Math.round(z)) * 0.09;
    c.setRGB(t, t * 0.995, t * 0.985);
    g.vertex({ x, y, z }, up, c, 0, x / 8, -z / 8);
  };
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < zs.length; j++) {
      const ax = xs[i]!;
      const bx = xs[i + 1]!;
      const az = zs[j]!;
      const bz = zs[j + 1]!;
      if (bx - ax < 1e-3 || bz - az < 1e-3) continue;
      if (ax >= x0 - 1e-3 && bx <= x1 + 1e-3 && az >= z0 - 1e-3 && bz <= z1 + 1e-3) continue;
      vertex(ax, bz);
      vertex(bx, bz);
      vertex(bx, az);
      vertex(ax, bz);
      vertex(bx, az);
      vertex(ax, az);
    }
  }
  return g.build({ uv: true });
}

// ---------------------------------------------------------------- skyline

const p = (x: number, y: number, z: number): P3 => ({ x, y, z });

interface Palette {
  body: Color;
  dark: Color;
  accent: Color;
  light: Color;
}

type District = (g: GeoBuilder, c: Palette) => void;

/** Rotor towers with long blades. */
const windTowers: District = (g, c) => {
  const spots = [[-48, 40, 0], [-22, 56, 14], [4, 34, -8], [28, 48, 10], [52, 30, -4]] as const;
  spots.forEach(([x, h, z], i) => {
    g.frustum(0, 2.6, 2.6, h, 1.1, 1.1, 6, c.body, 0, { cx0: x, cz0: z, cx1: x, cz1: z });
    g.box(x, h + 1.1, z, 3.4, 2.2, 3, c.dark);
    for (let b = 0; b < 3; b++) {
      const a = i * 0.7 + (b * Math.PI * 2) / 3;
      const len = h * 0.42;
      g.cylinder(p(x, h + 1.1, z - 1.8), p(x + Math.cos(a) * len, h + 1.1 + Math.sin(a) * len, z - 1.8), 0.9, 0.25, 4, c.light);
    }
    if (i % 2 === 0) g.box(x + 2.6, h * 0.55, z, 4.2, 1.6, 0.3, c.accent);
  });
};

/** Staggered rooftops and kiln stacks. */
const kilnRow: District = (g, c) => {
  const blocks = [[-46, 18, 12], [-28, 16, 22], [-9, 22, 15], [15, 18, 26], [37, 24, 11], [58, 14, 18]] as const;
  blocks.forEach(([x, w, h], i) => {
    g.box(x, h / 2, (i % 2) * 8 - 4, w, h, 14, i % 2 ? c.body : c.dark);
    g.box(x, h + 0.8, (i % 2) * 8 - 4, w + 1.6, 1.6, 15, c.light);
    if (i % 2 === 0) {
      g.frustum(h, 2.6, 2.6, h + 17 + (i % 3) * 4, 1.8, 1.8, 8, c.body, 0, { cx0: x + 3, cx1: x + 3, cz0: (i % 2) * 8 - 4, cz1: (i % 2) * 8 - 4 });
      g.box(x + 3, h + 17 + (i % 3) * 4, (i % 2) * 8 - 4, 4.4, 1.2, 4.4, c.accent);
    }
  });
};

/** Sluice gates: long walls, twin gate towers and lintels. */
const sluice: District = (g, c) => {
  g.box(0, 3, 4, 130, 6, 8, c.body);
  for (const x of [-44, -12, 20, 52]) {
    g.box(x, 13, 0, 6, 26, 9, c.dark);
    g.box(x + 12, 13, 0, 6, 26, 9, c.dark);
    g.box(x + 6, 23, 0, 18, 4, 8, c.body);
    g.box(x + 6, 10, 0, 6, 14, 1.2, c.accent);
    g.box(x + 6, 27, 0, 20, 1.4, 10, c.light);
  }
};

/** Market domes and masts with pennants. */
const dryMarket: District = (g, c) => {
  for (const [x, r, z] of [[-38, 15, 0], [-4, 21, 10], [33, 13, -4], [55, 8, 2]] as const) {
    g.frustum(0, r, r, 6, r, r, 14, c.body, 0, { cx0: x, cx1: x, cz0: z, cz1: z });
    g.ellipsoid(x, 6, z, r * 0.98, r * 0.74, r * 0.98, c.light, 0, 14, 5, 'top');
    g.cylinder(p(x, 6 + r * 0.72, z), p(x, 14 + r * 1.1, z), 0.55, 0.3, 5, c.dark);
    g.extrude([[x, 12 + r * 1.1], [x + 9, 11 + r * 1.1], [x, 9.6 + r * 1.1]], z - 0.2, z + 0.2, c.accent);
  }
};

/** Enormous cooling fans on the salt slopes. */
const saltFans: District = (g, c) => {
  for (const [x, r, h] of [[-40, 17, 20], [2, 23, 27], [46, 15, 18]] as const) {
    g.frustum(0, 5, 4, h, 2, 2, 4, c.dark, 0, { cx0: x, cx1: x });
    for (let i = 0; i < 9; i++) {
      const a0 = (i / 9) * Math.PI * 2;
      const a1 = a0 + 0.42;
      const at = (a: number, rad: number): [number, number] => [x + Math.cos(a) * rad, h + Math.sin(a) * rad];
      g.extrude([at(a0, 2.5), at(a0, r), at(a1, r)], -2.2, -1.4, i % 3 === 0 ? c.light : c.body);
    }
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * Math.PI * 2;
      const a1 = ((i + 1) / 24) * Math.PI * 2;
      g.cylinder(p(x + Math.cos(a0) * r, h + Math.sin(a0) * r, -1.8), p(x + Math.cos(a1) * r, h + Math.sin(a1) * r, -1.8), 0.6, 0.6, 4, c.dark, 0, false);
    }
    g.ellipsoid(x, h, -2, 2.8, 2.8, 2, c.accent);
  }
};

/** Two cable pylons carrying a suspended cradle. */
const cradle: District = (g, c) => {
  for (const x of [-38, 38]) {
    g.cylinder(p(x - 6, 0, -5), p(x, 62, 0), 1.6, 0.9, 4, c.body);
    g.cylinder(p(x + 6, 0, 5), p(x, 62, 0), 1.6, 0.9, 4, c.body);
    for (const h of [18, 36, 52]) g.box(x, h, 0, 9 - h * 0.09, 1.2, 4, c.dark);
    g.box(x, 63, 0, 6, 2.4, 5, c.accent);
  }
  let prev = p(-38, 62, 0);
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    const next = p(-38 + 76 * t, 62 - Math.sin(Math.PI * t) * 30, 0);
    g.cylinder(prev, next, 0.35, 0.35, 4, c.dark, 0, false);
    if (i % 4 === 2) g.cylinder(next, p(next.x, 22, 0), 0.18, 0.18, 3, c.dark, 0, false);
    prev = next;
  }
  g.box(0, 21, 0, 46, 3, 10, c.body);
  g.box(0, 25, 0, 18, 5, 8, c.light);
};

function skyline(info: MapInfo, horizon: string): BufferGeometry {
  const haze = new Color(horizon);
  const mix = (hex: string, f: number) => haze.clone().lerp(lin(hex), f);
  const palette: Palette = {
    body: mix('#33507a', 0.46), dark: mix('#243a5e', 0.56), accent: mix('#e79b34', 0.55), light: mix('#54708f', 0.34),
  };
  const districts: District[] = [windTowers, kilnRow, sluice, dryMarket, saltFans, cradle];
  const radius = info.extent * 0.5 + 250;
  const g = new GeoBuilder();
  const local = new Matrix4();
  const rotation = new Matrix4();
  districts.forEach((district, i) => {
    const bearing = (i / districts.length) * Math.PI * 2 + 0.35;
    const x = info.center.x + Math.sin(bearing) * radius;
    const z = info.center.z - Math.cos(bearing) * radius;
    // Local -Z faces the yard.
    rotation.makeRotationY(Math.PI - bearing);
    local.makeTranslation(x, info.groundY - 0.5, z).multiply(rotation);
    g.setTransform(local);
    district(g, palette);
  });
  g.setTransform(null);
  const geometry = g.build();
  // A little sun shading, then ground haze swallows the bases.
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const color = geometry.getAttribute('color');
  for (let i = 0; i < position.count; i++) {
    const lit = 0.9 + 0.16 * Math.max(0, normal.getX(i) * SUN_DIRECTION.x + normal.getY(i) * SUN_DIRECTION.y + normal.getZ(i) * SUN_DIRECTION.z);
    const t = Math.max(0, Math.min(1, (position.getY(i) - info.groundY) / 30));
    const k = 0.62 * (1 - t * t * (3 - 2 * t));
    const r = color.getX(i) * lit;
    const gr = color.getY(i) * lit;
    const b = color.getZ(i) * lit;
    color.setXYZ(i, r + (haze.r - r) * k, gr + (haze.g - gr) * k, b + (haze.b - b) * k);
  }
  return geometry;
}

export function createSky(map: MapDef, info: MapInfo, textures: TextureLibrary): SkyView {
  const group = new Group();
  const [domeGeometry, domeMaterial] = dome(map.sky.top, map.sky.horizon);
  const sky = new Mesh(domeGeometry, domeMaterial);
  sky.frustumCulled = false;
  sky.renderOrder = -10;

  const plainGeometry = plain(info);
  const plainMaterial = new MeshLambertMaterial({ map: textures.get('salt'), vertexColors: true });
  const ground = new Mesh(plainGeometry, plainMaterial);
  ground.matrixAutoUpdate = false;

  const skylineGeometry = skyline(info, map.sky.horizon);
  const skylineMaterial = new MeshBasicMaterial({ vertexColors: true, fog: false });
  const districts = new Mesh(skylineGeometry, skylineMaterial);
  districts.matrixAutoUpdate = false;

  group.add(sky, ground, districts);
  const materials: ThreeMaterial[] = [domeMaterial, plainMaterial, skylineMaterial];
  return {
    group,
    dispose() {
      for (const geometry of [domeGeometry, plainGeometry, skylineGeometry]) geometry.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

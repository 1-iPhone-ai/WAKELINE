/** Surface materials for world brushes plus shared shader helpers. */
import { Color, MeshLambertMaterial, MeshPhongMaterial, ShaderMaterial, UniformsLib, UniformsUtils } from 'three';
import type { Material as ThreeMaterial } from 'three';
import type { Material } from '../world/brush';
import type { TextureLibrary } from './textures';

/** Meters covered by one texture repeat. */
export const TILE: Record<Material, number> = {
  salt: 8, ceramic: 4, steel: 3, saffron: 2.5, concrete: 5, glass: 2.5, rust: 3, deck: 2, teal: 2, marker: 1,
  pipe: 2, rail: 1, dark: 4, roof: 2, tile: 2, cloth: 2, crate: 1.2, water: 4,
};

/** Representative color per surface, used by debris, dust and decor. */
export const SURFACE_COLOR: Record<Material, string> = {
  salt: '#d9d2c4', ceramic: '#dcd8cc', steel: '#41587e', saffron: '#eaa33a', concrete: '#aba393', glass: '#bdeeea',
  rust: '#96603f', deck: '#4b586d', teal: '#318c88', marker: '#f0aa3a', pipe: '#7d8b97', rail: '#465871',
  dark: '#2b3442', roof: '#bfb6a4', tile: '#cfe0db', cloth: '#c4a878', crate: '#a9774c', water: '#2f9c9a',
};

/** Adds a per-vertex `glow` attribute that feeds the emissive term. */
export function withGlow<T extends MeshLambertMaterial | MeshPhongMaterial>(m: T, key = 'glow'): T {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vGlow;');
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** Wind displacement for sails and banners; `wind` is 0 at the fixed edge. */
export function withWind(m: MeshLambertMaterial, time: { value: number }): MeshLambertMaterial {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float wind;\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec4 local = vec4(position, 1.0);
          #ifdef USE_BATCHING
            local = batchingMatrix * local;
          #endif
          vec3 wp = (modelMatrix * local).xyz;
          float gust = sin(uTime * 2.1 + wp.x * 1.3 + wp.y * 0.9 + wp.z * 1.1) * 0.13
                     + sin(uTime * 4.3 + wp.y * 3.1 + wp.x * 2.0) * 0.045
                     + sin(uTime * 0.7 + wp.z * 0.4) * 0.07;
          transformed += objectNormal * gust * wind;
        }`,
      );
  };
  m.customProgramCacheKey = () => 'wind';
  return m;
}

function waterMaterial(time: { value: number }): ShaderMaterial {
  const uniforms = UniformsUtils.merge([
    UniformsLib.fog,
    { uDeep: { value: new Color('#1d6f78') }, uSky: { value: new Color('#bfe8e2') } },
  ]);
  uniforms.uTime = time;
  return new ShaderMaterial({
    uniforms,
    fog: true,
    transparent: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uSky;
      varying vec3 vWorld;
      float wave(vec2 p) {
        return sin(p.x * 1.7 + uTime * 1.3) * 0.5 + sin(p.y * 2.3 - uTime * 1.7) * 0.3
             + sin((p.x + p.y) * 3.1 + uTime * 2.1) * 0.2;
      }
      void main() {
        vec2 p = vWorld.xz;
        float h = wave(p);
        vec3 n = normalize(vec3((h - wave(p + vec2(0.08, 0.0))) * 2.0, 1.0, (h - wave(p + vec2(0.0, 0.08))) * 2.0));
        vec3 v = normalize(cameraPosition - vWorld);
        float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        vec3 col = mix(uDeep, uSky, clamp(fresnel * 0.85 + 0.12, 0.0, 1.0));
        col += vec3(1.0) * smoothstep(0.72, 0.98, h) * 0.16;
        gl_FragColor = vec4(col, 0.92);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

const GLOSSY: ReadonlySet<Material> = new Set(['steel', 'rail', 'pipe', 'deck', 'teal', 'dark']);

export class MaterialLibrary {
  /** Shared animation clock for wind, water and shimmer. */
  readonly time = { value: 0 };
  private readonly cache = new Map<Material, ThreeMaterial>();
  private trimMaterial: MeshLambertMaterial | null = null;
  private farTrimMaterial: MeshLambertMaterial | null = null;

  constructor(readonly textures: TextureLibrary) {}

  /** Trim for large maps: pulled forward so strips a few millimetres proud do not flicker far away. */
  get farTrim(): MeshLambertMaterial {
    this.farTrimMaterial ??= withGlow(new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }));
    return this.farTrimMaterial;
  }

  /** Untextured vertex-colored surface with emissive accents (trim, props, characters). */
  get trim(): MeshLambertMaterial {
    this.trimMaterial ??= withGlow(new MeshLambertMaterial({ vertexColors: true }));
    return this.trimMaterial;
  }

  get(mat: Material): ThreeMaterial {
    let m = this.cache.get(mat);
    if (!m) {
      m = this.create(mat);
      this.cache.set(mat, m);
    }
    return m;
  }

  private create(mat: Material): ThreeMaterial {
    if (mat === 'water') return waterMaterial(this.time);
    if (mat === 'glass') {
      return new MeshPhongMaterial({
        map: this.textures.get('glass'), vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false,
        shininess: 90, specular: new Color('#cfeff2'),
      });
    }
    const map = this.textures.get(mat);
    if (GLOSSY.has(mat)) {
      return new MeshPhongMaterial({ map, vertexColors: true, shininess: 28, specular: new Color('#2a3a55') });
    }
    const m = new MeshLambertMaterial({ map, vertexColors: true });
    if (mat === 'marker') {
      m.emissive = new Color('#ffffff');
      m.emissiveMap = map;
      m.emissiveIntensity = 0.22;
    }
    return m;
  }

  dispose(): void {
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
    this.trimMaterial?.dispose();
    this.trimMaterial = null;
    this.farTrimMaterial?.dispose();
    this.farTrimMaterial = null;
  }
}
